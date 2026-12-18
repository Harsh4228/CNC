// Puts a program's tool path on the 3D model and checks it against it: the part's machining frame (from the model),
// the model's triangles, and tests for a tool tip inside the finished part.
import { startAngle, type Mode, type Parsed, type Seg, type V3 } from './ncSim'

export interface Frame { turned: boolean; o: V3; d: V3; u: V3; v: V3; zMin: number; zMax: number }
export interface RotaryAxis { offset: number; reverse: boolean }

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const len = (a: V3) => Math.hypot(a[0], a[1], a[2])

const radialAt = (f: Frame, r: number, deg: number): V3 => {
  if (!deg) return mul(f.u, r)
  const t = (deg * Math.PI) / 180
  return add(mul(f.u, r * Math.cos(t)), mul(f.v, r * Math.sin(t)))
}

/**
 * The frame to map a lathe program with: when the program's Z0 is the stock face, or a plane inside the part, the finished
 * face is not at Z0 (header "(Z0 = ...)"). Z of the finished face is -(stock - part length) / 2 for a stock zero, +depth for a plane.
 */
export function zeroedFrame(f: Frame, parsed: Pick<Parsed, 'zero' | 'stockLength' | 'mode'>): Frame {
  if (!f.turned || !parsed.zero || (parsed.mode !== 'LATHE_A' && parsed.mode !== 'LATHE_B')) return f
  const part = f.zMax - f.zMin
  const fz = parsed.zero.from === 'STOCK' ? (parsed.stockLength ? -(parsed.stockLength - part) / 2 : 0) : parsed.zero.from === 'SHOULDER' ? parsed.zero.depth : 0
  if (!fz) return f
  // world z = zMax + (z - fz) at end A, zMin - (z - fz) at end B
  return { ...f, zMax: f.zMax - fz, zMin: f.zMin + fz }
}

/** A machine position (and A angle) as a point of the model */
export function toWorld(mode: Mode, q: V3, angle: number, f: Frame, rot: RotaryAxis): V3 {
  const [x, y, z] = q
  switch (mode) {
    // A lathe move is in the half section (X = radius). With the C axis (live tooling) `angle` is C: the point is turned
    // round the axis, from the model's u towards v seen from end A (the other way seen from end B).
    case 'LATHE_A': return add(add(f.o, mul(f.d, f.zMax + z)), radialAt(f, x, angle))
    case 'LATHE_B': return add(add(f.o, mul(f.d, f.zMin - z)), radialAt(f, x, -angle))
    case 'MILL_A': return add(add(add(f.o, mul(f.u, x)), mul(f.v, y)), mul(f.d, f.zMax + z))
    case 'MILL_B': return add(add(add(f.o, mul(f.u, x)), mul(f.v, -y)), mul(f.d, f.zMin - z))
    case 'ROTARY': {
      const t = ((rot.reverse ? -(angle - rot.offset) : angle - rot.offset) * Math.PI) / 180
      const radial: V3 = add(mul(f.u, Math.cos(t)), mul(f.v, Math.sin(t)))
      const side: V3 = add(mul(f.u, -Math.sin(t)), mul(f.v, Math.cos(t)))
      return add(add(add(f.o, mul(f.d, f.zMax + x)), mul(radial, z)), mul(side, y))
    }
  }
}

/**
 * Triangles with a grid per test ray, to ask whether a point is inside the solid. A model may lack some faces
 * (free-form ones are not meshed), so one ray through a gap would miscount: a point is inside only when three
 * different rays all find it inside.
 */
export class MeshIndex {
  private tris: Float64Array
  private rays: { d: V3; e1: V3; e2: V3; grid: Map<number, number[]> }[] = []
  private cell: number
  readonly n: number
  readonly lo: V3
  readonly hi: V3

  constructor(positions: number[][]) {
    const flat = positions.flat()
    this.n = flat.length / 9
    this.tris = Float64Array.from(flat)
    const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < flat.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], flat[i + k]); hi[k] = Math.max(hi[k], flat[i + k]) }
    this.lo = lo; this.hi = hi
    this.cell = Math.max(...[0, 1, 2].map(k => hi[k] - lo[k]), 1) / 150
    // Not along any axis: edges are rarely hit dead on
    for (const raw of [[0.267261, 0.534522, 0.801784], [-0.62, 0.31, 0.72], [0.45, -0.81, 0.37]] as V3[]) {
      const d = this.unit(raw)
      const e1 = this.unit(cross(d, Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), e2 = cross(d, e1)
      this.rays.push({ d, e1, e2, grid: this.gridFor(e1, e2) })
    }
  }

  private gridFor(e1: V3, e2: V3) {
    const grid = new Map<number, number[]>()
    for (let t = 0; t < this.n; t++) {
      const us: number[] = [], vs: number[] = []
      for (let c = 0; c < 3; c++) {
        const p: V3 = [this.tris[t * 9 + c * 3], this.tris[t * 9 + c * 3 + 1], this.tris[t * 9 + c * 3 + 2]]
        us.push(dot(p, e1)); vs.push(dot(p, e2))
      }
      for (let i = Math.floor(Math.min(...us) / this.cell); i <= Math.floor(Math.max(...us) / this.cell); i++) {
        for (let j = Math.floor(Math.min(...vs) / this.cell); j <= Math.floor(Math.max(...vs) / this.cell); j++) {
          const key = this.key(i, j)
          const list = grid.get(key)
          if (list) list.push(t); else grid.set(key, [t])
        }
      }
    }
    return grid
  }

  private unit(a: V3): V3 { const l = len(a); return [a[0] / l, a[1] / l, a[2] / l] }
  private key(i: number, j: number) { return (i + 5000) * 20000 + (j + 5000) }

  private odd(p: V3, ray: MeshIndex['rays'][number]): boolean {
    const list = ray.grid.get(this.key(Math.floor(dot(p, ray.e1) / this.cell), Math.floor(dot(p, ray.e2) / this.cell)))
    if (!list) return false
    let hits = 0
    const T = this.tris, d = ray.d
    for (const t of list) {
      const b = t * 9
      const e1x = T[b + 3] - T[b], e1y = T[b + 4] - T[b + 1], e1z = T[b + 5] - T[b + 2]
      const e2x = T[b + 6] - T[b], e2y = T[b + 7] - T[b + 1], e2z = T[b + 8] - T[b + 2]
      const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x
      const det = e1x * px + e1y * py + e1z * pz
      if (Math.abs(det) < 1e-12) continue
      const tx = p[0] - T[b], ty = p[1] - T[b + 1], tz = p[2] - T[b + 2]
      const u = (tx * px + ty * py + tz * pz) / det
      if (u < 0 || u > 1) continue
      const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x
      const v = (d[0] * qx + d[1] * qy + d[2] * qz) / det
      if (v < 0 || u + v > 1) continue
      if ((e2x * qx + e2y * qy + e2z * qz) / det > 1e-9) hits++
    }
    return hits % 2 === 1
  }

  /** Inside the solid: every one of the rays counts an odd number of faces */
  inside(p: V3): boolean {
    for (const k of [0, 1, 2]) if (p[k] < this.lo[k] - 1e-6 || p[k] > this.hi[k] + 1e-6) return false
    return this.rays.every(r => this.odd(p, r))
  }

  /** Deeper in than `depth` mm in every direction along the axes */
  deepInside(p: V3, depth: number): boolean {
    if (!this.inside(p)) return false
    for (const k of [0, 1, 2]) for (const s of [-1, 1]) {
      const q: V3 = [...p]; q[k] += s * depth
      if (!this.inside(q)) return false
    }
    return true
  }

  /** Distance from a point to the nearest triangle (brute force: used for a few hundred points) */
  distance(p: V3): number {
    let best = Infinity
    const T = this.tris
    for (let t = 0; t < this.n; t++) {
      const b = t * 9
      const a: V3 = [T[b], T[b + 1], T[b + 2]], bb: V3 = [T[b + 3], T[b + 4], T[b + 5]], c: V3 = [T[b + 6], T[b + 7], T[b + 8]]
      // Cheap reject: far from the triangle's box
      const m = Math.max(...[0, 1, 2].map(k => Math.min(a[k], bb[k], c[k]) - p[k]), ...[0, 1, 2].map(k => p[k] - Math.max(a[k], bb[k], c[k])))
      if (m > best) continue
      const d = pointTriangle(p, a, bb, c)
      if (d < best) best = d
    }
    return best
  }
}

/** Distance from a point to a triangle (Ericson, Real-Time Collision Detection) */
function pointTriangle(p: V3, a: V3, b: V3, c: V3): number {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a)
  const d1 = dot(ab, ap), d2 = dot(ac, ap)
  if (d1 <= 0 && d2 <= 0) return len(ap)
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp)
  if (d3 >= 0 && d4 <= d3) return len(bp)
  const vc = d1 * d4 - d3 * d2
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return len(sub(p, add(a, mul(ab, d1 / (d1 - d3)))))
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp)
  if (d6 >= 0 && d5 <= d6) return len(cp)
  const vb = d5 * d2 - d1 * d6
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return len(sub(p, add(a, mul(ac, d2 / (d2 - d6)))))
  const va = d3 * d6 - d5 * d4
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return len(sub(p, add(b, mul(sub(c, b), (d4 - d3) / ((d4 - d3) + (d5 - d6))))))
  const denom = 1 / (va + vb + vc)
  return len(sub(p, add(a, add(mul(ab, vb * denom), mul(ac, vc * denom)))))
}

export interface Issue { severity: 'error' | 'warning' | 'info'; line: number; text: string; at?: V3 }

/** Samples along a segment, at most `step` mm apart */
const samples = (s: { a: V3; b: V3 }, step: number): V3[] => {
  const n = Math.max(1, Math.ceil(len(sub(s.b, s.a)) / step))
  return Array.from({ length: n + 1 }, (_, i): V3 => [s.a[0] + (s.b[0] - s.a[0]) * i / n, s.a[1] + (s.b[1] - s.a[1]) * i / n, s.a[2] + (s.b[2] - s.a[2]) * i / n])
}

/** The direction from the part's axis to a point, as a unit vector (null on the axis) */
function radialOut(q: V3, f: Frame): V3 | null {
  const w = sub(q, f.o), r = sub(w, mul(f.d, dot(w, f.d))), l = len(r)
  return l < 1e-9 ? null : [r[0] / l, r[1] / l, r[2] / l]
}

export interface Checked { issues: Issue[]; worldSegs: { a: V3; b: V3; rapid: boolean; line: number; tool: number }[]; deviation: number | null; checkedPoints: number }

/**
 * The program against the model: where the tool tip goes deeper into the finished part than 0.05 mm (a cut into it,
 * or a rapid through it), and, for a lathe, how far the finishing path lies from the model's surface.
 */
export function checkAgainstModel(parsed: Parsed, frame: Frame, rot: RotaryAxis, mesh: MeshIndex): Checked {
  const issues: Issue[] = []
  const world = parsed.segs.map(s => ({
    a: toWorld(parsed.mode, s.a, startAngle(s), frame, rot), b: toWorld(parsed.mode, s.b, s.angle, frame, rot),
    rapid: s.rapid, line: s.line, tool: s.tool, cycle: s.cycle,
  }))
  // A thread is cut into the cylinder the model shows, so its path is inside the model on purpose
  let budget = 30_000
  const seen = new Map<string, { n: number; first: V3; line: number }>()
  let checked = 0
  for (const s of world) {
    // A thread, a slot undercut and an engraving are cut into the cylinder the model shows, so their path is inside the model on purpose
    if (s.cycle === 'thread' || s.cycle === 'wrap' || (s.cycle === 'undercut')) continue
    for (const q of samples(s, s.rapid ? 4 : 2)) {
      if (budget-- <= 0) break
      checked++
      if (!mesh.deepInside(q, 0.05)) continue
      const key = `${s.rapid ? 'rapid' : 'cut'}:${s.line}`
      const e = seen.get(key)
      if (e) e.n++; else seen.set(key, { n: 1, first: q, line: s.line })
    }
  }
  for (const [key, e] of seen) {
    const rapid = key.startsWith('rapid')
    issues.push({
      severity: 'error', line: e.line, at: e.first,
      text: rapid ? 'A rapid move goes through the finished part (a crash)' : 'The tool cuts into the finished part (over-cut)',
    })
  }
  if (budget <= 0) issues.push({ severity: 'info', line: 1, text: 'The program is long: the check covered the first 30 000 points of its path' })

  // A wrapped program: the tool must stand where the model's surface is, the typed depth below it. A cylinder typed too big or too small shows here.
  if (parsed.wrap) {
    const cuts = world.filter(x => x.cycle === 'wrap' && !x.rapid)
    let worst = 0, n = 0, at = cuts[0]
    for (const x of cuts) {
      if (n >= 150) break
      const q = samples(x, 8)[0]
      const out = radialOut(q, frame), outB = radialOut(x.b, frame)
      if (!q || !out || !outB) continue
      // Down and up moves (the tool changes radius) are not the cut: only moves round the cylinder at one radius
      const rad = (p: V3) => { const w = sub(p, frame.o); return len(sub(w, mul(frame.d, dot(w, frame.d)))) }
      if (Math.abs(rad(x.a) - rad(x.b)) > 0.01) continue
      n++
      const d = mesh.distance([q[0] + out[0] * parsed.wrap.depth, q[1] + out[1] * parsed.wrap.depth, q[2] + out[2] * parsed.wrap.depth])
      if (d > worst) { worst = d; at = x }
    }
    if (n && worst > 0.15) issues.push({ severity: 'error', line: at.line, at: at.a, text: `The wrapped cut is not on the model's surface: with the typed depth ${parsed.wrap.depth} mm it ends ${Math.round(worst * 100) / 100} mm away from the surface. Check the cylinder diameter and the position along the part.` })
    else if (n) issues.push({ severity: 'info', line: cuts[0].line, text: `The wrapped cut lies on the model's surface (within ${Math.round(worst * 100) / 100} mm, ${n} points tried), ${parsed.wrap.depth} mm deep.` })
  }

  // Finishing path against the surface (turning: the G70 pass). The way in and out of it is not on the surface.
  let deviation: number | null = null
  const finish = world.filter(x => x.cycle === 'finish' && !x.rapid)
  if (finish.length) {
    let worst = 0, n = 0
    for (const x of finish) {
      const pts = samples(x, 6)
      const d = pts.map(q => (n++ < 120 ? mesh.distance(q) : 0)).filter(v => Number.isFinite(v))
      // A move that starts and ends well away from the model is the tool leaving, not finishing
      if (Math.min(d[0] ?? 0, d[d.length - 1] ?? 0) > 1) continue
      worst = Math.max(worst, ...d.filter(v => v <= 1))
    }
    deviation = Math.round(worst * 1000) / 1000
    if (deviation > 0.05) issues.push({ severity: 'warning', line: finish[0].line, text: `The finishing pass lies up to ${deviation} mm from the model's surface (grooves the profile passes over, threads and nose compensation account for part of this)` })
  }
  return { issues, worldSegs: world, deviation, checkedPoints: checked }
}

/** Checks that need no model: the code itself */
export function checkCode(code: string, parsed: Parsed): Issue[] {
  const issues: Issue[] = parsed.notes.map(n => ({ severity: 'warning' as const, line: n.line, text: n.text }))
  const lines = code.split('\n')
  let spindleOn = false
  lines.forEach((raw, i) => {
    const t = raw.replace(/\([^)]*\)/g, '').replace(/;.*$/, '').toUpperCase()
    if (/\bM0?[34]\b/.test(t)) spindleOn = true
    if (/\bM0?5\b/.test(t)) spindleOn = false
    if (!spindleOn && /\bG0?[123]\b[^;]*\b[XYZ]-?\d/.test(t) && /\bF\d/.test(t)) issues.push({ severity: 'warning', line: i + 1, text: 'A cutting move while the spindle is not started (M3 / M4)' })
  })
  if (!parsed.tools.length) issues.push({ severity: 'warning', line: 1, text: 'No tool is called in this program' })
  return issues.filter((x, i, all) => all.findIndex(y => y.text === x.text && y.line === x.line) === i)
}
