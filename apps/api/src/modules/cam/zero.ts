// Choosing the work zero by hand (VMC). The programs always start from X0 Y0 = part axis and Z0 = the outermost face of
// the side. Here the person moves that point: the PART DATA is shifted before any code is made, so every hole, pocket
// outline, arc centre, open-side wall, face-milling extent and height in the program is relative to the chosen point.
// Nothing in the finished code text is edited.
import type { Hole, PartFeatures } from './features'
import type { Extent } from './mill'
import type { OpenSides, P2, Pocket, Seg2 } from './pockets'
import { round3 } from './features'

/** A work zero for one side, as a point on the model seen from that side: across from the part axis, and the height of Z0 from the outermost face (0, or negative into the part) */
export interface Zero { x: number; y: number; z: number }
export type Side = 'A' | 'B'

/** What the person chose, before it is turned into a point */
export type ZeroSpec =
  | { from: 'AXIS' }
  | { from: 'CORNER'; corner: 'XMIN_YMIN' | 'XMAX_YMIN' | 'XMIN_YMAX' | 'XMAX_YMAX' }
  | { from: 'HOLE'; hole: string }
  | { from: 'POINT'; x: number; y: number }
export interface ZeroChoice { xy?: ZeroSpec; z?: number }

export const AXIS_ZERO: Zero = { x: 0, y: 0, z: 0 }
export const isAxisZero = (z?: Zero) => !z || (z.x === 0 && z.y === 0 && z.z === 0)

const at = (p: P2, z: Zero): P2 => [p[0] - z.x, p[1] - z.y]
const seg = (s: Seg2, z: Zero): Seg2 => ({ from: at(s.from, z), to: at(s.to, z), ...(s.arc && { arc: { ...s.arc, c: at(s.arc.c, z) } }) })
const open = (o: OpenSides, z: Zero): OpenSides => ({
  chains: o.chains.map(c => ({ ...c, segs: c.segs.map(s => seg(s, z)) })),
  metal: { lines: o.metal.lines.map(l => l.map(p => at(p, z))), solid: o.metal.solid.map(s => s.map(r => r.map(p => at(p, z)))) },
})
/** Heights are measured from Z0, which is `z.z` below the outermost face: everything gets higher by that much */
const up = (h: number, z: Zero) => h - z.z

const shiftHole = (h: Hole, z: Zero): Hole => ({ ...h, x: h.x - z.x, y: h.y - z.y, top: up(h.top, z), bottom: up(h.bottom, z) })
const shiftPocket = (p: Pocket, z: Zero): Pocket => ({
  ...p, top: up(p.top, z), floor: up(p.floor, z), loops: p.loops.map(l => l.map(s => seg(s, z))), ...(p.open && { open: open(p.open, z) }),
})

/** The part's size across the axis in the coordinates of one side (X and Y as seen from that side) */
export function sideExtent(extent: Extent, side: Side): Extent {
  return side === 'A' ? extent : { x: extent.x, y: [-extent.y[1], -extent.y[0]] }
}

export type ShiftedPart = PartFeatures & {
  /** The size of the part as face milling needs it, per side: stored as seen from end A, moved by that side's zero */
  extentBy: Record<Side, Extent>
}

/**
 * The part with each side's holes and pockets moved to that side's zero. Side B has its Y turned over already (the
 * part is flipped about X), so the same point arithmetic holds on both sides. Radial holes are not touched.
 * `extentBy` is stored the way mill.ts reads it: as seen from end A, so a side B zero moves it the other way.
 */
export function shiftPart(part: PartFeatures, zero: Partial<Record<Side, Zero>>): ShiftedPart {
  const z = (side: Side) => zero[side] ?? AXIS_ZERO
  const extent = (side: Side): Extent => {
    const s = z(side)
    return { x: [round3(part.extent.x[0] - s.x), round3(part.extent.x[1] - s.x)], y: side === 'A' ? [round3(part.extent.y[0] - s.y), round3(part.extent.y[1] - s.y)] : [round3(part.extent.y[0] + s.y), round3(part.extent.y[1] + s.y)] }
  }
  return {
    ...part,
    holes: part.holes.map(h => (h.side === 'R' ? h : shiftHole(h, z(h.side)))),
    pockets: part.pockets.map(p => shiftPocket(p, z(p.side))),
    extentBy: { A: extent('A'), B: extent('B') },
  }
}

/** Points of a drawn outline or path back into the part-axis coordinates the 3D view draws in */
export const unshift = (p: P2, zero: Zero): P2 => [p[0] + zero.x, p[1] + zero.y]

/** A person's choice turned into a point on one side. Refuses what cannot be right. */
export function resolveZero(part: PartFeatures, side: Side, choice: ZeroChoice | undefined): Zero {
  if (!choice) return AXIS_ZERO
  const depth = part.zMax - part.zMin
  const z = choice.z ?? 0
  if (z > 0.001) throw new Error(`Side ${side}: Z0 cannot be above the outer face. Choose the outer face, or a flat face below it.`)
  if (z < -depth - 0.001) throw new Error(`Side ${side}: Z0 is ${round3(-z)} mm below the outer face, but the part is only ${round3(depth)} mm long. Choose a flat face on the part.`)
  const xy = choice.xy ?? { from: 'AXIS' as const }
  let x = 0, y = 0
  if (xy.from === 'POINT') { x = xy.x; y = xy.y }
  else if (xy.from === 'CORNER') {
    const e = sideExtent(part.extent, side)
    x = xy.corner.startsWith('XMIN') ? e.x[0] : e.x[1]
    y = xy.corner.endsWith('YMIN') ? e.y[0] : e.y[1]
  } else if (xy.from === 'HOLE') {
    const hole = /^H(\d+)$/.test(xy.hole) ? part.holes[Number(xy.hole.slice(1))] : undefined
    if (!hole || hole.side !== side) throw new Error(`Side ${side}: the hole chosen for the zero is not on this side of the model. Choose a hole that you see from side ${side}.`)
    x = hole.x; y = hole.y
  }
  return { x: round3(x), y: round3(y), z: round3(z) }
}

/** Heights on this side where the model has a flat face: the outer face, a pocket's mouth and floor, a hole's mouth */
function flatHeights(part: PartFeatures, side: Side) {
  return [0, ...part.pockets.filter(p => p.side === side).flatMap(p => [p.top, p.floor]), ...part.holes.filter(h => h.side === side).map(h => h.top)]
}

/** Why a zero must not be used, or a note about it. `faced` is true when a face milling operation works on this side. */
export function checkZero(part: PartFeatures, side: Side, zero: Zero, settings: { safeZ: number }, faced: boolean): { notes: string[] } {
  const notes: string[] = []
  const top = round3(-zero.z)
  if (top > 0.001) {
    if (faced) throw new Error(`Side ${side}: face milling cuts down to Z0, and Z0 is ${top} mm below the outer face. That would cut away ${top} mm of the part. Put Z0 on the outer face, or take the face milling out.`)
    // Rapid moves go across at the top face plus a little: the safe height must clear it with room to spare
    if (settings.safeZ < top + 5) throw new Error(`Side ${side}: the outer face is ${top} mm above Z0, but the safe height is only Z${settings.safeZ}. The tool would rapid across the metal. Raise the safe height to at least ${round3(top + 5)} mm, or choose a higher Z0.`)
    if (!flatHeights(part, side).some(h => Math.abs(h - zero.z) < 0.05)) notes.push(`Z0 is ${top} mm below the outer face, where the model has no flat face. Set it on the machine with care.`)
    notes.push(`Z0 is ${top} mm below the outer face: metal above Z0 is still there. The tools rapid over it at Z${round3(top + 2)}.`)
  }
  const e = sideExtent(part.extent, side)
  if (zero.x < e.x[0] - 0.01 || zero.x > e.x[1] + 0.01 || zero.y < e.y[0] - 0.01 || zero.y > e.y[1] + 0.01) notes.push('The chosen zero is outside the part. Check where it is on the machine.')
  return { notes }
}

/** A line for the program header: where X0 Y0 Z0 is */
export function describeZero(side: Side, zero: Zero): string {
  if (isAxisZero(zero)) return `X0 Y0 = PART AXIS, Z0 = OUTER FACE OF SIDE ${side}`
  const n = (v: number) => String(round3(v))
  return `X0 Y0 = PART AXIS PLUS X${n(zero.x)} Y${n(zero.y)} ON SIDE ${side}, Z0 = ${zero.z === 0 ? 'OUTER FACE' : `${n(-zero.z)} MM BELOW THE OUTER FACE`}`
}
