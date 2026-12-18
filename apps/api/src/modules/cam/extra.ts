// By-hand operations beyond the basic set (VMC): thread milling, deep-hole drilling, rest (corner) milling and
// engraving. Each one works on the part data already moved to the chosen work zero (zero.ts) and returns the lines of
// its own tool block; manual.ts puts them in order with the others. Nothing here is proven on a machine.
//
// Rules this file keeps: a program that cannot be made safely is refused with a plain message, never guessed; nothing
// is cut where the model does not say there is open space; syntax is written only where it is confirmed (docs/cam.md).
import type { Hole } from './features'
import { round3 } from './features'
import { ENGRAVE_FONT, engraveText } from './font'
import { type MillSettings, R_PLANE, num } from './mill'
import { type P2, type Pocket, along, clearance, dist, inside, offsetLoop, polygonOf } from './pockets'
import type { ShiftedPart, Side } from './zero'
import { forSide } from './sideSetup'
import { backBore, gunDrill } from './holeExtra'
import { type PlanarParams, PLANAR_KINDS, PLANAR_NAMES } from './planarKinds'
import { floorClean, planarContour, planarFace } from './planar'
import { type UndercutParams, UNDERCUT_KINDS, UNDERCUT_NAMES } from './undercutKinds'
import { undercut } from './undercut'

export const EXTRA_KINDS = ['THREAD_MILL', 'DEEP_DRILL', 'REST', 'ENGRAVE', 'BACK_BORE', 'GUN_DRILL', ...PLANAR_KINDS, ...UNDERCUT_KINDS] as const
export type ExtraKind = (typeof EXTRA_KINDS)[number]
export const isExtraKind = (k: string): k is ExtraKind => (EXTRA_KINDS as readonly string[]).includes(k)
export const EXTRA_NAMES: Record<ExtraKind, string> = { THREAD_MILL: 'thread milling', DEEP_DRILL: 'deep-hole drilling', REST: 'rest milling', ENGRAVE: 'engraving', BACK_BORE: 'back boring', GUN_DRILL: 'gun drilling', ...PLANAR_NAMES, ...UNDERCUT_NAMES }

/** The values of the new operations, as the person gives them */
export interface ExtraParams {
  /** Back boring: diameter of the hole already there, which the bar passes through (the bar is toolDia; the shift is `shift`) */
  preDia?: number
  shift?: number
  dwell?: number
  /** Thread mill: nominal (major) diameter of the thread; the pitch is thread.pitch; leftHand makes a left-hand thread */
  majorDia?: number
  /** Thread mill: length of the thread from the face (default: the hole's depth, less two pitches in a blind hole) */
  threadDepth?: number
  /** Thread mill: external thread on a boss at these centres (side coordinates, seen from the chosen side) */
  external?: boolean
  at?: [number, number][]
  /** Thread mill: conventional instead of climb */
  conventionalThread?: boolean
  /** Thread mill: a multi-tooth cutter makes the whole length in one turn; its cutting length is needed */
  cutLength?: number
  /** Deep drill: chip-breaking (G73, a short retract) instead of full retract (G83); the short retract in mm */
  chipBreak?: boolean
  retract?: number
  /** Deep drill: the drill has coolant through it (allows a deeper hole) */
  coolantThrough?: boolean
  /** Rest: the diameter of the bigger cutter that cut the pocket; left out it is the one that milled it earlier in the list */
  bigDia?: number
  /** Engrave: the text, its height, depth, where it starts (its lower left corner, in side coordinates) and its angle */
  text?: string
  height?: number
  depth?: number
  x?: number
  y?: number
  angle?: number
  /** Planar contour, boundary face milling and flat-floor cleanup (planar.ts) */
  planar?: PlanarParams
  /** T-slot and dovetail: the typed slot and the cutter (undercut.ts) */
  undercut?: UndercutParams
  stock?: number
}

export interface ExtraInput extends ExtraParams {
  kind: ExtraKind
  features: string[]
  toolNo: number
  toolDia?: number
  rpm?: number
  feed?: number
  stepDown?: number
  peck?: number
  leftHand?: boolean
  thread?: { name: string; pitch: number }
  side?: Side
}

export interface ExtraCtx {
  /** "Operation 3 (rest milling)" */
  at: string
  op: ExtraInput
  part: ShiftedPart
  base: MillSettings
  /** Height of the outer face above Z0, per side */
  tops: Record<Side, number>
  /** Pockets milled earlier on a side, and the cutter diameter that milled each */
  cut: (side: Side) => Pocket[]
  cutBy: Map<Pocket, number>
}

export interface ExtraSide {
  side: Side
  lines: string[]
  minutes: number
  tools: string[]
  notes: string[]
  outlines: P2[][]
  paths: P2[][]
}

/** The first lines of a side's program, the same as mill.ts writes */
export function sideHeader(s: MillSettings, name: string, side: Side, zeroNote?: string): string[] {
  const clean = name.replace(/[^A-Za-z0-9 ._-]/g, ' ').slice(0, 40).toUpperCase()
  const fanuc = s.dialect === 'FANUC'
  const programNo = s.programNo + (side === 'B' ? 1 : 0)
  const note = (text: string) => fanuc ? `(${text.replace(/[()]/g, ' ')})` : `; ${text}`
  return [
    ...(fanuc ? ['%', `O${String(programNo).padStart(4, '0')} (${clean} - SIDE ${side} MILLING AND DRILLING)`] : [`; ${clean} - SIDE ${side} MILLING AND DRILLING`]),
    note(zeroNote ?? `X0 Y0 = PART AXIS, Z0 = OUTER FACE OF SIDE ${side}`),
    fanuc ? 'G21 G17 G40 G49 G80 G90 G94' : 'G71 G17 G40 G90 G94',
  ]
}

/** One tool's block of code, with the moves of the cutting kept track of */
export class Block {
  lines: string[] = []
  minutes = 0
  tools: string[] = []
  notes: string[] = []
  outlines: P2[][] = []
  paths: P2[][] = []
  at: P2 = [0, 0]
  z: number
  readonly fanuc: boolean
  constructor(readonly s: MillSettings, readonly top: number) { this.fanuc = s.dialect === 'FANUC'; this.z = s.safeZ }
  note(text: string) { this.lines.push(this.fanuc ? `(${text.replace(/[()]/g, ' ')})` : `; ${text}`) }
  /** The tool change, the spindle on, the body, and the tool put away: the same words mill.ts writes for a milling tool */
  tool(t: number, title: string, rpm: number, body: () => void) {
    const { s, fanuc } = this
    this.tools.push(`T${t} ${title}`)
    this.note(`T${t} = ${title}`)
    this.lines.push(fanuc ? `T${t} M06` : `T${t} M6`)
    if (fanuc) this.lines.push(`G${s.workOffset ?? 54} G00 X0. Y0.`, `S${rpm} M03`, `G43 Z${num(s.safeZ)} H${t} M08`)
    else this.lines.push(`S${rpm} M3`, `G${s.workOffset ?? 54} G0 X0. Y0.`, `Z${num(s.safeZ)} D1 M8`)
    body()
    this.lines.push(`G00 Z${num(s.safeZ)} M09`, 'M05', ...(fanuc ? ['G91 G28 Z0.', 'G90', 'M01'] : ['M1']))
    this.minutes += 0.2
    this.at = [0, 0]; this.z = s.safeZ
  }
  rapidXY(p: P2) { this.lines.push(`G00 X${num(p[0])} Y${num(p[1])}`); this.at = p }
  rapidZ(z: number) { this.lines.push(`G00 Z${num(z)}`); this.z = z }
  /** Up over the part (outer face + 2 mm), across, down to `above` + 1 */
  moveTo(p: P2, above: number) {
    this.rapidZ(this.top + R_PLANE)
    this.rapidXY(p)
    this.rapidZ(above + 1)
  }
  line(p: P2, feed: number, to = this.z) {
    this.lines.push(`G01${dist(this.at, p) > 1e-6 ? ` X${num(p[0])} Y${num(p[1])}` : ''}${Math.abs(to - this.z) > 1e-6 ? ` Z${num(to)}` : ''} F${num(feed).replace(/\.$/, '')}`)
    this.minutes += Math.hypot(dist(this.at, p), to - this.z) / feed
    this.at = p; this.z = to
  }
  /** An arc (or helix, when `to` differs in Z) about the centre `c`; the controls take the centre as I J from the start */
  arc(p: P2, c: P2, ccw: boolean, feed: number, to = this.z) {
    const r = Math.hypot(this.at[0] - c[0], this.at[1] - c[1])
    this.lines.push(`G0${ccw ? 3 : 2} X${num(p[0])} Y${num(p[1])}${Math.abs(to - this.z) > 1e-6 ? ` Z${num(to)}` : ''} I${num(c[0] - this.at[0])} J${num(c[1] - this.at[1])} F${num(feed).replace(/\.$/, '')}`)
    let turn = Math.atan2(p[1] - c[1], p[0] - c[0]) - Math.atan2(this.at[1] - c[1], this.at[0] - c[0])
    turn = ((ccw ? turn : -turn) + 4 * Math.PI) % (2 * Math.PI)
    this.minutes += Math.hypot(r * turn, to - this.z) / feed
    this.at = p; this.z = to
  }
  result(side: Side): ExtraSide {
    return { side, lines: this.lines, minutes: round3(Math.round(this.minutes * 100) / 100), tools: this.tools, notes: this.notes, outlines: this.outlines, paths: this.paths }
  }
}

export const sidesOf = (ids: { side: Side | 'R' }[]) => (['A', 'B'] as const).filter(s => ids.some(i => i.side === s))
export const fail = (at: string, text: string): never => { throw new Error(`${at}: ${text}`) }

/** Holes picked by id; each must be a hole of side A or B, and one this operation can use */
export function pickedHoles(c: ExtraCtx): { id: string; hole: Hole }[] {
  const holes = c.op.features.filter(id => id.startsWith('H')).map((id) => {
    const hole = c.part.holes[Number(id.slice(1))]
    if (!hole || hole.side === 'R') return fail(c.at, 'a chosen hole is not on this model any more. Choose it again.')
    return { id, hole }
  })
  if (c.op.features.some(id => id.startsWith('P'))) fail(c.at, 'choose holes, not pockets.')
  if (!holes.length) fail(c.at, 'no hole is chosen.')
  return holes
}

/** Is the hole's own face certainly open (the outer face, or the floor of a pocket milled earlier)? */
export const mouthOpen = (c: ExtraCtx, h: Hole, side: Side) =>
  h.top > c.tops[side] - 0.01
  || c.cut(side).some(p => !p.open && Math.abs(p.floor - h.top) < 0.01 && inside([h.x, h.y], p.loops.map(polygonOf)))

export const rpmFor = (c: ExtraCtx, dia: number, speed: number, max: number) => c.op.rpm ?? Math.round(Math.min(max, 1000 * speed / (Math.PI * dia)))

/* ───────────────────────── Thread milling ───────────────────────── */

/** ISO metric basic profile: internal minor diameter D1 = D - 1.0825 P, external minor diameter d3 = d - 1.2269 P */
const MINOR_INTERNAL = 1.0825
const MINOR_EXTERNAL = 1.2269

export interface ThreadPlan {
  /** Radius of the tool centre's helix */
  radius: number
  /** Which way round the cutter goes (G03 = true) and whether it climbs up (+Z) */
  ccw: boolean
  rise: boolean
  /** Whole turns of the helix and the Z at the low end of the helix (the thread's bottom) */
  turns: number
  low: number
  high: number
  /** Feed at the tool centre, so the cutting edge moves at the chosen feed */
  feed: number
}

/**
 * The direction rules, from geometry (see docs/cam.md): the cutter turns clockwise (M03). Climb milling inside a hole
 * goes counter-clockwise (G03), outside a boss clockwise (G02). A right-hand helix rises when it goes counter-clockwise
 * (viewed from +Z) and falls when it goes clockwise; a left-hand one the other way round. Conventional milling is the
 * other way round.
 */
export function threadDirection(internal: boolean, leftHand: boolean, conventional: boolean): { ccw: boolean; rise: boolean } {
  const climb = !conventional
  const ccw = internal ? climb : !climb
  return { ccw, rise: leftHand ? !ccw : ccw }
}

function threadMill(c: ExtraCtx): ExtraSide[] {
  const { op, at, base: s } = c
  const pitch = op.thread?.pitch
  if (!pitch || !op.majorDia) fail(at, 'give the thread size (nominal diameter) and the pitch.')
  const D = op.majorDia!, P = pitch!
  const toolDia = op.toolDia
  if (!toolDia) fail(at, 'give the thread mill diameter.')
  const tr = toolDia! / 2
  const internal = !op.external
  if (internal && toolDia! >= D) fail(at, `the thread mill (Ø${toolDia}) is not smaller than the thread (Ø${D}).`)
  const dir = threadDirection(internal, !!op.leftHand, !!op.conventionalThread)
  const multi = !!op.cutLength
  const rpm = rpmFor(c, toolDia!, s.millSpeed, 8000)
  const edgeFeed = op.feed ?? Math.max(1, Math.round(rpm * s.flutes * s.feedPerTooth))

  const plan = (depth: number, top: number): ThreadPlan => {
    const radius = internal ? (D - toolDia!) / 2 : (D - MINOR_EXTERNAL * P + toolDia!) / 2
    // The feed is on the cutting edge: the centre path is smaller (inside) or larger (outside) than the edge's circle
    const edgeRadius = internal ? radius + tr : radius - tr
    const turns = multi ? 1 : Math.ceil(depth / P - 1e-9)
    const low = top - depth
    return { radius, ccw: dir.ccw, rise: dir.rise, turns, low, high: low + turns * P, feed: Math.max(1, Math.round(edgeFeed * radius / edgeRadius)) }
  }

  /** One thread: lead-in arc, helix of whole turns in quarter arcs, lead-out arc; returns the path to draw */
  const cutOne = (b: Block, centre: P2, p: ThreadPlan): P2[] => {
    const R = p.radius
    const a = internal ? R / 2 : Math.max(1, tr)
    const start: P2 = [centre[0] + R, centre[1]]
    const z0 = p.rise ? p.low : p.high
    // Start the helix at angle 0; the lead-in arrives there tangent to it
    const outsideStart: P2 = [centre[0] + R + 2 * a, centre[1]]
    if (internal) {
      b.moveTo(centre, z0)
      b.line(centre, p.feed, z0)
      b.arc(start, [centre[0] + R / 2, centre[1]], p.ccw, p.feed)
    } else {
      b.moveTo(outsideStart, z0)
      b.line(outsideStart, p.feed, z0)
      b.arc(start, [centre[0] + R + a, centre[1]], !p.ccw, p.feed)
    }
    const total = p.turns * 4, dz = (p.rise ? 1 : -1) * P / 4
    let z = z0
    const drawn: P2[] = [start]
    for (let q = 1; q <= total; q++) {
      const k = ((p.ccw ? q : -q) % 4 + 4) % 4
      const q1 = [[1, 0], [0, 1], [-1, 0], [0, -1]][k]
      z += dz
      const to: P2 = [centre[0] + R * q1[0], centre[1] + R * q1[1]]
      b.arc(to, centre, p.ccw, p.feed, round3(z))
      drawn.push(to)
    }
    if (internal) b.arc(centre, [centre[0] + R / 2, centre[1]], p.ccw, p.feed)
    else b.arc(outsideStart, [centre[0] + R + a, centre[1]], !p.ccw, p.feed)
    b.rapidZ(s.safeZ)
    for (let i = 0; i <= 72; i++) drawn.push([centre[0] + R * Math.cos(i * Math.PI / 36), centre[1] + R * Math.sin(i * Math.PI / 36)])
    return drawn.slice(1)
  }

  const out: ExtraSide[] = []
  const threadJobs: { b: Block; centre: P2; p: ThreadPlan }[] = []
  if (internal) {
    const holes = pickedHoles(c)
    for (const side of sidesOf(holes.map(h => h.hole))) {
      const b = new Block(forSide(s, side), c.tops[side])
      const mine = holes.filter(h => h.hole.side === side)
      for (const { id, hole: h } of mine) {
        const where = `${id} (Ø${h.dia} at X${h.x} Y${h.y})`
        if (h.note) fail(at, `${where}: ${h.note}. Thread milling is made in plain holes only.`)
        if (h.dia >= D - 0.01) fail(at, `${where} is as big as the thread (Ø${D}) or bigger: there is nothing to cut.`)
        const minor = D - MINOR_INTERNAL * P
        if (h.dia < minor - 0.15) fail(at, `${where} is smaller than the thread's minor diameter (Ø${round3(minor)}): drill or bore it to Ø${round3(minor)} first.`)
        if (toolDia! + 0.4 > h.dia) fail(at, `the thread mill (Ø${toolDia}) does not go into ${where}: it needs 0.2 mm each side.`)
        if (!mouthOpen(c, h, side)) fail(at, `${where}: its face is not open yet (milled earlier by this list). Mill what covers it first.`)
        const depthHole = h.top - h.bottom
        const depth = op.threadDepth ?? (h.through ? depthHole : depthHole - 2 * P)
        if (depth < P) fail(at, `${where}: the thread would be shorter than one pitch (${P} mm).`)
        if (!h.through && depth > depthHole - P + 1e-9) fail(at, `${where} is blind ${round3(depthHole)} mm deep: a thread of ${round3(depth)} mm leaves less than one pitch of room at the bottom.`)
        if (h.through && depth > depthHole + 1e-9) fail(at, `${where} is only ${round3(depthHole)} mm deep: the thread cannot be ${round3(depth)} mm long.`)
        if (multi && op.cutLength! < depth - 1e-9) fail(at, `the cutting length of the thread mill (${op.cutLength} mm) is shorter than the thread (${round3(depth)} mm): a multi-tooth cutter makes it in one turn only when it is at least as long.`)
        // A thread right through the hole starts one pitch low, so the last full thread is cut to the bottom face
        const full = h.through && depth >= depthHole - 1e-9
        const p = plan(full ? depth + P : depth, h.top)
        threadJobs.push({ b, centre: [h.x, h.y], p })
        b.notes.push(`${where}: ${internal ? 'internal' : 'external'} ${op.thread!.name} ${op.leftHand ? 'left' : 'right'}-hand thread ${round3(depth)} mm long, cutter path radius ${round3(p.radius)} mm, ${p.turns} turn(s), ${p.rise ? 'up' : 'down'} the hole, ${p.ccw ? 'G03' : 'G02'} (${op.conventionalThread ? 'conventional' : 'climb'}).`)
      }
      emit(b, side)
    }
    return out
  }

  // External: at the given centres, on a boss that is already made to the thread's diameter
  const side = op.side
  if (!side) fail(at, 'choose the side for an external thread.')
  if (!op.at?.length) fail(at, 'give the centre of the boss (X Y) for an external thread.')
  if (!op.threadDepth) fail(at, 'give the length of the external thread, measured from the outer face.')
  if (op.threadDepth! < P) fail(at, `the thread would be shorter than one pitch (${P} mm).`)
  if (multi && op.cutLength! < op.threadDepth! - 1e-9) fail(at, `the cutting length of the thread mill (${op.cutLength} mm) is shorter than the thread (${op.threadDepth} mm).`)
  const b = new Block(forSide(s, side!), c.tops[side!])
  const minorExt = D - MINOR_EXTERNAL * P
  for (const centre of op.at!) {
    const p = plan(op.threadDepth!, c.tops[side!])
    threadJobs.push({ b, centre, p })
    b.notes.push(`External ${op.thread!.name} thread at X${centre[0]} Y${centre[1]}: ${round3(op.threadDepth!)} mm from the outer face, cutter path radius ${round3(p.radius)} mm to the thread's minor Ø${round3(minorExt)}. The boss must already be Ø${D} and clear of other metal by ${round3(2 * Math.max(1, tr) + tr)} mm: the code cannot see it.`)
  }
  emit(b, side!)
  return out

  function emit(b: Block, sd: Side) {
    const title = `THREAD MILL ${round3(toolDia!)} ${op.thread!.name}`
    b.tool(op.toolNo, title, rpm, () => {
      for (const job of threadJobs.filter(j => j.b === b)) b.paths.push(cutOne(b, job.centre, job.p))
    })
    b.paths = b.paths.filter(x => x.length)
    b.notes.push(`Thread mill: feed F is on the cutting edge (${edgeFeed} mm/min), the programmed feed is corrected for the helix radius. Set the cutter radius compensation to none; the helix already allows for the cutter. Take the first thread on a trial part.`)
    out.push(b.result(sd))
  }
}
/* ───────────────────────── Deep-hole drilling ───────────────────────── */

/** The z of each peck, from the surface `from` down to `bottom`, no peck deeper than `q` */
export function peckLevels(from: number, bottom: number, q: number): number[] {
  const out: number[] = []
  for (let z = from - q; z > bottom + 1e-9; z -= q) out.push(round3(z))
  out.push(round3(bottom))
  return out
}

function deepDrill(c: ExtraCtx): ExtraSide[] {
  const { op, at, base: s } = c
  const holes = pickedHoles(c)
  if (new Set(holes.map(h => h.hole.dia)).size > 1) fail(at, 'one tool makes one size. Make one operation for each hole size.')
  const dia = holes[0].hole.dia
  if (op.toolDia && Math.abs(op.toolDia - dia) > 0.01) fail(at, `the drill (Ø${op.toolDia}) is not the size of the hole (Ø${dia}).`)
  const limits = s.deepDrill ?? { maxRatio: 8, maxRatioCoolant: 30 }
  const q = op.peck ?? Math.round(0.5 * dia * 100) / 100
  if (q <= 0) fail(at, 'the peck depth must be more than zero.')
  const retract = op.retract ?? 1
  const rpm = rpmFor(c, dia, s.drillSpeed, 3000)
  const feed = op.feed ?? Math.round(rpm * Math.min(0.2, Math.max(0.05, 0.02 * dia)))
  const out: ExtraSide[] = []
  for (const side of sidesOf(holes.map(h => h.hole))) {
    const b = new Block(forSide(s, side), c.tops[side])
    const T = c.tops[side]
    const mine = holes.filter(h => h.hole.side === side)
    const limit = op.coolantThrough ? limits.maxRatioCoolant : limits.maxRatio
    for (const { id, hole: h } of mine) {
      if (h.note) fail(at, `${id}: ${h.note}.`)
      const depth = h.top - h.bottom
      const ratio = depth / h.dia
      if (ratio > limit + 1e-9) fail(at, `${id} is ${round3(ratio)} diameters deep: more than the ${limit} set for ${op.coolantThrough ? 'a coolant-through drill' : 'a drill without coolant through it'}. Use a gun drill, or change the limit in the settings.`)
      if (!mouthOpen(c, h, side)) fail(at, `${id}: its face is not open yet. Mill what covers it first.`)
    }
    b.tool(op.toolNo, `DRILL ${round3(dia)} DEEP`, rpm, () => {
      for (const { hole: h } of mine) {
        const from = h.top > T - 0.01 ? T : h.top
        const z = h.through ? h.bottom - 0.3 * dia - 1 : h.flat ? h.bottom : h.bottom - 0.3 * dia
        const depth = from + R_PLANE - z
        b.minutes += 0.04 + depth / feed * (op.chipBreak ? 1.2 : 1.5)
        if (b.fanuc) {
          // G83: full retract to R after each peck. G73: a short retract (the control's own amount) to break the chip.
          b.lines.push(`G98 ${op.chipBreak ? 'G73' : 'G83'} X${num(h.x)} Y${num(h.y)} Z${num(z)} R${num(from + R_PLANE)} Q${num(q)} F${feed}`)
          b.paths.push([[h.x, h.y]])
        } else {
          // No canned cycle is guessed for Siemens: the pecks are written out as plain moves
          b.rapidXY([h.x, h.y]); b.rapidZ(from + R_PLANE)
          let prev = from
          for (const [i, pz] of peckLevels(from, z, q).entries()) {
            if (i > 0) { if (op.chipBreak) b.rapidZ(round3(prev + retract)); else { b.rapidZ(from + R_PLANE); b.rapidZ(round3(prev + 1)) } }
            else b.rapidZ(from + 1)
            b.lines.push(`G01 Z${num(pz)} F${feed}`)
            b.z = pz; prev = pz
          }
          b.rapidZ(from + R_PLANE)
          b.paths.push([[h.x, h.y]])
        }
      }
      if (b.fanuc) b.lines.push('G80')
    })
    b.notes.push(`Deep drill Ø${round3(dia)}: peck ${num(q)} mm (${op.chipBreak ? `chip-breaking, retract ${b.fanuc ? 'set by the control (parameter)' : `${retract} mm`}` : 'full retract'}). Holes up to ${round3(Math.max(...mine.map(h => (h.hole.top - h.hole.bottom) / h.hole.dia)))} diameters deep.`)
    if (mine.some(h => (h.hole.top - h.hole.bottom) / h.hole.dia > 5)) b.notes.push('Deeper than 5 diameters: start the hole with a short drill or spot drill so the long drill is guided, and check that coolant reaches the tip.')
    if (op.coolantThrough) b.notes.push('Coolant-through drill: switch the through-spindle coolant on in your own M-code; this code writes only M08.')
    out.push(b.result(side))
  }
  return out
}

/* ───────────────────────── Rest milling ───────────────────────── */

export interface RestResult {
  /** The cutter-centre paths of the small cutter, each a run along a wall loop (or a whole loop) */
  runs: P2[][]
  /** Samples along the small cutter's wall loops that the big cutter left uncut */
  flagged: number
  total: number
}

/**
 * What the bigger cutter left in a pocket, and the path of a smaller one that cleans it.
 * The bigger cutter's centre can go anywhere in the pocket at least Rb from every wall (E). Everything within Rb of E
 * is cut. The smaller cutter walks its own wall loop (centre rs from the wall); a point of that loop is wanted when its
 * disc reaches metal farther than Rb from E. The runs are widened by `lead` mm each way so they begin and end where
 * the bigger cutter already cleared the metal. Every sample of every run is checked to be inside the pocket, rs from
 * every wall: the cutter cannot leave the pocket.
 */
export function restPath(pocket: Pocket, big: number, small: number, fail: (m: string) => never): RestResult {
  const Rb = big / 2, rs = small / 2
  const rings = pocket.loops.map(l => l.flatMap(sg => along(sg, 0.5).slice(0, -1)))
  const xs = rings[0].map(p => p[0]), ys = rings[0].map(p => p[1])
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
  const h = Math.max(0.25, Math.sqrt(((x1 - x0) * (y1 - y0)) / 160_000))
  const tol = 0.8 * h
  // E: where the bigger cutter's centre can be (on a grid, and along its own finishing loop)
  const E: P2[] = []
  for (let x = x0; x <= x1; x += h) for (let y = y0; y <= y1; y += h) if (inside([x, y], rings) && clearance([x, y], rings) >= Rb - 0.001) E.push([x, y])
  const bigLoops = pocket.loops.map(l => offsetLoop(l, Rb))
  if (!bigLoops.every((l): l is NonNullable<typeof l> => !!l && l.length > 0) || !E.length) fail(`the bigger cutter (Ø${big}) does not fit in this pocket, so nothing was cut by it. Mill the pocket first, or use a milling operation.`)
  for (const l of bigLoops) for (const sg of l!) E.push(...along(sg, 0.25))
  const reach = Rb - rs + tol
  const cell = Math.max(reach, 0.5)
  const grid = new Map<string, P2[]>()
  const key = (i: number, j: number) => `${i},${j}`
  for (const p of E) { const k = key(Math.floor(p[0] / cell), Math.floor(p[1] / cell)); (grid.get(k) ?? grid.set(k, []).get(k)!).push(p) }
  const near = (p: P2) => {
    const i = Math.floor(p[0] / cell), j = Math.floor(p[1] / cell)
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) if (grid.get(key(i + di, j + dj))?.some(e => dist(e, p) <= reach)) return true
    return false
  }

  const runs: P2[][] = []
  let flagged = 0, total = 0
  const step = 0.25
  const lead = Rb
  for (const loop of pocket.loops) {
    const small_ = offsetLoop(loop, rs)
    if (!small_ || !small_.length) return fail(`the smaller cutter (Ø${small}) does not fit this pocket's walls.`)
    const pts = small_.flatMap(sg => along(sg, step).slice(0, -1))
    // The proof: the small cutter's centre is inside the pocket and at least its radius from every wall
    for (const p of pts) if (!inside(p, rings) || clearance(p, rings) < rs - 0.02) return fail(`the smaller cutter would leave the pocket at X${round3(p[0])} Y${round3(p[1])}. Nothing was made.`)
    const flag = pts.map(p => !near(p))
    total += pts.length
    flagged += flag.filter(Boolean).length
    if (!flag.some(Boolean)) continue
    const n = pts.length, w = Math.ceil(lead / step)
    const wide = flag.map((_, i) => { for (let k = -w; k <= w; k++) if (flag[((i + k) % n + n) % n]) return true; return false })
    if (wide.every(Boolean)) {
      const first = flag.findIndex(f => !f)
      if (first < 0) return fail('the bigger cutter left almost the whole wall of this pocket. Use the smaller cutter for a contour milling operation instead.')
      runs.push([...pts.slice(first), ...pts.slice(0, first), pts[first]])
      continue
    }
    for (let i = 0; i < n; i++) {
      if (!wide[i] || wide[(i - 1 + n) % n]) continue
      const run: P2[] = []
      for (let k = i; wide[k % n]; k++) run.push(pts[k % n])
      runs.push(run)
    }
  }
  return { runs, flagged, total }
}

/** Drops points in the middle of a straight stretch: the same path in fewer lines */
export function straighten(run: P2[]): P2[] {
  return run.filter((p, i) => {
    if (i === 0 || i === run.length - 1) return true
    const a = run[i - 1], b = run[i + 1]
    const cross = (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])
    const dot = (p[0] - a[0]) * (b[0] - p[0]) + (p[1] - a[1]) * (b[1] - p[1])
    return Math.abs(cross) > 1e-9 || dot < 0
  })
}

function restMill(c: ExtraCtx): ExtraSide[] {
  const { op, at, base: s } = c
  const small = op.toolDia
  if (!small) fail(at, 'give the diameter of the smaller cutter.')
  const pockets = op.features.filter(id => id.startsWith('P')).map(id => ({ id, pocket: c.part.pockets[Number(id.slice(1))] }))
  if (op.features.some(id => id.startsWith('H'))) fail(at, 'choose pockets, not holes.')
  if (!pockets.length) fail(at, 'no pocket is chosen.')
  const rpm = rpmFor(c, small!, s.millSpeed, 6000)
  const feed = op.feed ?? Math.max(1, Math.round(rpm * s.flutes * s.feedPerTooth))
  const plunge = Math.max(1, Math.round(feed / 3))
  const out: ExtraSide[] = []
  for (const side of sidesOf(pockets.map(p => p.pocket ?? { side: 'A' as Side }))) {
    const b = new Block(forSide(s, side), c.tops[side])
    const T = c.tops[side]
    const jobs: { id: string; pocket: Pocket; result: RestResult }[] = []
    for (const { id, pocket } of pockets.filter(p => p.pocket?.side === side)) {
      if (!pocket) fail(at, `${id} is not on this model any more. Choose it again.`)
      if (pocket.open) fail(at, `${id} is a step or open slot: rest milling is made in closed pockets only.`)
      if (pocket.top < T - 0.01) fail(at, `${id}: its mouth is below the outer face, and what lies over it is not known to this operation. Rest milling is made where the pocket opens at the outer face.`)
      const bigDia = c.cutBy.get(pocket)
      if (!c.cut(side).includes(pocket) || !bigDia) fail(at, `${id} has not been milled by a bigger cutter earlier in the list. Add a milling operation for it first.`)
      if (op.bigDia && Math.abs(op.bigDia - bigDia!) > 0.01) fail(at, `${id} was milled with Ø${bigDia}, not Ø${op.bigDia}.`)
      if (small! >= bigDia! - 0.01) fail(at, `the rest cutter (Ø${small}) is not smaller than the one that milled the pocket (Ø${bigDia}).`)
      jobs.push({ id, pocket, result: restPath(pocket, bigDia!, small!, m => fail(at, `${id}: ${m}`)) })
    }
    const todo = jobs.filter(j => j.result.runs.length)
    for (const j of jobs.filter(x => !x.result.runs.length)) b.notes.push(`${j.id}: the bigger cutter left nothing this smaller one can reach. Nothing is cut.`)
    if (todo.length) {
      b.tool(op.toolNo, `END MILL ${round3(small!)}`, rpm, () => {
        for (const { pocket, result } of todo) {
          const bottom = pocket.floor - (pocket.through ? 1 : 0)
          const depth = pocket.top - bottom
          const passes = Math.max(1, Math.ceil(depth / small! - 1e-9))
          for (let k = 1; k <= passes; k++) {
            const level = k === passes ? bottom : pocket.top - depth * k / passes
            for (const run of result.runs.map(straighten)) {
              b.moveTo(run[0], pocket.top)
              b.line(run[0], plunge, level)
              for (const p of run.slice(1)) b.line(p, feed)
            }
          }
          for (const run of result.runs) b.paths.push(run)
          b.outlines.push(...pocket.loops.map(polygonOf))
        }
      })
      for (const j of todo) b.notes.push(`${j.id}: rest milling after Ø${c.cutBy.get(j.pocket)}: ${j.result.runs.length} run(s) along the walls where the bigger cutter left metal (${j.result.flagged} of ${j.result.total} wall points). Metal thinner than about 0.2 mm is not counted as left over. Every path point is checked to be inside the pocket, at least the cutter's radius from every wall.`)
      b.notes.push('Rest milling: the cutter centre is on the path (no G41 / G42), cutting down in steps no deeper than the cutter is wide.')
    }
    if (b.lines.length || b.notes.length) out.push(b.result(side))
  }
  return out
}

/* ───────────────────────── Engraving ───────────────────────── */

function engrave(c: ExtraCtx): ExtraSide[] {
  const { op, at, base: s } = c
  const tool = op.toolDia
  if (!tool) fail(at, 'give the engraving tool diameter (its tip).')
  const text = (op.text ?? '').toUpperCase()
  if (!text.trim()) fail(at, 'give the text.')
  if (text.length > 40) fail(at, 'the text is longer than 40 characters.')
  const bad = [...text].find(ch => ch !== ' ' && !ENGRAVE_FONT[ch])
  if (bad) fail(at, `the character "${bad}" is not in the built-in stroke font (A-Z, 0-9, space and - . / : ).`)
  const height = op.height, depth = op.depth
  if (!height || height < 1 || height > 200) fail(at, 'the letter height must be between 1 and 200 mm.')
  if (!depth || depth < 0.02 || depth > 3) fail(at, 'the depth must be between 0.02 and 3 mm.')
  if (tool! > height! / 8) fail(at, `the tool tip (Ø${tool}) is too wide for letters ${height} mm high: the strokes would run into each other. Use a tip of ${round3(height! / 8)} mm or less, or taller letters.`)
  const x = op.x ?? 0, y = op.y ?? 0
  const strokes = engraveText(text, height!, x, y, op.angle ?? 0)
  const tr = tool! / 2
  const picked = op.features.filter(id => id.startsWith('P'))
  if (op.features.some(id => id.startsWith('H'))) fail(at, 'choose a pocket floor (or nothing, for the outer face), not a hole.')
  if (picked.length > 1) fail(at, 'choose one pocket floor.')
  let side: Side, faceZ: number, outline: P2[][] = []
  if (picked.length) {
    const pocket = c.part.pockets[Number(picked[0].slice(1))]
    if (!pocket) return fail(at, `${picked[0]} is not on this model any more. Choose it again.`)
    if (pocket.open) fail(at, `${picked[0]} is a step or open slot: engrave on the floor of a closed pocket, or on the outer face.`)
    if (!c.cut(pocket.side).includes(pocket)) fail(at, `${picked[0]} has not been milled earlier in the list: its floor does not exist yet.`)
    side = pocket.side; faceZ = pocket.floor
    const rings = pocket.loops.map(l => l.flatMap(sg => along(sg, 0.5).slice(0, -1)))
    for (const st of strokes) for (const p of st) {
      if (!inside(p, rings) || clearance(p, rings) < tr + 0.3) fail(at, `the text does not fit on the floor of ${picked[0]}: the point X${round3(p[0])} Y${round3(p[1])} is outside it or within ${round3(tr + 0.3)} mm of a wall or island.`)
    }
    outline = pocket.loops.map(polygonOf)
  } else {
    if (c.part.turned) fail(at, 'this is a turned part: there is no flat block face to engrave. Choose a pocket floor.')
    if (!op.side) fail(at, 'choose the side of the outer face to engrave.')
    side = op.side!
    faceZ = c.tops[side]
    const ext = c.part.extentBy[side]
    const m = tr + 0.5
    for (const st of strokes) for (const p of st) {
      if (p[0] < ext.x[0] + m || p[0] > ext.x[1] - m || p[1] < ext.y[0] + m || p[1] > ext.y[1] - m) fail(at, `the text runs off the part's face at X${round3(p[0])} Y${round3(p[1])} (the face is X ${round3(ext.x[0])} to ${round3(ext.x[1])}, Y ${round3(ext.y[0])} to ${round3(ext.y[1])}).`)
    }
    const T = c.tops[side]
    if (c.part.pockets.some(p => p.side === side && p.open)) fail(at, 'this side has a step or open slot, so its outer face is not one flat face. Engrave on a pocket floor instead.')
    for (const pocket of c.part.pockets.filter(p => p.side === side && p.top > T - 0.01)) {
      const rings = pocket.loops.map(l => l.flatMap(sg => along(sg, 0.5).slice(0, -1)))
      for (const st of strokes) for (const p of st) if (inside(p, rings) || clearance(p, rings) < tr + 0.2) fail(at, `the text runs over a pocket opening in the outer face (at X${round3(p[0])} Y${round3(p[1])}).`)
    }
    for (const h of c.part.holes.filter(hh => hh.side === side && hh.top > T - 0.01)) {
      for (const st of strokes) for (const p of st) if (dist(p, [h.x, h.y]) < h.dia / 2 + tr + 0.2) fail(at, `the text runs over the hole Ø${h.dia} at X${h.x} Y${h.y}.`)
    }
  }
  const b = new Block(forSide(s, side), c.tops[side])
  const rpm = op.rpm ?? Math.round(Math.min(10_000, 1000 * s.millSpeed / (Math.PI * Math.max(tool!, 3))))
  const feed = op.feed ?? Math.max(1, Math.round(rpm * 0.01 * Math.max(1, s.flutes / 2)))
  const plunge = Math.max(1, Math.round(feed / 3))
  const stepDown = op.stepDown ?? s.stepDown
  const levels = Math.max(1, Math.ceil(depth! / Math.min(stepDown, 1) - 1e-9))
  b.tool(op.toolNo, `ENGRAVING TOOL ${round3(tool!)}`, rpm, () => {
    b.note(`TEXT ${text.replace(/[^A-Z0-9 ./:-]/g, ' ')}`)
    for (let k = 1; k <= levels; k++) {
      const z = round3(faceZ - depth! * k / levels)
      for (const st of strokes) {
        b.moveTo(st[0], faceZ)
        b.line(st[0], plunge, z)
        for (const p of st.slice(1)) b.line(p, feed)
      }
    }
    b.paths.push(...strokes)
  })
  b.outlines.push(...outline)
  b.notes.push(`Engraved "${text}", letters ${height} mm high, ${depth} mm deep in ${levels} step(s), on ${picked.length ? `the floor of ${picked[0]}` : `the outer face of side ${side}`}. Single-stroke font written for this module; the tool tip centre follows the stroke. The text starts at X${num(x)} Y${num(y)} (lower left) as seen from side ${side}.`)
  return [b.result(side)]
}

/** The entry point manual.ts calls for the four new operation kinds */
export function extraOperation(c: ExtraCtx): ExtraSide[] {
  switch (c.op.kind) {
    case 'THREAD_MILL': return threadMill(c)
    case 'DEEP_DRILL': return deepDrill(c)
    case 'REST': return restMill(c)
    case 'ENGRAVE': return engrave(c)
    case 'BACK_BORE': return backBore(c)
    case 'GUN_DRILL': return gunDrill(c)
    case 'PLAN_CONTOUR': return planarContour(c)
    case 'PLAN_FACE': return planarFace(c)
    case 'FLOOR_CLEAN': return floorClean(c)
    case 'T_SLOT':
    case 'DOVETAIL': return undercut(c)
  }
}
