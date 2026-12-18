// Milling options for VMC by-hand pockets and contours, all pure geometry: helical entry, lead-in / lead-out of the
// finish pass, cutter compensation (G41 / G42) and trochoidal clearing of slots. mill.ts asks for the moves and writes
// the lines; nothing here knows the control's words except the compensation block words.
//
// Rules this file keeps: the cutter's edge never crosses a wall (every point is checked against the outline again
// with the same test pocketPath uses), nothing is planned below the floor (heights are given by the caller), and when
// an option cannot be made safely it says why and the caller falls back to the plain path with a note. Nothing here is
// proven on a machine (docs/cam.md).
import { type P2, type Pocket, type Seg2, along, clearance, dist, inside } from './pockets'

/** One move: a line or an arc (or half a circle of a helix). `z` is the height it ends at; left out the height stays. */
export interface Move { seg: Seg2; z?: number; /** Fed at the plunge rate */ slow?: boolean; /** Words written after G01 / G02 / G03 (G41 D1, G40) */ words?: string }

export interface MillOptions {
  /** Closed pockets: enter by a helix (angle in degrees); `dia` is the diameter of the cutter-centre circle, left out 0.6 of the cutter */
  helix?: { dia?: number; angle: number }
  /** Finish passes of closed pockets: tangent arc (radius) or straight line (length) in and out */
  lead?: { kind: 'ARC' | 'LINE'; size?: number }
  /** Cutter compensation on the finish pass: the offset number (Fanuc D register, Siemens cutting edge D) */
  comp?: { dNo: number; /** Safe arc approach: arc with compensation off, then a straight G41 / G40 move; angle in degrees, clearance in mm */ arc?: { angle: number; clear: number } }
  /** Slots: trochoidal loops instead of a slotting pass */
  trochoidal?: boolean
}

/** What the operation form holds (cam.validation.ts) */
export interface MillOptionInput {
  entry?: 'RAMP' | 'HELIX'; helixDia?: number; helixAngle?: number
  lead?: 'NONE' | 'ARC' | 'LINE'; leadSize?: number
  comp?: boolean; compNo?: number
  /** Arc approach with compensation (see compArcApproach): the arc is cut with G40, only the straight move has G41 / G40 */
  compArc?: boolean; compArcAngle?: number; compClear?: number
  trochoidal?: boolean
}

const DEG = Math.PI / 180
/** A straight lead is drawn at 45° to the wall */
const LEAD_ANGLE = 45 * DEG
const MAX_TURNS = 40
/** Default clearance added to the cutter radius for the straight start-up and cancel move of the arc approach, mm */
const ARC_CLEAR = 1

export const hasMillOptions = (o: MillOptionInput) => o.entry === 'HELIX' || (!!o.lead && o.lead !== 'NONE') || !!o.comp || !!o.compArc || !!o.trochoidal

/** The options of one operation, or a plain refusal. `tool` is the cutter diameter. */
export function millOptionsOf(op: MillOptionInput & { kind: string; toolNo: number; toolDia?: number }, at: string): MillOptions | undefined {
  if (!hasMillOptions(op)) return undefined
  if (op.kind !== 'MILL') throw new Error(`${at}: helical entry, lead-in / lead-out, cutter compensation and trochoidal paths belong to milling only.`)
  if (!op.comp && (op.compArc || op.compArcAngle !== undefined || op.compClear !== undefined)) throw new Error(`${at}: the arc approach belongs to cutter compensation. Turn compensation on, or clear the arc approach.`)
  if (op.comp && op.compArc && op.lead !== 'ARC') throw new Error(`${at}: the arc approach needs "Tangent arc" as the lead-in.`)
  if (op.comp && op.lead === 'ARC' && !op.compArc) throw new Error(`${at}: cutter compensation (G41 / G42) must start on a straight move. Choose a line lead-in, switch on the arc approach (arc cut with compensation off, then a straight start-up move), or turn compensation off.`)
  if (op.comp && op.compArc) {
    const clear = op.compClear ?? ARC_CLEAR
    return {
      lead: { kind: 'ARC', size: op.leadSize },
      comp: { dNo: op.compNo ?? op.toolNo, arc: { angle: op.compArcAngle ?? 90, clear } },
      ...(op.entry === 'HELIX' && { helix: { dia: op.helixDia, angle: op.helixAngle ?? 3 } }),
      ...(op.trochoidal && { trochoidal: true }),
    }
  }
  if (op.comp && op.leadSize !== undefined && op.toolDia && op.leadSize * Math.sin(LEAD_ANGLE) < op.toolDia / 2 + 0.1) {
    throw new Error(`${at}: with cutter compensation the lead-in line must be at least ${Math.ceil((op.toolDia / 2 + 0.1) / Math.sin(LEAD_ANGLE) * 10) / 10} mm long for a Ø${op.toolDia} cutter, or the cutter would cut into the wall on the way in.`)
  }
  const lead = op.comp ? { kind: 'LINE' as const, size: op.leadSize } : op.lead && op.lead !== 'NONE' ? { kind: op.lead, size: op.leadSize } : undefined
  return {
    ...(op.entry === 'HELIX' && { helix: { dia: op.helixDia, angle: op.helixAngle ?? 3 } }),
    ...(lead && { lead }),
    ...(op.comp && { comp: { dNo: op.compNo ?? op.toolNo } }),
    ...(op.trochoidal && { trochoidal: true }),
  }
}

/* ── Small geometry ─────────────────────────────────────────────────────── */

const ringsOf = (pocket: Pocket): P2[][] => pocket.loops.map(l => l.flatMap(s => along(s, 0.5).slice(0, -1)))
/** Inside the opening and at least `least` from every wall (the same tolerance pocketPath uses) */
const free = (p: P2, rings: P2[][], least: number) => inside(p, rings) && clearance(p, rings) >= least - 0.02
const left = (d: P2): P2 => [-d[1], d[0]]
const at = (p: P2, d: P2, k: number): P2 => [p[0] + d[0] * k, p[1] + d[1] * k]

/** The direction of travel at the start or end of a piece */
export function directionAt(s: Seg2, atEnd: boolean): P2 {
  if (!s.arc) { const l = dist(s.from, s.to); return [(s.to[0] - s.from[0]) / l, (s.to[1] - s.from[1]) / l] }
  const p = atEnd ? s.to : s.from, { c, r, ccw } = s.arc
  const rx = (p[0] - c[0]) / r, ry = (p[1] - c[1]) / r
  return ccw ? [-ry, rx] : [ry, -rx]
}

/* ── Helical entry ──────────────────────────────────────────────────────── */

export interface HelixSpot { c: P2; rho: number }

/**
 * The best place on a roughing row for a helix: the circle of cutter-centre radius `rho` about `c` stays at least
 * `tool / 2 + allowance` from every wall and island. Null when even the smallest ring (a path Ø of 0.3 cutters)
 * does not fit: the caller ramps instead and says so.
 */
export function helixSpot(pocket: Pocket, row: [P2, P2], tool: number, allowance: number, wanted?: number): HelixSpot | null {
  const rings = ringsOf(pocket), keep = tool / 2 + allowance
  const rho0 = (wanted ?? 0.6 * tool) / 2, rhoMin = 0.15 * tool
  const n = Math.max(1, Math.ceil(dist(row[0], row[1]) / 0.25))
  let best: HelixSpot | null = null
  for (let i = 0; i <= n; i++) {
    const c: P2 = [row[0][0] + (row[1][0] - row[0][0]) * i / n, row[0][1] + (row[1][1] - row[0][1]) * i / n]
    if (!inside(c, rings)) continue
    const rho = Math.min(rho0, clearance(c, rings) - keep - 0.05)
    if (rho >= rhoMin && (!best || rho > best.rho + 1e-9)) best = { c, rho }
  }
  return best
}

/**
 * A helix down from `zFrom` to `zTo`, then one flat circle to clean the slope. It starts at `c` plus `rho` in the
 * direction `phi0` and ends there. Null when the ring is so small it would take more than 40 turns.
 */
export function helixMoves(spot: HelixSpot, zFrom: number, zTo: number, ccw: boolean, angleDeg: number, phi0 = 0): Move[] | null {
  const { c, rho } = spot
  const drop = zFrom - zTo
  const pitch = 2 * Math.PI * rho * Math.tan(angleDeg * DEG)
  const turns = Math.max(1, Math.ceil(drop / pitch - 1e-9))
  if (turns > MAX_TURNS) return null
  const sg = ccw ? 1 : -1
  const pt = (a: number): P2 => [c[0] + rho * Math.cos(phi0 + sg * a), c[1] + rho * Math.sin(phi0 + sg * a)]
  const halves = turns * 2
  const out: Move[] = []
  for (let h = 0; h < halves + 2; h++) {
    const down = h < halves
    out.push({ seg: { from: pt(h * Math.PI), to: pt((h + 1) * Math.PI), arc: { c, r: rho, ccw } }, z: down ? (h === halves - 1 ? zTo : zFrom - drop * (h + 1) / halves) : zTo, slow: down })
  }
  return out
}

/** Where the helix starts: the first point of its circle */
export const helixStart = (spot: HelixSpot, phi0 = 0): P2 => [spot.c[0] + spot.rho * Math.cos(phi0), spot.c[1] + spot.rho * Math.sin(phi0)]

/** A straight move at depth from `a` to `b` keeps the cutter off the walls and their allowance */
export function linkIsFree(pocket: Pocket, a: P2, b: P2, tool: number, allowance: number): boolean {
  const rings = ringsOf(pocket)
  return along({ from: a, to: b }, 0.5).every(p => free(p, rings, tool / 2 + allowance))
}

/* ── Trochoidal clearing of a slot ──────────────────────────────────────── */

export interface Trochoid {
  /** Where the cutter comes down, and the helix that gets it down on the first loop */
  start: P2
  down: (zFrom: number, zTo: number) => Move[] | null
  /** The rest of the loops at the floor height of the level, linked along the slot */
  loops: Move[]
  rho: number
  count: number
  /** For the picture: everything the centre travels */
  path: P2[]
}

/**
 * Round loops along the middle of a straight slot, each overlapping the one before. The loops' radius is half of the
 * room the cutter centre has (so the loops reach the wall's finishing allowance on both sides) and may not exceed 0.9
 * of the cutter radius, or a core would be left in the loop. Climb: the loops turn counter-clockwise (M03).
 * Not for pockets with islands, wide pockets or short ones: `why` says it and the caller cuts the normal passes.
 */
export function trochoidal(pocket: Pocket, tool: number, allowance: number, conventional: boolean, angleDeg: number, maxDrop: number, stepFrac = 0.15): Trochoid | { why: string } {
  if (pocket.open) return { why: 'it is a step or open slot' }
  if (pocket.loops.length !== 1) return { why: 'it has an island' }
  const rings = ringsOf(pocket), ring = rings[0]
  const xs = ring.map(p => p[0]), ys = ring.map(p => p[1])
  const wx = Math.max(...xs) - Math.min(...xs), wy = Math.max(...ys) - Math.min(...ys)
  if (Math.max(wx, wy) < 2.5 * Math.min(wx, wy)) return { why: 'it is not a slot (less than 2.5 times longer than wide)' }
  const swap = wy > wx
  const d: P2 = swap ? [0, 1] : [1, 0], n = left(d)
  const r = tool / 2, keep = r + allowance
  const along1 = (p: P2) => p[0] * d[0] + p[1] * d[1], across = (p: P2) => p[0] * n[0] + p[1] * n[1]
  const aMin = Math.min(...ring.map(along1)), aMax = Math.max(...ring.map(along1))
  const lo = Math.min(...ring.map(across)) + keep, hi = Math.max(...ring.map(across)) - keep
  const room = hi - lo
  if (room < 2 * Math.max(0.3, 0.05 * tool) + 0.04) return { why: 'the slot is too narrow for loops: it is cut straight' }
  if (room / 2 > 0.9 * r) return { why: `the slot is too wide for one row of loops (room for the cutter centre ${Math.round(room * 100) / 100} mm, at most ${Math.round(1.8 * r * 100) / 100} mm)` }
  const rho = room / 2 - 0.02, mid = (lo + hi) / 2
  const centre = (a: number): P2 => [d[0] * a + n[0] * mid, d[1] * a + n[1] * mid]
  const circleFree = (c: P2) => free(c, rings, keep) && Array.from({ length: 36 }, (_, i) => [c[0] + rho * Math.cos(i * Math.PI / 18), c[1] + rho * Math.sin(i * Math.PI / 18)] as P2).every(p => free(p, rings, keep))
  let first = NaN, last = NaN
  for (let a = aMin; a <= aMax; a += 0.05) if (circleFree(centre(a))) { if (Number.isNaN(first)) first = a; last = a }
  if (Number.isNaN(first)) return { why: 'no loop fits in it' }
  const count = last - first < 1e-6 ? 1 : Math.ceil((last - first) / (stepFrac * tool)) + 1
  const centres = Array.from({ length: count }, (_, i) => centre(count === 1 ? first : first + (last - first) * i / (count - 1)))
  if (!centres.every(circleFree)) return { why: 'the slot is not straight enough for loops' }

  const ccw = !conventional, sg = ccw ? 1 : -1
  // The loop starts on the side from which it moves along the slot: below the centre for ccw, above for cw
  const startOf = (c: P2): P2 => [c[0] - sg * rho * n[0], c[1] - sg * rho * n[1]]
  const phi0 = Math.atan2(-sg * n[1], -sg * n[0])
  const starts = centres.map(startOf)
  for (let i = 1; i < count; i++) {
    // The link along the slot is on the loops' own edge
    if (!Array.from({ length: 11 }, (_, k) => at(starts[i - 1], d, dist(starts[i - 1], starts[i]) * k / 10)).every(p => free(p, rings, keep))) return { why: 'the slot is not straight enough for loops' }
  }
  const spot = { c: centres[0], rho }
  const down = (zFrom: number, zTo: number) => helixMoves(spot, zFrom, zTo, ccw, angleDeg, phi0)
  if (!down(maxDrop + 1, 0)) return { why: 'the loops are too small to ramp down in' }
  const loops: Move[] = []
  for (let i = 1; i < count; i++) {
    loops.push({ seg: { from: starts[i - 1], to: starts[i] } })
    for (const h of [0, 1]) {
      const a = (h * Math.PI), b = ((h + 1) * Math.PI)
      const pt = (k: number): P2 => [centres[i][0] + rho * Math.cos(phi0 + sg * k), centres[i][1] + rho * Math.sin(phi0 + sg * k)]
      loops.push({ seg: { from: pt(a), to: pt(b), arc: { c: centres[i], r: rho, ccw } } })
    }
  }
  const path: P2[] = [...Array.from({ length: 73 }, (_, k): P2 => [centres[0][0] + rho * Math.cos(phi0 + sg * k * Math.PI / 36), centres[0][1] + rho * Math.sin(phi0 + sg * k * Math.PI / 36)]), ...loops.flatMap(m => along(m.seg, 1))]
  return { start: starts[0], down, loops, rho, count, path }
}

/* ── Lead-in, lead-out and cutter compensation on a finish loop ─────────── */

export interface FinishPlan {
  /** Where the cutter comes down (never compensated), and everything after it up to the exit */
  plunge: P2
  moves: Move[]
  note: string
}

export interface FinishInput {
  /** The cutter-centre path of the wall pass (what the plain program follows) */
  loop: Seg2[]
  /** The wall itself, the same way round: what the control offsets when compensation is on */
  wall: Seg2[]
  /** The pocket (outline and islands) */
  pocket: Pocket
  /** Cutter diameter and the allowance the roughing leaves */
  tool: number
  allowance: number
  /** -1 when the loops run the conventional way (cutter on the right of the travel) */
  sg: 1 | -1
  lead: NonNullable<MillOptions['lead']>
  comp?: MillOptions['comp']
  dialect: 'FANUC' | 'SIEMENS'
}

const longestStraight = (loop: Seg2[]) => loop.reduce((best, seg, j) => !seg.arc && (loop[best].arc || dist(seg.from, seg.to) > dist(loop[best].from, loop[best].to)) ? j : best, 0)

/** The loop as one run from its start point (the middle of the longest straight wall) round to the same point */
function rotated(loop: Seg2[]): { start: P2; body: Seg2[] } {
  const i = longestStraight(loop), first = loop[i]
  const start: P2 = first.arc ? first.from : [(first.from[0] + first.to[0]) / 2, (first.from[1] + first.to[1]) / 2]
  return { start, body: [first.arc ? first : { from: start, to: first.to }, ...loop.slice(i + 1), ...loop.slice(0, i), ...(first.arc ? [] : [{ from: first.from, to: start }])] }
}

/** A lead piece that ends at `S` (in) or starts at `S` (out); `ni` points into the opening */
function leadPiece(kind: 'ARC' | 'LINE', size: number, S: P2, d: P2, ni: P2, into: boolean): Seg2 {
  const along = into ? -1 : 1
  if (kind === 'ARC') {
    const c: P2 = [S[0] + size * ni[0], S[1] + size * ni[1]]
    const far: P2 = [S[0] + size * (ni[0] + along * d[0]), S[1] + size * (ni[1] + along * d[1])]
    const ccw = d[0] * ni[1] - d[1] * ni[0] > 0
    return into ? { from: far, to: S, arc: { c, r: size, ccw } } : { from: S, to: far, arc: { c, r: size, ccw } }
  }
  const far: P2 = [S[0] + size * (Math.sin(LEAD_ANGLE) * ni[0] + along * Math.cos(LEAD_ANGLE) * d[0]), S[1] + size * (Math.sin(LEAD_ANGLE) * ni[1] + along * Math.cos(LEAD_ANGLE) * d[1])]
  return into ? { from: far, to: S } : { from: S, to: far }
}

/**
 * The finish pass of one closed loop with a lead-in and lead-out, and with G41 / G42 when asked. Tries the size given,
 * then half and a quarter of it. Null (`why`) when no size keeps the cutter inside the opening and on the right side
 * of every wall; the caller then cuts the plain pass. With compensation the loop run is the wall itself and the
 * control keeps the cutter one radius to the inside; the lead-in line then is the start-up move and must be at
 * least a radius away from the wall where it begins.
 */
export function finishPlan(i: FinishInput): FinishPlan | { why: string } {
  const rings = ringsOf(i.pocket), r = i.tool / 2, keep = r + i.allowance
  const comp = !!i.comp
  if (i.comp?.arc && i.lead.kind === 'ARC') return compArcApproach(i, i.comp.arc)
  if (comp && i.lead.kind !== 'LINE') return { why: 'compensation needs a straight lead-in' }
  const run = rotated(comp ? i.wall : i.loop)
  const S = run.start
  const dIn = directionAt(run.body[0], false), dOut = directionAt(run.body[run.body.length - 1], true)
  const into = (d: P2): P2 => { const l = left(d); return [i.sg * l[0], i.sg * l[1]] }
  // The cutter centre when the loop is on the wall: one radius to the inside when compensating
  const centreOf = (p: P2, d: P2): P2 => comp ? at(p, into(d), r) : p
  const base = i.lead.size ?? (comp ? Math.max(2 * r, 1.5) : Math.max(1, 0.5 * i.tool))
  const smallest = comp ? (r + 0.1) / Math.sin(LEAD_ANGLE) : 0.4
  const sizes = [base, base / 2, base / 4].filter((s, k) => k === 0 || s >= smallest)
  for (const size of sizes) {
    const a = leadPiece(i.lead.kind, size, S, dIn, into(dIn), true)
    const b = leadPiece(i.lead.kind, size, S, dOut, into(dOut), false)
    // Where the cutter comes down must leave the walls their finishing allowance; the rest only the wall's own size
    if (!free(a.from, rings, keep) || !free(b.to, rings, r)) continue
    const aPoints = along(comp ? { from: a.from, to: centreOf(S, dIn) } : a, 0.5)
    const bPoints = along(comp ? { from: centreOf(S, dOut), to: b.to } : b, 0.5)
    if (![...aPoints, ...bPoints].every(p => free(p, rings, r))) continue
    const side = i.sg === 1 ? 'G41' : 'G42'
    const words = `${side} D${i.comp?.dNo ?? 0}`
    const moves: Move[] = [
      { seg: a, ...(comp && { words }) },
      ...run.body.map((seg): Move => ({ seg })),
      { seg: b, ...(comp && { words: 'G40' }) },
    ]
    const kind = i.lead.kind === 'ARC' ? `arc of radius ${size}` : `${size} mm line`
    return {
      plunge: a.from, moves,
      note: `${kind} in and out${comp ? `, cutter compensation ${side} D${i.comp?.dNo} (${i.dialect === 'FANUC' ? 'Fanuc: offset register D' : 'Siemens: cutting edge D'} must hold the cutter radius ${Math.round(r * 1000) / 1000} mm)` : ''}`,
    }
  }
  return { why: `no room for a ${i.lead.kind === 'ARC' ? 'tangent arc' : 'straight'} lead-in of that size${comp ? ' that keeps the cutter off the wall at the start-up' : ''}` }
}

/**
 * Safe arc approach with cutter compensation. No G41 / G42 word is ever read inside a G02 / G03 block (Fanuc raises
 * an alarm for a start-up or cancel inside an arc). So:
 *   in:  arc cut with compensation OFF (G02 / G03, ends tangent to the wall at a point one cutter radius off the wall)
 *        then `G01 G41|G42 D..` straight along the wall (tangent, length = radius + clearance) onto the programmed wall
 *   wall: the contour with compensation on
 *   out: `G01 G40` straight along the wall (same length) to a point one radius off the wall, then an arc, comp off.
 * The straight moves are parallel to the wall, so the compensation vector builds up without gouging.
 * Rule: the start-up and cancel move must be longer than the cutter radius (MASSO G41 page, Acurite 3500i manual).
 */
function compArcApproach(i: FinishInput, a: { angle: number; clear: number }): FinishPlan | { why: string } {
  const rings = ringsOf(i.pocket), r = i.tool / 2, keep = r + i.allowance, L = r + a.clear
  const run = rotated(i.wall), S = run.start
  if (run.body[0].arc) return { why: `the wall has no straight piece for the start-up move (needs ${num3(L)} mm: radius ${num3(r)} + clearance ${num3(a.clear)})` }
  const d = directionAt(run.body[0], false), dOut = directionAt(run.body[run.body.length - 1], true)
  const l = left(d), n: P2 = [i.sg * l[0], i.sg * l[1]]
  const lo = left(dOut), nOut: P2 = [i.sg * lo[0], i.sg * lo[1]]
  const Q = at(at(S, d, -L), n, r), E = at(at(S, dOut, L), nOut, r)
  const roomAhead = (p: P2, dir: P2) => { let k = 0; while (k < 200 && free(at(p, dir, k + 0.25), rings, r)) k += 0.25; return k }
  const lineBack = along({ from: Q, to: at(S, n, r) }, 0.25), lineFwd = along({ from: at(S, nOut, r), to: E }, 0.25)
  if (!lineBack.every(p => free(p, rings, r)) || !lineFwd.every(p => free(p, rings, r))) {
    const room = Math.min(roomAhead(at(S, n, r), [-d[0], -d[1]]), roomAhead(at(S, nOut, r), dOut))
    return { why: `no room for the straight start-up and cancel move: it must be ${num3(L)} mm long (cutter radius ${num3(r)} + clearance ${num3(a.clear)}) along the wall, only about ${num3(room)} mm is free` }
  }
  const ang = a.angle * DEG
  const rot = (v: P2, t: number): P2 => [v[0] * Math.cos(t) - v[1] * Math.sin(t), v[0] * Math.sin(t) + v[1] * Math.cos(t)]
  const ccwIn = d[0] * n[1] - d[1] * n[0] > 0, ccwOut = dOut[0] * nOut[1] - dOut[1] * nOut[0] > 0
  const base = i.lead.size ?? Math.max(2 * r, 1.5)
  for (const R of [base, base / 2, base / 4].filter((v, k) => k === 0 || v >= 0.4)) {
    const cIn = at(Q, n, R), cOut = at(E, nOut, R)
    const startV = rot([-n[0], -n[1]], ccwIn ? -ang : ang), endV = rot([-nOut[0], -nOut[1]], ccwOut ? ang : -ang)
    const arcIn: Seg2 = { from: at(cIn, startV, R), to: Q, arc: { c: cIn, r: R, ccw: ccwIn } }
    const arcOut: Seg2 = { from: E, to: at(cOut, endV, R), arc: { c: cOut, r: R, ccw: ccwOut } }
    if (!free(arcIn.from, rings, keep) || !free(arcOut.to, rings, r)) continue
    if (![...along(arcIn, 0.25), ...along(arcOut, 0.25)].every(p => free(p, rings, r))) continue
    const side = i.sg === 1 ? 'G41' : 'G42', dNo = i.comp?.dNo ?? 0
    const moves: Move[] = [
      { seg: arcIn },
      { seg: { from: Q, to: S }, words: `${side} D${dNo}` },
      ...run.body.map((seg): Move => ({ seg })),
      { seg: { from: S, to: E }, words: 'G40' },
      { seg: arcOut },
    ]
    return {
      plunge: arcIn.from, moves,
      note: `arc approach: arc radius ${num3(R)} mm over ${num3(a.angle)} degrees cut with compensation off, then a straight ${num3(L)} mm move with ${side} D${dNo} onto the wall; out by a straight ${num3(L)} mm G40 move and an arc (${i.dialect === 'FANUC' ? 'Fanuc: offset register D' : 'Siemens: cutting edge D'} must hold the cutter radius ${num3(r)} mm)`,
    }
  }
  return { why: `no room for a tangent arc of radius ${num3(base)} mm over ${num3(a.angle)} degrees (also tried half and a quarter) that keeps the cutter off the walls` }
}
const num3 = (v: number) => String(Math.round(v * 1000) / 1000)
