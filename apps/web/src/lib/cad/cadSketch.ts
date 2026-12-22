// Constrained sketches: points, lines, arcs and circles held by dimensions and geometric rules (horizontal, parallel,
// tangent, a length of 40 ...). The solver moves the free points until every rule holds; what is left free is reported as
// "degrees of freedom". Pure maths, no kernel: the result is turned into the outline (and holes) the modeller already
// extrudes. Units are millimetres and degrees, like the rest of the modeller.
//
// How it solves: every free coordinate (and circle radius) is a variable; each constraint is one or two residuals that are
// zero when it holds. Damped Gauss-Newton (Levenberg-Marquardt) walks from the typed positions to the nearest solution with a
// numeric Jacobian. The rank of the Jacobian at the answer gives the degrees of freedom: 0 = fully constrained.
import type { Loop, PathSeg, Pt } from './cadDoc'

export interface SkPoint { id: string; x: number; y: number; fixed?: boolean }
export type SkEntity =
  | { id: string; t: 'LINE'; a: string; b: string }
  /** From point a to point b about the centre point c, counter-clockwise unless `ccw` is false */
  | { id: string; t: 'ARC'; a: string; b: string; c: string; ccw?: boolean }
  | { id: string; t: 'CIRCLE'; c: string; r: number }

export type SkConstraint = { id: string } & (
  | { t: 'COINCIDENT'; p: string; q: string }
  | { t: 'HORIZONTAL' | 'VERTICAL'; e: string }
  | { t: 'DISTANCE'; p: string; q: string; value: number }
  | { t: 'X' | 'Y'; p: string; value: number }
  | { t: 'PARALLEL' | 'PERPENDICULAR' | 'EQUAL'; e: string; f: string }
  | { t: 'ANGLE'; e: string; f: string; value: number }
  | { t: 'RADIUS'; e: string; value: number }
  /** `e` a line, `f` a circle or arc */
  | { t: 'TANGENT'; e: string; f: string }
  | { t: 'POINT_ON_LINE'; p: string; e: string }
  | { t: 'POINT_ON_CIRCLE'; p: string; e: string }
  | { t: 'MIDPOINT'; p: string; e: string }
  | { t: 'SYMMETRIC'; p: string; q: string; e: string }
)

/** A constraint without its name (Omit does not spread over a union, this does) */
export type SkConstraintBody = SkConstraint extends infer T ? (T extends unknown ? Omit<T, 'id'> : never) : never

export interface SketchDef { points: SkPoint[]; entities: SkEntity[]; constraints: SkConstraint[] }

export const CONSTRAINT_LABEL: Record<SkConstraint['t'], string> = {
  COINCIDENT: 'Points together', HORIZONTAL: 'Line horizontal', VERTICAL: 'Line vertical', DISTANCE: 'Distance between points',
  X: 'Point X from origin', Y: 'Point Y from origin', PARALLEL: 'Lines parallel', PERPENDICULAR: 'Lines at right angles', EQUAL: 'Equal length / radius',
  ANGLE: 'Angle between lines', RADIUS: 'Radius', TANGENT: 'Line touches circle / arc', POINT_ON_LINE: 'Point on line',
  POINT_ON_CIRCLE: 'Point on circle / arc', MIDPOINT: 'Point at line middle', SYMMETRIC: 'Points mirrored about a line',
}

/** Constraints that carry a number the person types (and can drive with an expression) */
export const HAS_VALUE = new Set<SkConstraint['t']>(['DISTANCE', 'X', 'Y', 'ANGLE', 'RADIUS'])

export const MAX_POINTS = 200
export const MAX_ENTITIES = 300
export const MAX_CONSTRAINTS = 400

export type SketchStatus = 'FULL' | 'UNDER' | 'CONFLICT' | 'INVALID'
export interface SketchSolution {
  /** The sketch with the free points and radii moved to the solution (the input when it could not be solved) */
  def: SketchDef
  status: SketchStatus
  /** Directions still free: 0 = fully constrained */
  dof: number
  residual: number
  /** Plain-words reasons the sketch cannot be used (empty when it can) */
  problems: string[]
  /** Constraints that the solution does not meet */
  bad: string[]
}

const round9 = (n: number) => Math.round(n * 1e9) / 1e9
const TOL = 1e-7

// ── Constraint equations ──────────────────────────────────────────────────────────────────────────────────

type Num2 = [number, number]
interface Ctx {
  pt: (id: string) => Num2
  r: (id: string) => number
  ent: (id: string) => SkEntity
}

const sub2 = (a: Num2, b: Num2): Num2 => [a[0] - b[0], a[1] - b[1]]
const cross2 = (a: Num2, b: Num2) => a[0] * b[1] - a[1] * b[0]
const dot2 = (a: Num2, b: Num2) => a[0] * b[0] + a[1] * b[1]
const len2 = (a: Num2) => Math.max(Math.hypot(a[0], a[1]), 1e-9)

function lineDir(c: Ctx, e: SkEntity): { a: Num2; b: Num2; d: Num2 } {
  if (e.t !== 'LINE') throw new Error(`"${e.id}" is not a line`)
  const a = c.pt(e.a), b = c.pt(e.b)
  return { a, b, d: sub2(b, a) }
}

/** A circle's or an arc's centre and radius */
function round(c: Ctx, e: SkEntity): { c: Num2; r: number } {
  if (e.t === 'CIRCLE') return { c: c.pt(e.c), r: c.r(e.id) }
  if (e.t === 'ARC') { const cc = c.pt(e.c); return { c: cc, r: len2(sub2(c.pt(e.a), cc)) } }
  throw new Error(`"${e.id}" is not a circle or an arc`)
}

/** The residuals of one constraint: all zero when it holds */
function residuals(k: SkConstraint, c: Ctx): number[] {
  switch (k.t) {
    case 'COINCIDENT': { const d = sub2(c.pt(k.p), c.pt(k.q)); return [d[0], d[1]] }
    case 'HORIZONTAL': { const l = lineDir(c, c.ent(k.e)); return [l.d[1]] }
    case 'VERTICAL': { const l = lineDir(c, c.ent(k.e)); return [l.d[0]] }
    case 'DISTANCE': return [Math.hypot(...sub2(c.pt(k.p), c.pt(k.q))) - k.value]
    case 'X': return [c.pt(k.p)[0] - k.value]
    case 'Y': return [c.pt(k.p)[1] - k.value]
    case 'PARALLEL': { const a = lineDir(c, c.ent(k.e)).d, b = lineDir(c, c.ent(k.f)).d; return [cross2(a, b) / (len2(a) * len2(b))] }
    case 'PERPENDICULAR': { const a = lineDir(c, c.ent(k.e)).d, b = lineDir(c, c.ent(k.f)).d; return [dot2(a, b) / (len2(a) * len2(b))] }
    case 'EQUAL': {
      const e = c.ent(k.e), f = c.ent(k.f)
      if (e.t === 'LINE' && f.t === 'LINE') return [len2(lineDir(c, e).d) - len2(lineDir(c, f).d)]
      if (e.t !== 'LINE' && f.t !== 'LINE') return [round(c, e).r - round(c, f).r]
      throw new Error('Equal needs two lines, or two circles / arcs')
    }
    case 'ANGLE': {
      const a = lineDir(c, c.ent(k.e)).d, b = lineDir(c, c.ent(k.f)).d
      const th = k.value * Math.PI / 180
      // sin(angle between - wanted): zero at the wanted angle (and its opposite direction)
      return [(cross2(a, b) * Math.cos(th) - dot2(a, b) * Math.sin(th)) / (len2(a) * len2(b))]
    }
    case 'RADIUS': return [round(c, c.ent(k.e)).r - k.value]
    case 'TANGENT': {
      const l = lineDir(c, c.ent(k.e)), o = round(c, c.ent(k.f))
      const dist = cross2(l.d, sub2(o.c, l.a)) / len2(l.d)
      return [dist * dist - o.r * o.r]
    }
    case 'POINT_ON_LINE': { const l = lineDir(c, c.ent(k.e)); return [cross2(l.d, sub2(c.pt(k.p), l.a)) / len2(l.d)] }
    case 'POINT_ON_CIRCLE': { const o = round(c, c.ent(k.e)); return [Math.hypot(...sub2(c.pt(k.p), o.c)) - o.r] }
    case 'MIDPOINT': { const l = lineDir(c, c.ent(k.e)), p = c.pt(k.p); return [p[0] - (l.a[0] + l.b[0]) / 2, p[1] - (l.a[1] + l.b[1]) / 2] }
    case 'SYMMETRIC': {
      const l = lineDir(c, c.ent(k.e)), p = c.pt(k.p), q = c.pt(k.q)
      const m: Num2 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
      return [cross2(l.d, sub2(m, l.a)) / len2(l.d), dot2(sub2(q, p), l.d) / len2(l.d)]
    }
  }
}

/** Every id a constraint points at, to tell about a missing one before solving */
function refs(k: SkConstraint): { points: string[]; ents: string[] } {
  const r = k as unknown as Record<string, string | undefined>
  const points = ['p', 'q'].map(f => r[f]).filter((v): v is string => typeof v === 'string')
  const ents = ['e', 'f'].map(f => r[f]).filter((v): v is string => typeof v === 'string')
  return { points, ents }
}

/** What is wrong with the sketch's wiring, before any solving */
export function sketchProblems(def: SketchDef): string[] {
  const out: string[] = []
  const pts = new Set(def.points.map(p => p.id))
  const ents = new Map(def.entities.map(e => [e.id, e]))
  if (def.points.length > MAX_POINTS || def.entities.length > MAX_ENTITIES || def.constraints.length > MAX_CONSTRAINTS) out.push('The sketch is too large')
  if (pts.size !== def.points.length) out.push('Two points have the same name')
  if (ents.size !== def.entities.length) out.push('Two shapes have the same name')
  if (new Set(def.constraints.map(k => k.id)).size !== def.constraints.length) out.push('Two constraints have the same name')
  for (const p of def.points) if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) out.push(`Point ${p.id} has a bad position`)
  for (const e of def.entities) {
    const used = e.t === 'LINE' ? [e.a, e.b] : e.t === 'ARC' ? [e.a, e.b, e.c] : [e.c]
    for (const p of used) if (!pts.has(p)) out.push(`${e.id} uses the point ${p}, which is not there`)
    if (e.t === 'CIRCLE' && !(e.r > 0)) out.push(`${e.id} needs a radius above 0`)
    if (e.t === 'ARC' && (e.a === e.b)) out.push(`${e.id} needs different start and end points (use a circle for a full round)`)
  }
  for (const k of def.constraints) {
    const r = refs(k)
    for (const p of r.points) if (!pts.has(p)) out.push(`${k.id} uses the point ${p}, which is not there`)
    for (const e of r.ents) if (!ents.has(e)) out.push(`${k.id} uses the shape ${e}, which is not there`)
    if (HAS_VALUE.has(k.t) && !Number.isFinite((k as { value: number }).value)) out.push(`${k.id} needs a number`)
    if (k.t === 'DISTANCE' && !(k.value >= 0)) out.push(`${k.id}: a distance cannot be negative`)
    if (k.t === 'RADIUS' && !(k.value > 0)) out.push(`${k.id}: a radius must be above 0`)
    // the kinds each constraint can use
    const kind = (id: string) => ents.get(id)?.t
    const need = (id: string, ok: string[], what: string) => { const t = kind(id); if (t && !ok.includes(t)) out.push(`${k.id}: ${id} must be ${what}`) }
    if (k.t === 'HORIZONTAL' || k.t === 'VERTICAL') need(k.e, ['LINE'], 'a line')
    if (k.t === 'PARALLEL' || k.t === 'PERPENDICULAR' || k.t === 'ANGLE') { need(k.e, ['LINE'], 'a line'); need(k.f, ['LINE'], 'a line') }
    if (k.t === 'TANGENT') { need(k.e, ['LINE'], 'a line'); need(k.f, ['ARC', 'CIRCLE'], 'a circle or an arc') }
    if (k.t === 'POINT_ON_LINE' || k.t === 'MIDPOINT' || k.t === 'SYMMETRIC') need(k.e, ['LINE'], 'a line')
    if (k.t === 'POINT_ON_CIRCLE' || k.t === 'RADIUS') need(k.e, ['ARC', 'CIRCLE'], 'a circle or an arc')
    if (k.t === 'EQUAL') { const a = kind(k.e), b = kind(k.f); if (a && b && (a === 'LINE') !== (b === 'LINE')) out.push(`${k.id}: equal needs two lines, or two circles / arcs`) }
  }
  return out
}

// ── The solver ────────────────────────────────────────────────────────────────────────────────────────────

/** Solve A x = b in place by Gaussian elimination with partial pivoting; false if singular */
function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length
  for (let i = 0; i < n; i++) {
    let p = i
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r
    if (Math.abs(A[p][i]) < 1e-14) return null
    if (p !== i) { [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]] }
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / A[i][i]
      if (f === 0) continue
      for (let c = i; c < n; c++) A[r][c] -= f * A[i][c]
      b[r] -= f * b[i]
    }
  }
  const x = new Array<number>(n).fill(0)
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i]
    for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c]
    x[i] = s / A[i][i]
  }
  return x
}

/** Rank of a matrix by elimination with full pivoting (relative tolerance) */
function rankOf(M: number[][], cols: number): number {
  const A = M.map(r => [...r])
  let scale = 0
  for (const r of A) for (const v of r) scale = Math.max(scale, Math.abs(v))
  if (scale === 0) return 0
  const tol = scale * 1e-6
  let rank = 0
  const usedCol = new Array<boolean>(cols).fill(false)
  for (let step = 0; step < Math.min(A.length, cols); step++) {
    let pr = -1, pc = -1, best = tol
    for (let r = step; r < A.length; r++) for (let c = 0; c < cols; c++) {
      if (!usedCol[c] && Math.abs(A[r][c]) > best) { best = Math.abs(A[r][c]); pr = r; pc = c }
    }
    if (pr < 0) break
    ;[A[step], A[pr]] = [A[pr], A[step]]
    usedCol[pc] = true
    rank++
    for (let r = step + 1; r < A.length; r++) {
      const f = A[r][pc] / A[step][pc]
      if (f === 0) continue
      for (let c = 0; c < cols; c++) A[r][c] -= f * A[step][c]
    }
  }
  return rank
}

export function solveSketch(input: SketchDef): SketchSolution {
  const wiring = sketchProblems(input)
  if (wiring.length) return { def: input, status: 'INVALID', dof: 0, residual: 0, problems: wiring, bad: [] }

  // Variables: x and y of every free point, then the radius of every circle
  const varOf = new Map<string, number>()
  const x: number[] = []
  for (const p of input.points) if (!p.fixed) { varOf.set(`${p.id}.x`, x.length); x.push(p.x); varOf.set(`${p.id}.y`, x.length); x.push(p.y) }
  for (const e of input.entities) if (e.t === 'CIRCLE') { varOf.set(`${e.id}.r`, x.length); x.push(e.r) }
  const fixedAt = new Map(input.points.filter(p => p.fixed).map(p => [p.id, [p.x, p.y] as Num2]))
  const ents = new Map(input.entities.map(e => [e.id, e]))

  const ctxFor = (v: number[]): Ctx => ({
    pt: (id) => fixedAt.get(id) ?? [v[varOf.get(`${id}.x`)!], v[varOf.get(`${id}.y`)!]],
    r: (id) => v[varOf.get(`${id}.r`)!],
    ent: (id) => ents.get(id)!,
  })
  // One entry per residual, remembering which constraint it belongs to
  const owner: string[] = []
  const evaluate = (v: number[], fill = false): number[] => {
    const c = ctxFor(v)
    const out: number[] = []
    for (const k of input.constraints) { for (const r of residuals(k, c)) { out.push(r); if (fill) owner.push(k.id) } }
    for (const e of input.entities) {
      if (e.t === 'ARC') {
        const cc = c.pt(e.c)
        out.push(len2(sub2(c.pt(e.a), cc)) - len2(sub2(c.pt(e.b), cc)))
        if (fill) owner.push(e.id)
      }
    }
    return out
  }

  let problems: string[] = []
  let r: number[]
  try { r = evaluate(x, true) } catch (e) {
    return { def: input, status: 'INVALID', dof: 0, residual: 0, problems: [e instanceof Error ? e.message : 'Cannot read the sketch'], bad: [] }
  }
  const maxAbs = (a: number[]) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
  const sumSq = (a: number[]) => a.reduce((s, v) => s + v * v, 0)

  const jacobian = (v: number[]): number[][] => {
    const base = evaluate(v)
    const J = base.map(() => new Array<number>(v.length).fill(0))
    for (let j = 0; j < v.length; j++) {
      const h = 1e-6 * (1 + Math.abs(v[j]))
      const vp = [...v]; vp[j] += h
      const vm = [...v]; vm[j] -= h
      const rp = evaluate(vp), rm = evaluate(vm)
      for (let i = 0; i < base.length; i++) J[i][j] = (rp[i] - rm[i]) / (2 * h)
    }
    return J
  }

  // Already satisfied (for example solved before): leave every number exactly as it is
  if (maxAbs(r) >= 1e-9 && x.length > 0 && r.length > 0) {
    let lambda = 1e-3
    let f = sumSq(r)
    for (let iter = 0; iter < 300 && maxAbs(r) > 1e-10; iter++) {
      const J = jacobian(x)
      const n = x.length
      const A = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => J.reduce((s, row) => s + row[i] * row[j], 0)))
      const g = Array.from({ length: n }, (_, i) => J.reduce((s, row, k) => s + row[i] * r[k], 0))
      let accepted = false
      for (let tries = 0; tries < 12; tries++) {
        const M = A.map((row, i) => row.map((v, j) => (i === j ? v + lambda * (1 + v) : v)))
        const step = solveLinear(M, g.map(v => -v))
        if (step) {
          const next = x.map((v, i) => v + step[i])
          const rn = evaluate(next)
          const fn = sumSq(rn)
          if (Number.isFinite(fn) && fn < f) { x.splice(0, x.length, ...next); r = rn; f = fn; lambda = Math.max(lambda / 4, 1e-12); accepted = true; break }
        }
        lambda *= 5
      }
      if (!accepted) break
    }
  }

  const residual = maxAbs(r)
  const bad = residual > TOL ? [...new Set(owner.filter((_, i) => Math.abs(r[i]) > TOL))] : []
  let dof = 0
  if (x.length > 0) dof = x.length - (r.length ? rankOf(jacobian(x), x.length) : 0)
  const status: SketchStatus = residual > TOL ? 'CONFLICT' : dof === 0 ? 'FULL' : 'UNDER'
  if (status === 'CONFLICT') problems = [`These cannot all be true together: ${bad.join(', ')}`]

  // Write the solution back (rounded: no float noise in the saved tree); untouched when nothing had to move
  const def: SketchDef = status === 'CONFLICT' ? input : {
    points: input.points.map(p => p.fixed ? p : { ...p, x: pick(x, varOf.get(`${p.id}.x`)!, p.x), y: pick(x, varOf.get(`${p.id}.y`)!, p.y) }),
    entities: input.entities.map(e => e.t === 'CIRCLE' ? { ...e, r: pick(x, varOf.get(`${e.id}.r`)!, e.r) } : e),
    constraints: input.constraints,
  }
  return { def, status, dof, residual, problems, bad }
}

/** The solved number, or the original when the change is smaller than float noise */
const pick = (x: number[], i: number, original: number) => (Math.abs(x[i] - original) < 1e-9 ? original : round9(x[i]))

// ── From a solved sketch to the outline and holes the modeller extrudes ────────────────────────────────────

interface Piece { a: Pt; b: Pt; arc?: { c: Pt; r: number; ccw: boolean; via: Pt } }

const TWO_PI = Math.PI * 2
const near = (p: Pt, q: Pt, tol = 1e-4) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= tol

function arcPiece(a: Pt, b: Pt, c: Pt, ccw: boolean): Piece {
  const r = Math.hypot(a[0] - c[0], a[1] - c[1])
  const ta = Math.atan2(a[1] - c[1], a[0] - c[0]), tb = Math.atan2(b[1] - c[1], b[0] - c[0])
  let sweep = ccw ? tb - ta : ta - tb
  sweep = ((sweep % TWO_PI) + TWO_PI) % TWO_PI
  const mid = ta + (ccw ? 1 : -1) * sweep / 2
  return { a, b, arc: { c, r, ccw, via: [c[0] + r * Math.cos(mid), c[1] + r * Math.sin(mid)] } }
}

const polygonOf = (chain: Piece[]): Pt[] => {
  const out: Pt[] = []
  for (const s of chain) {
    out.push(s.a)
    if (s.arc) {
      const { c, r } = s.arc
      const ta = Math.atan2(s.a[1] - c[1], s.a[0] - c[0])
      let sweep = Math.atan2(s.b[1] - c[1], s.b[0] - c[0]) - ta
      sweep = s.arc.ccw ? ((sweep % TWO_PI) + TWO_PI) % TWO_PI : -(((-sweep % TWO_PI) + TWO_PI) % TWO_PI)
      for (let i = 1; i < 16; i++) out.push([c[0] + r * Math.cos(ta + sweep * i / 16), c[1] + r * Math.sin(ta + sweep * i / 16)])
    }
  }
  return out
}
const areaOf = (poly: Pt[]) => poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]; return s + (p[0] * q[1] - q[0] * p[1]) / 2 }, 0)
const inside = (p: Pt, poly: Pt[]) => {
  let hit = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j]
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit
  }
  return hit
}

/** The outline and the holes of a solved sketch, or why there is none */
export function sketchLoops(sol: SketchSolution): { outer: Loop; inner: Loop[] } | { error: string } {
  if (sol.status === 'INVALID' || sol.status === 'CONFLICT') return { error: sol.problems[0] ?? 'The sketch cannot be solved' }
  const at = new Map(sol.def.points.map(p => [p.id, [p.x, p.y] as Pt]))
  const pieces: Piece[] = []
  const loops: { loop: Loop; poly: Pt[]; area: number }[] = []
  for (const e of sol.def.entities) {
    if (e.t === 'LINE') pieces.push({ a: at.get(e.a)!, b: at.get(e.b)! })
    else if (e.t === 'ARC') pieces.push(arcPiece(at.get(e.a)!, at.get(e.b)!, at.get(e.c)!, e.ccw !== false))
    else {
      const c = at.get(e.c)!
      loops.push({ loop: { kind: 'CIRCLE', cx: c[0], cy: c[1], r: e.r }, poly: Array.from({ length: 32 }, (_, i) => [c[0] + e.r * Math.cos(TWO_PI * i / 32), c[1] + e.r * Math.sin(TWO_PI * i / 32)] as Pt), area: Math.PI * e.r * e.r })
    }
  }
  // Join the pieces end to end by position (points that were made coincident are the same place)
  const used = new Set<number>()
  for (let first = 0; first < pieces.length; first++) {
    if (used.has(first)) continue
    used.add(first)
    const chain: Piece[] = [pieces[first]]
    const start = pieces[first].a
    let end = pieces[first].b
    while (!near(end, start)) {
      let found = -1, flip = false
      for (let k = 0; k < pieces.length && found < 0; k++) {
        if (used.has(k)) continue
        if (near(pieces[k].a, end)) found = k
        else if (near(pieces[k].b, end)) { found = k; flip = true }
      }
      if (found < 0) return { error: `The outline is open near ${Math.round(end[0] * 100) / 100}, ${Math.round(end[1] * 100) / 100}: join its ends with a "Points together" constraint` }
      used.add(found)
      const p = pieces[found]
      const next: Piece = flip ? { a: p.b, b: p.a, ...(p.arc && { arc: { ...p.arc, ccw: !p.arc.ccw } }) } : p
      chain.push(next)
      end = next.b
    }
    const poly = polygonOf(chain)
    const area = Math.abs(areaOf(poly))
    if (!(area > 1e-6)) return { error: 'An outline in the sketch has no area' }
    // A closing line is left to the path itself; a closing arc stays
    const last = chain[chain.length - 1]
    const body = !last.arc && chain.length > 1 ? chain.slice(0, -1) : chain
    const segs: PathSeg[] = body.map(s => s.arc ? { t: 'A', via: s.arc.via, to: s.b } : { t: 'L', to: s.b })
    loops.push({ loop: { kind: 'PATH', start, segs }, poly, area })
  }
  if (loops.length === 0) return { error: 'Draw a closed outline: lines, arcs or a circle' }
  loops.sort((a, b) => b.area - a.area)
  const [outer, ...rest] = loops
  for (const h of rest) if (!inside(h.poly[0], outer.poly)) return { error: 'The sketch has two separate outlines: one sketch is one outline with holes inside it' }
  return { outer: outer.loop, inner: rest.map(h => h.loop) }
}
