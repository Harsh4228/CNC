// A small library of lathe tool holder outlines for the simulator's clearance check (ncSimStock.ts).
//
// TYPICAL SIZES, TO CONFIRM. These are the usual shapes of the standard turning holders (ISO 5608 style codes: the
// letters give the clamping system and approach angle, the digits the shank section and the length letter its length:
// K = 125 mm, M = 150 mm, Q = 180 mm, R = 200 mm, T = 250 mm). They were written from general knowledge of the standard, NOT
// copied from a maker's catalogue, so no number here is a maker's published number. A real holder differs in head
// width, nose offset and length: measure yours (or read its catalogue page) and enter the sizes before trusting a
// "clear" result. Nothing here knows the turret, the other tools on it, or the real insert.
//
// The shape is a flat outline in the half section the lathe simulator works in: `dz` measured back from the insert's
// nose along the part axis (away from the chuck), `dx` measured outward from the nose's radius. The shank's other
// dimension (towards the viewer) is not modelled: the half section is the worst case for a round part, so the check
// can over-report but not miss a hit with a larger part shoulder. It does not see the insert's own length: an
// approach angle below 90 degrees leans the leading edge forward past the nose, which this outline does not draw.
import type { V3 } from './ncSim'

export type HolderKind = 'EXTERNAL' | 'BORING'
export interface LatheHolder {
  id: string
  label: string
  kind: HolderKind
  /** Approach angle kr in degrees (external holders); a boring bar has none in the outline */
  approach: number
  /** External: shank section (square, mm) reaching outward from the nose. Boring: bar diameter (mm). */
  section: number
  /** Overall length back from the nose (mm) */
  length: number
  /** Boring bars: the smallest bore the bar is made for (mm); the check refuses nothing, it only reports */
  minBore?: number
  /** Always true here: the sizes are typical and the user must confirm them */
  typical: true
}

const E = (id: string, label: string, approach: number, section: number, length: number): LatheHolder =>
  ({ id, label, kind: 'EXTERNAL', approach, section, length, typical: true })
const B = (id: string, label: string, approach: number, dia: number, length: number, minBore: number): LatheHolder =>
  ({ id, label, kind: 'BORING', approach, section: dia, length, minBore, typical: true })

export const LATHE_HOLDERS: LatheHolder[] = [
  E('PCLNR2020K12', 'PCLNR 2020 K12 (external, 95 deg, 20 x 20, 125 long)', 95, 20, 125),
  E('PCLNR2525M12', 'PCLNR 2525 M12 (external, 95 deg, 25 x 25, 150 long)', 95, 25, 150),
  E('MCLNN2525M12', 'MCLNN 2525 M12 (external, 95 deg neutral, 25 x 25, 150 long)', 95, 25, 150),
  E('SDJCR2020K11', 'SDJCR 2020 K11 (external copy, 93 deg, 20 x 20, 125 long)', 93, 20, 125),
  E('SDJCR2525M11', 'SDJCR 2525 M11 (external copy, 93 deg, 25 x 25, 150 long)', 93, 25, 150),
  B('S16QSCLCR', 'S16Q-SCLCR (boring bar, 16 dia, 180 long)', 95, 16, 180, 20),
  B('S20RPCLNR', 'S20R-PCLNR (boring bar, 20 dia, 200 long)', 95, 20, 200, 25),
  B('S25TSDQCR', 'S25T-SDQCR (boring bar, 25 dia, 250 long)', 107.5, 25, 250, 32),
]

export const holderById = (id: string | null | undefined): LatheHolder | null => LATHE_HOLDERS.find(h => h.id === id) ?? null

/** The outline as a polygon of [dz, dx] points (dz back from the nose, dx outward from the nose; negative = towards the axis) */
export function holderOutline(h: LatheHolder): [number, number][] {
  const side = 0.5   // the shank's nearest side stays this far off the nose line, so the finished surface the nose just cut is not "hit"
  if (h.kind === 'BORING') return [[0, -side], [h.length, -side], [h.length, -h.section], [0, -h.section]]
  // The leading face recedes by the approach angle's excess over 90 degrees; below 90 it is taken straight (not modelled)
  const lean = Math.tan(Math.max(h.approach - 90, 0) * Math.PI / 180) * h.section
  return [[0, side], [lean, h.section], [h.length, h.section], [h.length, side]]
}

/** The lathe body added to a tool's sizes: the outline and which way along local z "back" is (away from the chuck) */
export interface LatheBody { outline: [number, number][]; backZ: 1 | -1 }

/** Sample points of the outline: its edge every `step` mm and a coarse inner grid, as [dz, dx] */
export function outlineSamples(poly: [number, number][], step: number): [number, number][] {
  const out: [number, number][] = []
  for (let i = 0; i < poly.length; i++) {
    const [a, b] = [poly[i], poly[(i + 1) % poly.length]]
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step))
    for (let k = 0; k < n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n])
  }
  const zs = poly.map(p => p[0]), xs = poly.map(p => p[1])
  const inside = (z: number, x: number) => {
    let c = false
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [zi, xi] = poly[i], [zj, xj] = poly[j]
      if ((xi > x) !== (xj > x) && z < (zj - zi) * (x - xi) / (xj - xi) + zi) c = !c
    }
    return c
  }
  const big = step * 2
  for (let z = Math.min(...zs) + big; z < Math.max(...zs); z += big) for (let x = Math.min(...xs) + big; x < Math.max(...xs); x += big) if (inside(z, x)) out.push([z, x])
  return out
}

/** Local-frame points (x radial, y 0, z axial) of the holder when the nose is at `tip` */
const sampled = new WeakMap<LatheBody, Map<number, [number, number][]>>()
export function holderPoints(tip: V3, body: LatheBody, step: number): V3[] {
  let byStep = sampled.get(body)
  if (!byStep) sampled.set(body, byStep = new Map())
  let pts = byStep.get(step)
  if (!pts) byStep.set(step, pts = outlineSamples(body.outline, step))
  return pts.map(([dz, dx]): V3 => [tip[0] + dx, tip[1], tip[2] + body.backZ * dz])
}

/** The sizes the simulator takes for a lathe insert, with a holder's outline when one is chosen. Away from the chuck is +z at end A, -z at end B. */
export function latheToolDims(noseDia: number, holderId: string | null | undefined, end: 'A' | 'B') {
  const h = holderById(holderId)
  const base = { cutDia: noseDia, cutLen: 0, shankDia: 0, shankLen: 0, holderDia: 0, holderLen: 0, nose: true as const }
  return h ? { ...base, lathe: { outline: holderOutline(h), backZ: (end === 'A' ? 1 : -1) as 1 | -1 } } : base
}
