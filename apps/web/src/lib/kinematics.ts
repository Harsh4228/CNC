// Kinematics of a 5-axis machine as the SHOP TYPED it: forward (angles -> where things are) and inverse (tool direction ->
// rotary angles), with angle wrap, rotary limits and the singular pole handled. Pure maths. NOT PROVEN ON A MACHINE: every
// axis direction, pivot and limit comes from the user, and the maths is only as true as those numbers.
//
// Conventions (written once, used everywhere):
//  - Part frame: the part's own X Y Z, origin at the program's work zero. Machine frame: X Y Z of the machine.
//  - A rotation about X, B about Y, C about Z; positive = right-hand rule on the THEORETICAL angle.
//    Command angle = sign x theoretical + offset  (the shop types sign and offset to match the machine).
//  - Tool direction `d` = unit vector from the tool tip toward the spindle, in the PART frame (a normal Z-down tool: d = 0,0,1).
//  - TABLE_TABLE: the part sits on C, C sits on the tilt table: machine point = Tp + Rt (Cc + Rc (W0 + p - Cc) - Tp).
//  - HEAD_TABLE: the head tilts, the table turns C: machine tip = Cc + Rc (W0 + p - Cc), tool direction in the machine = Rt z.
//  - HEAD_HEAD: both rotaries in the head: tip = W0 + p, tool direction in the machine = Rc Rt z.
//  Linear axes (X Y Z of the program in machine terms): the tool tip for TABLE_TABLE, the head's tilt pivot for head machines
//  (pivot = tip + pivotToTip x tool direction).
export type V = [number, number, number]
export type M3 = [V, V, V]

export type KinType = 'TABLE_TABLE' | 'HEAD_TABLE' | 'HEAD_HEAD'
export interface Pt3 { x: number; y: number; z: number }
export interface Range { 0: number; 1: number; length: 2 }
export interface CamKinematics {
  type: KinType
  tiltAxis: 'A' | 'B'
  tiltSign: 1 | -1; tiltOffset: number; tiltMin: number; tiltMax: number
  turnSign: 1 | -1; turnOffset: number; turnMin: number; turnMax: number
  tiltPivot: Pt3
  turnPivot: { x: number; y: number }
  workZero: Pt3
  pivotToTip: number
  limits: { x: [number, number]; y: [number, number]; z: [number, number] }
  table: { sizeX: number; sizeY: number; thickness: number; topZ: number } | null
  head: { sizeX: number; sizeY: number; height: number } | null
  tcp: { name: string; on: string; off: string; manualRef: string } | null
  /** Set by the server when a person confirmed the numbers */
  confirmedAt?: string
  confirmedBy?: string
}

const RAD = Math.PI / 180
export const deg = (r: number) => r / RAD
export const rad = (d: number) => d * RAD
export const rotX = (a: number): M3 => { const c = Math.cos(a), s = Math.sin(a); return [[1, 0, 0], [0, c, -s], [0, s, c]] }
export const rotY = (a: number): M3 => { const c = Math.cos(a), s = Math.sin(a); return [[c, 0, s], [0, 1, 0], [-s, 0, c]] }
export const rotZ = (a: number): M3 => { const c = Math.cos(a), s = Math.sin(a); return [[c, -s, 0], [s, c, 0], [0, 0, 1]] }
export const I3: M3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
export const mul = (a: M3, b: M3): M3 => a.map(r => [0, 1, 2].map(j => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j])) as M3
export const app = (m: M3, v: V): V => [m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2], m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2], m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]]
export const tr = (m: M3): M3 => [[m[0][0], m[1][0], m[2][0]], [m[0][1], m[1][1], m[2][1]], [m[0][2], m[1][2], m[2][2]]]
export const vadd = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const vsub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const vmul = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k]
export const vdot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const vcross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const vlen = (a: V) => Math.hypot(a[0], a[1], a[2])
export const vunit = (a: V): V => { const l = vlen(a); return l < 1e-12 ? [0, 0, 1] : [a[0] / l, a[1] / l, a[2] / l] }
const pv = (p: Pt3): V => [p.x, p.y, p.z]
const tiltMat = (k: CamKinematics, theta: number) => (k.tiltAxis === 'A' ? rotX(theta) : rotY(theta))
const ZUP: V = [0, 0, 1]

/** Theoretical angle (radians) from the command angle (degrees), and back */
export const toTheory = (sign: 1 | -1, offset: number, cmd: number) => rad(sign * (cmd - offset))
export const toCommand = (sign: 1 | -1, offset: number, theory: number) => sign * deg(theory) + offset

/** Where everything is for one tool position and one pair of command angles */
export interface Pose {
  /** Tool tip in the part frame */
  tipPart: V
  /** part -> machine: machine point = R * partPoint + t */
  R: M3; t: V
  /** head frame -> machine frame (columns are the head's own axes) */
  headR: M3
  /** Tool tip in the machine frame */
  tipM: V
  /** The linear axes' reading: machine position of the tip (table machines) or of the head's tilt pivot (head machines) */
  axes: V
  /** Tool direction (tip to spindle) in the part frame */
  dirPart: V
}

export function poseAt(k: CamKinematics, tipPart: V, tiltCmd: number, turnCmd: number): Pose {
  const rt = tiltMat(k, toTheory(k.tiltSign, k.tiltOffset, tiltCmd))
  const rc = rotZ(toTheory(k.turnSign, k.turnOffset, turnCmd))
  const W0 = pv(k.workZero), Cc: V = [k.turnPivot.x, k.turnPivot.y, 0], Tp = pv(k.tiltPivot)
  let R: M3, t: V, headR: M3
  if (k.type === 'TABLE_TABLE') {
    R = mul(rt, rc)
    // m = Tp + Rt (Cc + Rc (W0 + p - Cc) - Tp) = R p + t
    t = vadd(Tp, app(rt, vsub(vadd(Cc, app(rc, vsub(W0, Cc))), Tp)))
    headR = I3
  } else if (k.type === 'HEAD_TABLE') {
    R = rc
    t = vadd(Cc, app(rc, vsub(W0, Cc)))
    headR = rt
  } else {
    R = I3
    t = W0
    headR = mul(rc, rt)
  }
  const tipM = vadd(app(R, tipPart), t)
  const dirM = app(headR, ZUP)
  const axes = k.type === 'TABLE_TABLE' ? tipM : vadd(tipM, vmul(dirM, k.pivotToTip))
  return { tipPart, R, t, headR, tipM, axes, dirPart: app(tr(R), dirM) }
}

/** The head's own axes written in the part frame (what the collision check uses) */
export const headInPart = (p: Pose): M3 => mul(tr(p.R), p.headR)

export interface Solution { tilt: number; turn: number; inLimits: boolean; singular: boolean; why?: string }
const wrapNear = (v: number, near: number) => v + 360 * Math.round((near - v) / 360)
const within = (v: number, lo: number, hi: number) => v >= lo - 1e-6 && v <= hi + 1e-6

/** Theoretical (tilt, turn) pairs, in radians, that make the tool point the way `d` says (part frame). Two solutions, or one at the pole. */
export function rawSolutions(k: CamKinematics, d: V): { tilt: number; turn: number; pole: boolean }[] {
  const [tx, ty, tz] = vunit(d)
  const h = Math.hypot(tx, ty)
  const pole = h < 1e-9
  const A = k.tiltAxis === 'A'
  const out: { tilt: number; turn: number; pole: boolean }[] = []
  for (const s of [1, -1]) {            // s: sign of the sine of the tilt
    const tilt = Math.atan2(s * h, tz)
    let turn: number
    if (pole) turn = 0
    else if (k.type === 'TABLE_TABLE') {
      // Rt Rc d = z. A: c = atan2(tx, ty) (+pi for s = -1); B: c = atan2(ty, -tx) (+pi for s = -1)
      const c0 = A ? Math.atan2(tx, ty) : Math.atan2(ty, -tx)
      turn = s === 1 ? c0 : c0 + Math.PI
    } else if (k.type === 'HEAD_TABLE') {
      // Rc d = Rt z.  A: Rt z = (0, -sin a, cos a); B: Rt z = (sin b, 0, cos b)
      const target = A ? Math.atan2(-s * h, 0) : Math.atan2(0, s * h)
      turn = target - Math.atan2(ty, tx)
    } else {
      // d = Rc Rt z.  A: (s sin c, -s cos c, cos a); B: (s cos c, s sin c, cos b)
      const c0 = A ? Math.atan2(tx, -ty) : Math.atan2(ty, tx)
      turn = s === 1 ? c0 : c0 + Math.PI
    }
    out.push({ tilt, turn, pole })
  }
  return out
}

/**
 * Command angles (degrees) for a tool direction. `prev` keeps the turn axis continuous (the nearest equal angle, +-360 steps) and picks
 * the solution closest to the previous one when both are inside the limits. A direction within `poleDeg` of straight up / down is reported singular.
 */
export function solveAngles(k: CamKinematics, d: V, prev?: { tilt: number; turn: number }, poleDeg = 3): Solution {
  const u = vunit(d)
  const raw = rawSolutions(k, u)
  const h = Math.hypot(u[0], u[1])
  const nearPole = deg(Math.asin(Math.min(1, h))) < poleDeg
  const cands = raw.map((r) => {
    let tilt = toCommand(k.tiltSign, k.tiltOffset, r.tilt)
    let turn = r.pole && prev ? prev.turn : toCommand(k.turnSign, k.turnOffset, r.turn)
    tilt = wrapNear(tilt, prev ? prev.tilt : (k.tiltMin + k.tiltMax) / 2)
    turn = wrapNear(turn, prev ? prev.turn : (k.turnMin + k.turnMax) / 2)
    // a wrap step of 360 may bring a value into the limits that the nearest one missed
    for (const step of [-360, 360]) { if (!within(tilt, k.tiltMin, k.tiltMax) && within(tilt + step, k.tiltMin, k.tiltMax)) tilt += step }
    for (const step of [-360, 360]) { if (!within(turn, k.turnMin, k.turnMax) && within(turn + step, k.turnMin, k.turnMax)) turn += step }
    const ok = within(tilt, k.tiltMin, k.tiltMax) && within(turn, k.turnMin, k.turnMax)
    const move = prev ? Math.abs(tilt - prev.tilt) + Math.abs(turn - prev.turn) : 0
    return { tilt, turn, ok, move }
  })
  cands.sort((a, b) => Number(b.ok) - Number(a.ok) || a.move - b.move)
  const best = cands[0]
  const why = best.ok ? undefined : `The tool direction needs ${k.tiltAxis} ${best.tilt.toFixed(1)} and C ${best.turn.toFixed(1)}, outside the typed limits (${k.tiltAxis} ${k.tiltMin} to ${k.tiltMax}, C ${k.turnMin} to ${k.turnMax}).`
  return { tilt: best.tilt, turn: best.turn, inLimits: best.ok, singular: nearPole, why }
}

/** Tool direction (part frame) for given command angles: the inverse's check */
export const toolDirection = (k: CamKinematics, tiltCmd: number, turnCmd: number): V => poseAt(k, [0, 0, 0], tiltCmd, turnCmd).dirPart

/** The linear-axis point that puts the tool tip at `tipPart` with these angles, and whether it is inside the typed travel */
export function axesFor(k: CamKinematics, tipPart: V, tiltCmd: number, turnCmd: number): { axes: V; inside: boolean; over: { axis: 'X' | 'Y' | 'Z'; by: number }[] } {
  const { axes } = poseAt(k, tipPart, tiltCmd, turnCmd)
  const over: { axis: 'X' | 'Y' | 'Z'; by: number }[] = []
  ;(['x', 'y', 'z'] as const).forEach((a, i) => {
    const [lo, hi] = k.limits[a]
    if (axes[i] < lo - 1e-6) over.push({ axis: a.toUpperCase() as 'X', by: lo - axes[i] })
    else if (axes[i] > hi + 1e-6) over.push({ axis: a.toUpperCase() as 'X', by: axes[i] - hi })
  })
  return { axes, inside: over.length === 0, over }
}

export interface PathPoint { tip: V; dir: V; rapid?: boolean }
export interface SolvedPoint extends PathPoint { tilt: number; turn: number; axes: V; flags: ('limit' | 'singular' | 'jump' | 'travel')[] }
export interface PathSolution {
  points: SolvedPoint[]
  counts: { limit: number; singular: number; jump: number; travel: number }
  /** Largest change of one rotary axis between two cutting moves, degrees */
  maxStep: number
}

/** Solve a whole path in order: continuous turn angle, nearest solution each time, limits / pole / big angle jumps / travel marked */
export function solvePath(k: CamKinematics, path: PathPoint[], opts: { jumpDeg?: number; poleDeg?: number } = {}): PathSolution {
  const jumpDeg = opts.jumpDeg ?? 20
  const points: SolvedPoint[] = []
  const counts = { limit: 0, singular: 0, jump: 0, travel: 0 }
  let prev: { tilt: number; turn: number } | undefined
  let maxStep = 0
  for (const p of path) {
    const s = solveAngles(k, p.dir, prev, opts.poleDeg)
    const flags: SolvedPoint['flags'] = []
    if (!s.inLimits) { flags.push('limit'); counts.limit++ }
    if (s.singular) { flags.push('singular'); counts.singular++ }
    if (prev && !p.rapid) {
      const step = Math.max(Math.abs(s.tilt - prev.tilt), Math.abs(s.turn - prev.turn))
      maxStep = Math.max(maxStep, step)
      if (step > jumpDeg) { flags.push('jump'); counts.jump++ }
    }
    const ax = axesFor(k, p.tip, s.tilt, s.turn)
    if (!ax.inside) { flags.push('travel'); counts.travel++ }
    points.push({ ...p, tilt: s.tilt, turn: s.turn, axes: ax.axes, flags })
    prev = { tilt: s.tilt, turn: s.turn }
  }
  return { points, counts, maxStep }
}

/** A stand-in to start typing from. NOT a real machine: the form says so and the release gate ignores it until a person confirms. */
export const KINEMATICS_TEMPLATE: CamKinematics = {
  type: 'TABLE_TABLE', tiltAxis: 'A', tiltSign: 1, tiltOffset: 0, tiltMin: -120, tiltMax: 30,
  turnSign: 1, turnOffset: 0, turnMin: -99999, turnMax: 99999,
  tiltPivot: { x: 0, y: 0, z: 0 }, turnPivot: { x: 0, y: 0 }, workZero: { x: 0, y: 0, z: 0 }, pivotToTip: 0,
  limits: { x: [-500, 0], y: [-400, 0], z: [-400, 0] }, table: null, head: null, tcp: null,
}
