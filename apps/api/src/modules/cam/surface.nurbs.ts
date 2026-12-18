// Free-form (B-spline / NURBS) surfaces: evaluating them and cutting them into triangles. Used by the STEP reader
// (step.ts, which reads the entities of ISO 10303-42: B_SPLINE_SURFACE_WITH_KNOTS, the Bezier / uniform / quasi-uniform
// forms and the rational complex instance) and by the mesher (mesh.ts).
//
// The maths is the standard one (Piegl & Tiller, "The NURBS Book"): a surface is S(u, v) = sum Ni,p(u) Nj,q(v) wij Pij /
// sum Ni,p(u) Nj,q(v) wij, the basis functions Ni,p by the Cox-de Boor recursion (algorithm A2.2, evaluated by the
// triangular form so no division by zero can happen on a valid knot vector). A curve is the same in one direction.
//
// Cutting into triangles:
//  1. The outline of the face (its loops, as 3D points from the STEP edges) is projected onto the surface to find its
//     (u, v) points (nearest point by a grid search, then Gauss-Newton). Every projected point must lie on the surface
//     (within a tolerance): if the outline does not, the face is REFUSED with a plain reason, never guessed.
//  2. The outline is triangulated in (u, v) (with holes) by the same ear clipper the analytic faces use.
//  3. Grid lines in u and v are put where the surface bends: a cell is split until the middle of its edges and its
//     centre are within the chordal tolerance of the flat triangles that would cover it. The triangles are cut along
//     those lines and every corner is put back on the exact surface.
// Not read: surfaces that wrap round (closed in u or v, like a whole tube or ball made of one patch), and patches with a
// collapsed edge (a pole). Their outlines run across the seam, which cannot be trimmed safely here: they are refused.
import { triangulate } from './mesh'
import { type V, add, cross, dot, len, mul, sub } from './step'

export interface NurbsCurve { deg: number; poles: V[]; w?: number[]; knots: number[] }
export interface NurbsSurface {
  degU: number; degV: number
  /** Number of poles in u and in v; pole (i, j) is poles[i * nv + j] */
  nu: number; nv: number
  poles: V[]
  w?: number[]
  /** Full knot vectors (every multiplicity written out): nu + degU + 1 and nv + degV + 1 numbers */
  ku: number[]; kv: number[]
}

/** The chordal tolerance of the triangles on a free-form face, mm */
export const CHORD_TOL = 0.02
/** Most grid lines in one direction */
const MAX_LINES = 160

/* ── Knot vectors ──────────────────────────────────────────────────────────────────────────────────────── */

/** Knots written out from the distinct values and their multiplicities */
export function expandKnots(knots: number[], mults: number[]): number[] {
  return knots.flatMap((k, i) => Array<number>(Math.max(0, Math.min(mults[i] ?? 0, 100))).fill(k))
}

/** The knot vector of a Bezier / quasi-uniform (clamped) or uniform (open) B-spline of n poles */
export function standardKnots(n: number, deg: number, clamped: boolean): number[] {
  if (!clamped) return Array.from({ length: n + deg + 1 }, (_, i) => i)
  const inner = n - deg - 1
  return [...Array<number>(deg + 1).fill(0), ...Array.from({ length: Math.max(0, inner) }, (_, i) => i + 1), ...Array<number>(deg + 1).fill(Math.max(1, inner + 1))]
}

const knotsOk = (k: number[], n: number, deg: number) =>
  deg >= 1 && n > deg && k.length === n + deg + 1 && k.every((v, i) => Number.isFinite(v) && (i === 0 || v >= k[i - 1] - 1e-12)) && k[n] - k[deg] > 1e-12

/* ── Evaluation ────────────────────────────────────────────────────────────────────────────────────────── */

/** The knot span that holds u (index of the last pole that matters), n = number of poles - 1 */
function findSpan(n: number, p: number, u: number, k: number[]): number {
  if (u >= k[n + 1]) return n
  if (u <= k[p]) return p
  let lo = p, hi = n + 1, mid = (lo + hi) >> 1
  while (u < k[mid] || u >= k[mid + 1]) {
    if (u < k[mid]) hi = mid
    else lo = mid
    mid = (lo + hi) >> 1
  }
  return mid
}

/** The p + 1 non-zero basis functions at u (Cox-de Boor, algorithm A2.2) */
export function basisFunctions(span: number, u: number, p: number, k: number[]): number[] {
  const N = new Array<number>(p + 1).fill(0)
  const left = new Array<number>(p + 1).fill(0), right = new Array<number>(p + 1).fill(0)
  N[0] = 1
  for (let j = 1; j <= p; j++) {
    left[j] = u - k[span + 1 - j]
    right[j] = k[span + j] - u
    let saved = 0
    for (let r = 0; r < j; r++) {
      const d = right[r + 1] + left[j - r]
      const temp = d ? N[r] / d : 0
      N[r] = saved + right[r + 1] * temp
      saved = left[j - r] * temp
    }
    N[j] = saved
  }
  return N
}

export function evalCurve(c: NurbsCurve, t: number): V {
  const n = c.poles.length - 1
  const span = findSpan(n, c.deg, t, c.knots)
  const N = basisFunctions(span, t, c.deg, c.knots)
  let x = 0, y = 0, z = 0, W = 0
  for (let l = 0; l <= c.deg; l++) {
    const idx = span - c.deg + l
    const wt = (c.w?.[idx] ?? 1) * N[l]
    const p = c.poles[idx]
    x += p[0] * wt; y += p[1] * wt; z += p[2] * wt; W += wt
  }
  return [x / W, y / W, z / W]
}

export const curveDomain = (c: NurbsCurve): [number, number] => [c.knots[c.deg], c.knots[c.poles.length]]

export function evalSurface(s: NurbsSurface, u: number, v: number): V {
  const us = findSpan(s.nu - 1, s.degU, u, s.ku), vs = findSpan(s.nv - 1, s.degV, v, s.kv)
  const Nu = basisFunctions(us, u, s.degU, s.ku), Nv = basisFunctions(vs, v, s.degV, s.kv)
  let x = 0, y = 0, z = 0, W = 0
  for (let l = 0; l <= s.degU; l++) {
    const i = us - s.degU + l
    for (let m = 0; m <= s.degV; m++) {
      const idx = i * s.nv + (vs - s.degV + m)
      const wt = (s.w?.[idx] ?? 1) * Nu[l] * Nv[m]
      const p = s.poles[idx]
      x += p[0] * wt; y += p[1] * wt; z += p[2] * wt; W += wt
    }
  }
  return [x / W, y / W, z / W]
}

export const surfaceDomain = (s: NurbsSurface) => ({ u0: s.ku[s.degU], u1: s.ku[s.nu], v0: s.kv[s.degV], v1: s.kv[s.nv] })

/** Surface normal (not unit) by central differences, kept inside the domain */
export function surfaceNormal(s: NurbsSurface, u: number, v: number): V {
  const { u0, u1, v0, v1 } = surfaceDomain(s)
  const hu = (u1 - u0) * 1e-5, hv = (v1 - v0) * 1e-5
  const ua = Math.max(u0, u - hu), ub = Math.min(u1, u + hu), va = Math.max(v0, v - hv), vb = Math.min(v1, v + hv)
  const du = mul(sub(evalSurface(s, ub, v), evalSurface(s, ua, v)), 1 / (ub - ua))
  const dv = mul(sub(evalSurface(s, u, vb), evalSurface(s, u, va)), 1 / (vb - va))
  return cross(du, dv)
}

/** Checks of a surface read from a file: a message when it cannot be used, else null */
export function checkSurface(s: NurbsSurface): string | null {
  if (!knotsOk(s.ku, s.nu, s.degU) || !knotsOk(s.kv, s.nv, s.degV)) return 'its knot vectors are not valid'
  if (s.poles.length !== s.nu * s.nv) return 'its control point grid is not rectangular'
  if (s.poles.some(p => !p.every(Number.isFinite))) return 'it has a control point that is not a number'
  if (s.w && (s.w.length !== s.poles.length || s.w.some(x => !(x > 0)))) return 'its weights are not valid (they must all be above zero)'
  return null
}

/* ── Where a 3D point lies on the surface ──────────────────────────────────────────────────────────────── */

class Projector {
  private readonly nodes: V[] = []
  private readonly us: number[] = []
  private readonly vs: number[] = []
  readonly d: ReturnType<typeof surfaceDomain>
  constructor(private readonly s: NurbsSurface) {
    this.d = surfaceDomain(s)
    const spans = (k: number[], deg: number, n: number) => k.slice(deg, n + 1).filter((x, i, a) => i === 0 || x > a[i - 1]).length
    const nU = Math.min(80, Math.max(16, spans(s.ku, s.degU, s.nu) * 12)), nV = Math.min(80, Math.max(16, spans(s.kv, s.degV, s.nv) * 12))
    for (let i = 0; i <= nU; i++) this.us.push(this.d.u0 + (this.d.u1 - this.d.u0) * i / nU)
    for (let j = 0; j <= nV; j++) this.vs.push(this.d.v0 + (this.d.v1 - this.d.v0) * j / nV)
    for (const u of this.us) for (const v of this.vs) this.nodes.push(evalSurface(s, u, v))
  }

  private refine(p: V, u: number, v: number) {
    const { u0, u1, v0, v1 } = this.d
    const hu = (u1 - u0) * 1e-6, hv = (v1 - v0) * 1e-6
    const clampU = (x: number) => Math.max(u0, Math.min(u1, x)), clampV = (x: number) => Math.max(v0, Math.min(v1, x))
    let q = evalSurface(this.s, u, v), r = len(sub(q, p))
    for (let it = 0; it < 40 && r > 1e-12; it++) {
      const du = mul(sub(evalSurface(this.s, clampU(u + hu), v), evalSurface(this.s, clampU(u - hu), v)), 1 / (clampU(u + hu) - clampU(u - hu)))
      const dv = mul(sub(evalSurface(this.s, u, clampV(v + hv)), evalSurface(this.s, u, clampV(v - hv))), 1 / (clampV(v + hv) - clampV(v - hv)))
      const e = sub(q, p)
      const a = dot(du, du), b = dot(du, dv), c = dot(dv, dv), g1 = dot(du, e), g2 = dot(dv, e)
      const det = a * c - b * b
      // A flat direction (a pole or a ruled fold): move along the one that still has a slope
      let su: number, sv: number
      if (Math.abs(det) > 1e-18 * (a * c + 1e-30)) { su = -(c * g1 - b * g2) / det; sv = -(a * g2 - b * g1) / det }
      else { su = a > 1e-18 ? -g1 / a : 0; sv = c > 1e-18 ? -g2 / c : 0 }
      let k = 1, moved = false
      for (let tries = 0; tries < 8; tries++, k /= 2) {
        const nu2 = clampU(u + su * k), nv2 = clampV(v + sv * k)
        const q2 = evalSurface(this.s, nu2, nv2), r2 = len(sub(q2, p))
        if (r2 < r) { u = nu2; v = nv2; q = q2; r = r2; moved = true; break }
      }
      if (!moved) break
    }
    return { u, v, res: r }
  }

  /** The (u, v) of the point nearest to p, and how far p is from the surface there */
  nearest(p: V, hint?: [number, number]) {
    let best = Infinity, bi = 0
    for (let k = 0; k < this.nodes.length; k++) {
      const q = this.nodes[k]
      const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2
      if (d < best) { best = d; bi = k }
    }
    const nv = this.vs.length
    let out = this.refine(p, this.us[Math.floor(bi / nv)], this.vs[bi % nv])
    if (hint && out.res > 1e-6) {
      const alt = this.refine(p, hint[0], hint[1])
      if (alt.res < out.res) out = alt
    }
    return out
  }
}

/* ── Triangles ─────────────────────────────────────────────────────────────────────────────────────────── */

type UV = [number, number]

function clipPoly(polygon: UV[], axis: 0 | 1, at: number, above: boolean): UV[] {
  const inside = (p: UV) => above ? p[axis] >= at : p[axis] <= at
  return polygon.flatMap((p, i) => {
    const q = polygon[(i + 1) % polygon.length]
    const out: UV[] = inside(p) ? [p] : []
    if (inside(p) !== inside(q)) {
      const t = (at - p[axis]) / (q[axis] - p[axis])
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t])
    }
    return out
  })
}

/** Cut triangles along the lines `lines` (sorted) of one coordinate */
function sliceAt(tris: [UV, UV, UV][], axis: 0 | 1, lines: number[]): [UV, UV, UV][] {
  const out: [UV, UV, UV][] = []
  for (const tri of tris) {
    const lo = Math.min(tri[0][axis], tri[1][axis], tri[2][axis]), hi = Math.max(tri[0][axis], tri[1][axis], tri[2][axis])
    const inner = lines.filter(l => l > lo + 1e-9 && l < hi - 1e-9)
    if (!inner.length) { out.push(tri); continue }
    const cuts = [-Infinity, ...inner, Infinity]
    for (let k = 0; k + 1 < cuts.length; k++) {
      let strip: UV[] = [...tri]
      if (k > 0) strip = clipPoly(strip, axis, cuts[k], true)
      if (strip.length && k + 2 < cuts.length) strip = clipPoly(strip, axis, cuts[k + 1], false)
      for (let i = 1; i + 1 < strip.length; i++) out.push([strip[0], strip[i], strip[i + 1]])
    }
  }
  return out
}

/** Grid lines (in the unit square) where the surface bends: cells are split until the flat triangles are within `tol` */
function gridLines(s: NurbsSurface, tol: number) {
  const d = surfaceDomain(s)
  const at = (a: number, b: number) => evalSurface(s, d.u0 + (d.u1 - d.u0) * a, d.v0 + (d.v1 - d.v0) * b)
  const distinct = (k: number[], deg: number, n: number, lo: number, hi: number) =>
    [...new Set(k.slice(deg, n + 1).map(x => (x - lo) / (hi - lo)))].sort((a, b) => a - b)
  const seed = (knots: number[]) => knots.flatMap((k, i) => (i + 1 < knots.length ? [k, (k + knots[i + 1]) / 2] : [k]))
  let us = seed(distinct(s.ku, s.degU, s.nu, d.u0, d.u1)), vs = seed(distinct(s.kv, s.degV, s.nv, d.v0, d.v1))
  if (us.length < 3) us = [0, 0.5, 1]
  if (vs.length < 3) vs = [0, 0.5, 1]
  let dev = 0
  for (let round = 0; round < 12; round++) {
    const addU = new Set<number>(), addV = new Set<number>()
    dev = 0
    for (let i = 0; i + 1 < us.length; i++) {
      for (let j = 0; j + 1 < vs.length; j++) {
        const [a, b, c, e] = [us[i], us[i + 1], vs[j], vs[j + 1]]
        const p00 = at(a, c), p10 = at(b, c), p01 = at(a, e), p11 = at(b, e)
        const mid = (p: V, q: V): V => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2]
        const ctr = at((a + b) / 2, (c + e) / 2)
        const dd = Math.max(
          len(sub(ctr, mid(p00, p11))), len(sub(ctr, mid(p10, p01))),
          len(sub(at((a + b) / 2, c), mid(p00, p10))), len(sub(at((a + b) / 2, e), mid(p01, p11))),
          len(sub(at(a, (c + e) / 2), mid(p00, p01))), len(sub(at(b, (c + e) / 2), mid(p10, p11))),
        )
        dev = Math.max(dev, dd)
        // The test points are the worst places of a flat cell, but the triangles do better than the worst case
        if (dd > tol * 1.4) { addU.add((a + b) / 2); addV.add((c + e) / 2) }
      }
    }
    if (!addU.size && !addV.size) break
    if (us.length < MAX_LINES) us = [...us, ...addU].sort((p, q) => p - q)
    if (vs.length < MAX_LINES) vs = [...vs, ...addV].sort((p, q) => p - q)
    if (us.length >= MAX_LINES && vs.length >= MAX_LINES) break
  }
  return { us, vs, dev }
}

const area2 = (ring: UV[]) => ring.reduce((sum, [u, v], i) => { const [u2, v2] = ring[(i + 1) % ring.length]; return sum + u * v2 - u2 * v }, 0) / 2

export interface NurbsMesh { tris: number[]; /** Largest gap found between the flat cells and the exact surface at the points tested, mm */ chord: number }

/**
 * Triangles (nine numbers each, facing the way the face looks) for one trimmed face of a free-form surface.
 * `rings` are the face's loops as 3D points. Returns `{ refused }` with the reason when the face cannot be trimmed safely.
 */
export function tessellateNurbs(s: NurbsSurface, rings: V[][], same: boolean, tol = CHORD_TOL): NurbsMesh | { refused: string } {
  const bad = checkSurface(s)
  if (bad) return { refused: `a free-form face is not used because ${bad}` }
  const box = s.poles.reduce((m, p) => ({ lo: [0, 1, 2].map(k => Math.min(m.lo[k], p[k])), hi: [0, 1, 2].map(k => Math.max(m.hi[k], p[k])) }), { lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] })
  const diag = len([box.hi[0] - box.lo[0], box.hi[1] - box.lo[1], box.hi[2] - box.lo[2]])
  if (!(diag > 1e-9)) return { refused: 'a free-form face has no size' }
  const closeTol = Math.max(1e-6, diag * 1e-7)
  const sameRow = (a: V[], b: V[]) => a.length === b.length && a.every((p, k) => len(sub(p, b[k])) < closeTol)
  const rowU = (i: number) => Array.from({ length: s.nv }, (_, j) => s.poles[i * s.nv + j])
  const colV = (j: number) => Array.from({ length: s.nu }, (_, i) => s.poles[i * s.nv + j])
  if (sameRow(rowU(0), rowU(s.nu - 1)) || sameRow(colV(0), colV(s.nv - 1))) {
    return { refused: 'a free-form face wraps round (the patch is closed on itself, like a whole tube or ball in one piece). Its outline crosses the seam and cannot be trimmed safely here. Split the face in the CAD program (two or more patches), or give an STL' }
  }
  const pole = (pts: V[]) => pts.every(p => len(sub(p, pts[0])) < closeTol)
  if (pole(rowU(0)) || pole(rowU(s.nu - 1)) || pole(colV(0)) || pole(colV(s.nv - 1))) {
    return { refused: 'a free-form face has an edge collapsed to a point (a pole, like the tip of a cone made of one patch). Its outline cannot be trimmed safely here. Split the face in the CAD program, or give an STL' }
  }
  if (!rings.some(r => r.length >= 3)) return { refused: 'a free-form face has no outline to trim it by' }

  const d = surfaceDomain(s)
  const toUnit = (u: number, v: number): UV => [(u - d.u0) / (d.u1 - d.u0), (v - d.v0) / (d.v1 - d.v0)]
  const proj = new Projector(s)
  const resTol = Math.max(0.02, diag * 1e-4)
  const uvRings: UV[][] = []
  for (const ring of rings) {
    const dense = ring
    const out: UV[] = []
    let hint: [number, number] | undefined
    for (const p of dense) {
      const r = proj.nearest(p, hint)
      if (r.res > resTol) {
        return { refused: `the outline of a free-form face does not lie on its surface (a point is ${Math.round(r.res * 1000) / 1000} mm away at X${Math.round(p[0] * 100) / 100} Y${Math.round(p[1] * 100) / 100} Z${Math.round(p[2] * 100) / 100}), so it cannot be trimmed safely` }
      }
      hint = [r.u, r.v]
      out.push(toUnit(r.u, r.v))
    }
    const clean = out.filter((p, i) => Math.hypot(p[0] - out[(i + 1) % out.length][0], p[1] - out[(i + 1) % out.length][1]) > 1e-9)
    if (clean.length >= 3) uvRings.push(clean)
  }
  if (!uvRings.length) return { refused: 'the outline of a free-form face has no area' }
  const sorted = [...uvRings].sort((a, b) => Math.abs(area2(b)) - Math.abs(area2(a)))
  let tris: [UV, UV, UV][] = triangulate(sorted[0], sorted.slice(1))
  if (!tris.length) return { refused: 'the outline of a free-form face could not be cut into triangles (it may cross itself)' }
  // The triangles must fill the outline: their area against the outline's (a damaged outline loses some)
  const filled = tris.reduce((sum, [a, b, c]) => sum + Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2, 0)
  const wanted = Math.abs(area2(sorted[0])) - sorted.slice(1).reduce((sum, r) => sum + Math.abs(area2(r)), 0)
  if (Math.abs(filled - wanted) > 0.02 * Math.abs(wanted) + 1e-9) return { refused: 'the outline of a free-form face crosses itself or touches its holes, so it cannot be cut into triangles safely' }

  const { us, vs, dev } = gridLines(s, tol)
  tris = sliceAt(sliceAt(tris, 0, us), 1, vs)
  const at = ([a, b]: UV) => evalSurface(s, d.u0 + (d.u1 - d.u0) * a, d.v0 + (d.v1 - d.v0) * b)
  const out: number[] = []
  for (const tri of tris) {
    const [a, b, c] = tri.map(at)
    const n = cross(sub(b, a), sub(c, a))
    if (len(n) < 1e-12) continue
    const ctr: UV = [(tri[0][0] + tri[1][0] + tri[2][0]) / 3, (tri[0][1] + tri[1][1] + tri[2][1]) / 3]
    const sn = surfaceNormal(s, d.u0 + (d.u1 - d.u0) * ctr[0], d.v0 + (d.v1 - d.v0) * ctr[1])
    const face = same ? 1 : -1
    const good = dot(n, sn) * face >= 0
    out.push(...a, ...(good ? [...b, ...c] : [...c, ...b]))
  }
  return { tris: out, chord: dev }
}
