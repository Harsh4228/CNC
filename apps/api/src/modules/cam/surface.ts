// 3D roughing by Z-level (waterline) with a flat or bull-nose end mill, on any closed mesh (a STEP model through
// mesh.ts, or an STL). One layer at a time, from the top of the part down: at each level the cutter goes round the
// part at a distance of its radius plus the allowance, working outwards-in, so every pass takes about one step-over.
//
// How it stays safe (all of it is checked, not assumed):
//  - the cutter may only go where nothing of the part lies over it: the "shadow" of every cross-section from the
//    level (less the axial allowance) up to the top is kept clear by radius + allowance. A flat or bull-nose end mill
//    cannot cut under an overhang in 3 axes, so what lies under one is left uncut (and said so);
//  - every point of every cutting move (lines are sampled every 0.4 mm, helixes every few degrees) is then measured
//    against the real triangles of the mesh: the cutter cylinder, from its tip up to the top of the part, must stay
//    at least its radius away. A program that fails that is refused, never written;
//  - the holder (if given) is checked the same way from the stick-out upwards;
//  - the rapid moves between passes are made above the whole part.
// A bull-nose cutter is treated as a flat one of the same diameter: its rounded corner reaches less far, so this
// only ever keeps further away than needed.
import type { Mesh } from './mesh'
import { type P2, dist } from './pockets'
import type { V } from './step'

export interface RoughTool {
  toolNo: number
  dia: number
  /** 0 = flat end mill; more = bull nose (corner radius) */
  cornerRadius: number
  /** Length from the tip to the underside of the holder; the part must stay clear of the tool over this length */
  stickOut: number
  /** Holder diameter, to check it against the part; leave out to skip that check */
  holderDia?: number
}

export interface RoughSettings {
  dialect: 'FANUC' | 'SIEMENS'
  workOffset?: number
  programNo: number
  tool: RoughTool
  stepDown: number
  /** Share of the cutter diameter between two passes */
  stepOver: number
  /** Left on the walls, and above floors, for finishing */
  radialAllowance: number
  axialAllowance: number
  /** The stock is the part's outline box plus this much on every side, and its top is the top of the part */
  stockMargin: number
  /** The stock drawn in the model editor: X0, Y0, X1, Y1 as seen from this side. Replaces the box above (set by the server, never by the client) */
  stockBox?: [number, number, number, number]
  /** Rapid height above the top of the part */
  safeZ: number
  cuttingSpeed: number
  feedPerTooth: number
  flutes: number
  rpm?: number
  feed?: number
  /** Helical entry: ramp angle in degrees */
  rampAngle: number
  side: 'A' | 'B'
}

/** Where the part's machining frame lies in the mesh's coordinates (the same frame as the by-hand programs) */
export interface MachFrame { o: V; d: V; u: V; v: V; zMin: number; zMax: number }

export interface RoughResult {
  code: string
  minutes: number
  levels: number
  passes: number
  /** mm of cutting moves */
  cutLength: number
  notes: string[]
  /** The cutter's path at each level, to draw: [z, points] */
  paths: { z: number; pts: P2[] }[]
  /** Moves measured against the mesh, and the smallest gap found between the cutter and the model (mm) */
  checked: { points: number; minGap: number }
  /** The lowest Z the program cuts to (0 = top of part) */
  floorZ: number
  /** Every cutting pass as it was cut: its level and points (the tool's tip), for rest roughing and drawing */
  cuts: { z: number; pts: P2[] }[]
  /** The stock box the program assumed (X0, Y0, X1, Y1) */
  stock: [number, number, number, number]
  /** Rest roughing only: the cutting length kept and the length of the first tool's passes that was skipped, mm */
  rest?: { kept: number; skipped: number }
}

/** What is left of the stock after earlier tools: lets a smaller tool cut only where stock remains (see surface.rest.ts) */
export interface RestStock {
  /** Is there stock above height z within reach `r` of (x, y)? */
  remains(x: number, y: number, r: number, z: number): boolean
  /** The tool tip went along `pts` at height z with radius r */
  cut(pts: P2[], z: number, r: number): void
}

const num = (n: number) => {
  const s = (Math.round(n * 1000) / 1000 || 0).toFixed(3).replace(/0+$/, '')
  return s === '-0.' ? '0.' : s
}
const dot3 = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/** The mesh in machining coordinates: X, Y across, Z 0 at the top of the part (down is negative) */
export function toMachining(mesh: Mesh, f: MachFrame, side: 'A' | 'B'): number[] {
  const out = new Array<number>(mesh.tris.length)
  const t = mesh.tris
  for (let i = 0; i < t.length; i += 3) {
    const w: V = [t[i] - f.o[0], t[i + 1] - f.o[1], t[i + 2] - f.o[2]]
    out[i] = dot3(w, f.u)
    out[i + 1] = side === 'A' ? dot3(w, f.v) : -dot3(w, f.v)
    out[i + 2] = side === 'A' ? dot3(w, f.d) - f.zMax : f.zMin - dot3(w, f.d)
  }
  return out
}

/* ── Distance from the cutter's axis to the mesh, over a height range ─────────────────────────────────── */

/** Distance from p to a convex polygon in the plane (0 inside); a polygon of one or two points is a point or a line */
function polygonDistance(px: number, py: number, poly: P2[]): number {
  const n = poly.length
  if (n >= 3) {
    let pos = false, neg = false
    for (let i = 0; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n]
      const c = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0])
      if (c > 1e-12) pos = true
      else if (c < -1e-12) neg = true
    }
    // Inside when every corner turns the same way. A flat polygon (a vertical wall seen from above: all on one line) has no inside
    if (pos !== neg) return 0
  }
  let best = Infinity
  for (let i = 0; i < (n === 2 ? 1 : n); i++) {
    const a = poly[i], b = poly[(i + 1) % n]
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / l2)) : 0
    best = Math.min(best, Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy))
  }
  return best
}

/** A triangle cut to the heights zlo..zhi, seen from above (convex), or null when it does not reach them */
function clipToSlab(t: number[], i: number, zlo: number, zhi: number): P2[] | null {
  let poly: V[] = [[t[i], t[i + 1], t[i + 2]], [t[i + 3], t[i + 4], t[i + 5]], [t[i + 6], t[i + 7], t[i + 8]]]
  for (const [lim, keepAbove] of [[zlo, true], [zhi, false]] as const) {
    const next: V[] = []
    for (let k = 0; k < poly.length; k++) {
      const p = poly[k], q = poly[(k + 1) % poly.length]
      const pin = keepAbove ? p[2] >= lim : p[2] <= lim, qin = keepAbove ? q[2] >= lim : q[2] <= lim
      if (pin) next.push(p)
      if (pin !== qin) {
        const s = (lim - p[2]) / (q[2] - p[2])
        next.push([p[0] + (q[0] - p[0]) * s, p[1] + (q[1] - p[1]) * s, lim])
      }
    }
    poly = next
    if (!poly.length) return null
  }
  return poly.map((p): P2 => [p[0], p[1]])
}

/** What lies within reach of a vertical cutter axis between two heights: a bucketed list of flat shapes */
export class Slab {
  private cells = new Map<number, number[]>()
  private polys: { poly: P2[]; box: [number, number, number, number] }[] = []
  private stamp: number[] = []
  private tick = 0
  constructor(tris: number[], zlo: number, zhi: number, private cell = 4) {
    for (let i = 0; i < tris.length; i += 9) {
      const z1 = tris[i + 2], z2 = tris[i + 5], z3 = tris[i + 8]
      if (Math.max(z1, z2, z3) < zlo || Math.min(z1, z2, z3) > zhi) continue
      const poly = clipToSlab(tris, i, zlo, zhi)
      if (!poly || poly.length < 2) continue
      const xs = poly.map(p => p[0]), ys = poly.map(p => p[1])
      const box: [number, number, number, number] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
      const id = this.polys.push({ poly, box }) - 1
      for (let cx = Math.floor(box[0] / cell); cx <= Math.floor(box[2] / cell); cx++) {
        for (let cy = Math.floor(box[1] / cell); cy <= Math.floor(box[3] / cell); cy++) {
          const key = cx * 100_003 + cy
          const list = this.cells.get(key)
          if (list) list.push(id)
          else this.cells.set(key, [id])
        }
      }
    }
    this.stamp = new Array<number>(this.polys.length).fill(0)
  }

  get size() { return this.polys.length }

  /** Distance from the axis at (x, y) to the nearest shape; anything beyond `limit` may be reported as `limit` */
  gap(x: number, y: number, limit: number): number {
    let best = limit
    this.tick++
    for (let cx = Math.floor((x - limit) / this.cell); cx <= Math.floor((x + limit) / this.cell); cx++) {
      for (let cy = Math.floor((y - limit) / this.cell); cy <= Math.floor((y + limit) / this.cell); cy++) {
        const list = this.cells.get(cx * 100_003 + cy)
        if (!list) continue
        for (const id of list) {
          if (this.stamp[id] === this.tick) continue
          this.stamp[id] = this.tick
          const { poly, box } = this.polys[id]
          const bx = Math.max(box[0] - x, 0, x - box[2]), by = Math.max(box[1] - y, 0, y - box[3])
          if (Math.hypot(bx, by) >= best) continue
          best = Math.min(best, polygonDistance(x, y, poly))
          if (best <= 0) return 0
        }
      }
    }
    return best
  }
}

/**
 * Every point of a cutter path against the mesh: the cutter is a cylinder of radius `r` from its tip (at the point's
 * Z, less the axial allowance) up to the top of the mesh. Returns the smallest gap (mm, beyond the radius) found and
 * the first point that is too close, if any. Used by the roughing itself and by the tests.
 */
export function checkPath(tris: number[], pts: V[], r: number, axial = 0): { minGap: number; bad: V | null } {
  let minGap = Infinity, bad: V | null = null
  const slabs = new Map<number, Slab>()
  for (const p of pts) {
    const key = Math.round(p[2] * 1000)
    let slab = slabs.get(key)
    if (!slab) { slab = new Slab(tris, p[2] - axial + 1e-5, 1e9); slabs.set(key, slab) }
    const g = slab.gap(p[0], p[1], r + 5) - r
    if (g < minGap) minGap = g
    if (g < -1e-6 && !bad) bad = p
  }
  return { minGap, bad }
}

/* ── Cross-sections ───────────────────────────────────────────────────────────────────────────────────── */

/** The cut of the mesh with the plane z = zp, as segments [x1, y1, x2, y2, …] (the plane is nudged off any vertex) */
function sectionAt(tris: number[], zp: number): number[] {
  const out: number[] = []
  const above = (z: number) => z > zp
  for (let i = 0; i < tris.length; i += 9) {
    const a = above(tris[i + 2]), b = above(tris[i + 5]), c = above(tris[i + 8])
    if (a === b && b === c) continue
    const pts: P2[] = []
    for (const [p, q, ap, aq] of [[0, 3, a, b], [3, 6, b, c], [6, 0, c, a]] as const) {
      if (ap === aq) continue
      const s = (zp - tris[i + p + 2]) / (tris[i + q + 2] - tris[i + p + 2])
      pts.push([tris[i + p] + (tris[i + q] - tris[i + p]) * s, tris[i + p + 1] + (tris[i + q + 1] - tris[i + p + 1]) * s])
    }
    if (pts.length === 2) out.push(pts[0][0], pts[0][1], pts[1][0], pts[1][1])
  }
  return out
}

/* ── The distance field on a grid ─────────────────────────────────────────────────────────────────────── */

const FAR = 1e20

/** Felzenszwalb's squared Euclidean distance transform, one row or column */
function edt1d(f: Float64Array, n: number, out: Float64Array, v: Int32Array, z: Float64Array) {
  let k = 0
  v[0] = 0; z[0] = -FAR; z[1] = FAR
  for (let q = 1; q < n; q++) {
    let s: number
    for (;;) {
      const p = v[k]
      s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p)
      if (s <= z[k] && k > 0) k--
      else break
    }
    if (s <= z[k]) { v[0] = q; z[0] = -FAR; z[1] = FAR; k = 0; continue }
    k++
    v[k] = q; z[k] = s; z[k + 1] = FAR
  }
  k = 0
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++
    out[q] = (q - v[k]) ** 2 + f[v[k]]
  }
}

export class Grid {
  readonly nx: number
  readonly ny: number
  readonly seed: Uint8Array
  readonly inside: Uint8Array
  /** Signed distance to the nearest section wall (negative inside the part's shadow), mm; refreshed by `solve` */
  readonly f: Float32Array
  constructor(readonly x0: number, readonly y0: number, readonly h: number, w: number, hh: number) {
    this.nx = Math.ceil(w / h) + 1
    this.ny = Math.ceil(hh / h) + 1
    const n = this.nx * this.ny
    this.seed = new Uint8Array(n)
    this.inside = new Uint8Array(n)
    this.f = new Float32Array(n)
  }

  at = (i: number, j: number): P2 => [this.x0 + i * this.h, this.y0 + j * this.h]

  /** Add section walls: mark the nodes they pass, and fill the nodes inside (even-odd on rows) */
  add(segs: number[]) {
    const { nx, ny, h, x0, y0 } = this
    for (let s = 0; s < segs.length; s += 4) {
      const [ax, ay, bx, by] = [segs[s], segs[s + 1], segs[s + 2], segs[s + 3]]
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (h * 0.5)))
      for (let k = 0; k <= n; k++) {
        const i = Math.round((ax + (bx - ax) * k / n - x0) / h), j = Math.round((ay + (by - ay) * k / n - y0) / h)
        if (i >= 0 && i < nx && j >= 0 && j < ny) this.seed[i + j * nx] = 1
      }
    }
    // Rows: where each wall crosses the row's line, the nodes between pairs of crossings are inside
    const rows: number[][] = Array.from({ length: ny }, () => [])
    for (let s = 0; s < segs.length; s += 4) {
      const [ax, ay, bx, by] = [segs[s], segs[s + 1], segs[s + 2], segs[s + 3]]
      const lo = Math.min(ay, by), hi = Math.max(ay, by)
      for (let j = Math.max(0, Math.ceil((lo - y0) / h - 1e-9)); j <= Math.min(ny - 1, Math.floor((hi - y0) / h + 1e-9)); j++) {
        const y = y0 + j * h + 1.7e-7
        if ((ay > y) === (by > y)) continue
        rows[j].push(ax + (bx - ax) * (y - ay) / (by - ay))
      }
    }
    for (let j = 0; j < ny; j++) {
      const xs = rows[j].sort((p, q) => p - q)
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let i = Math.max(0, Math.ceil((xs[k] - x0) / h)); i <= Math.min(nx - 1, Math.floor((xs[k + 1] - x0) / h)); i++) this.inside[i + j * nx] = 1
      }
    }
  }

  solve() {
    const { nx, ny, h, f } = this
    const g = new Float64Array(nx * ny)
    const col = new Float64Array(Math.max(nx, ny)), res = new Float64Array(Math.max(nx, ny))
    const v = new Int32Array(Math.max(nx, ny)), z = new Float64Array(Math.max(nx, ny) + 1)
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) col[i] = this.seed[i + j * nx] ? 0 : FAR
      edt1d(col, nx, res, v, z)
      for (let i = 0; i < nx; i++) g[i + j * nx] = res[i]
    }
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) col[j] = g[i + j * nx]
      edt1d(col, ny, res, v, z)
      for (let j = 0; j < ny; j++) {
        const d = res[j] >= FAR / 2 ? 1e6 : Math.sqrt(res[j]) * h
        f[i + j * nx] = this.inside[i + j * nx] ? -d : d
      }
    }
  }

  /** The signed field at a point, by bilinear interpolation */
  sample(x: number, y: number) {
    const fx = Math.max(0, Math.min(this.nx - 1.001, (x - this.x0) / this.h)), fy = Math.max(0, Math.min(this.ny - 1.001, (y - this.y0) / this.h))
    const i = Math.floor(fx), j = Math.floor(fy), s = fx - i, t = fy - j, { f, nx } = this
    return (f[i + j * nx] * (1 - s) + f[i + 1 + j * nx] * s) * (1 - t) + (f[i + (j + 1) * nx] * (1 - s) + f[i + 1 + (j + 1) * nx] * s) * t
  }
}

/** Contour lines of the field at `level`, as chains of points (closed ones repeat their first point at the end) */
export function contours(g: Grid, level: number): { pts: P2[]; closed: boolean }[] {
  const { nx, ny, f } = g
  const hi = (i: number, j: number) => f[i + j * nx] >= level
  // A crossing is named by the grid edge it lies on: horizontal edge from node (i, j), or vertical
  const edgeId = (kind: 0 | 1, i: number, j: number) => (j * nx + i) * 2 + kind
  const point = (id: number): P2 => {
    const kind = id & 1, n = id >> 1, i = n % nx, j = Math.floor(n / nx)
    const a = f[i + j * nx], b = kind === 0 ? f[i + 1 + j * nx] : f[i + (j + 1) * nx]
    const t = (level - a) / (b - a)
    const [x, y] = g.at(i, j)
    return kind === 0 ? [x + t * g.h, y] : [x, y + t * g.h]
  }
  const segs: [number, number][] = []
  for (let j = 0; j + 1 < ny; j++) {
    for (let i = 0; i + 1 < nx; i++) {
      const c = [hi(i, j), hi(i + 1, j), hi(i + 1, j + 1), hi(i, j + 1)]
      if (c[0] === c[1] && c[1] === c[2] && c[2] === c[3]) continue
      // Edges: bottom, right, top, left
      const e = [edgeId(0, i, j), edgeId(1, i + 1, j), edgeId(0, i, j + 1), edgeId(1, i, j)]
      const cross = [c[0] !== c[1], c[1] !== c[2], c[2] !== c[3], c[3] !== c[0]]
      const pairs: [number, number][] = []
      if (cross.filter(Boolean).length === 2) {
        const [a, b] = [0, 1, 2, 3].filter(k => cross[k])
        pairs.push([e[a], e[b]])
      } else {
        const centre = (f[i + j * nx] + f[i + 1 + j * nx] + f[i + 1 + (j + 1) * nx] + f[i + (j + 1) * nx]) / 4 >= level
        // A saddle: cut off the corners that differ from the middle
        for (let k = 0; k < 4; k++) if (c[k] !== centre) pairs.push([e[(k + 3) % 4], e[k]])
      }
      for (const [a, b] of pairs) {
        // Turn it so that the higher values lie on its left (climb milling for the material on the high side)
        const [p, q] = [point(a), point(b)]
        const m: P2 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], l = dist(p, q) || 1
        const nrm: P2 = [-(q[1] - p[1]) / l, (q[0] - p[0]) / l], eps = g.h * 0.25
        const left = g.sample(m[0] + nrm[0] * eps, m[1] + nrm[1] * eps) - g.sample(m[0] - nrm[0] * eps, m[1] - nrm[1] * eps)
        segs.push(left >= 0 ? [a, b] : [b, a])
      }
    }
  }
  const from = new Map<number, number>()
  segs.forEach(([a], k) => from.set(a, k))
  const ends = new Set(segs.map(([, b]) => b))
  const used = new Uint8Array(segs.length)
  const out: { pts: P2[]; closed: boolean }[] = []
  const walk = (start: number) => {
    const ids: number[] = []
    let k: number | undefined = start
    while (k !== undefined && !used[k]) {
      used[k] = 1
      ids.push(segs[k][0])
      const next: number | undefined = from.get(segs[k][1])
      if (next === undefined || used[next]) ids.push(segs[k][1])
      k = next
    }
    return { ids }
  }
  // Chains that begin at the edge of the grid first, then the closed ones
  segs.forEach(([a], k) => {
    if (used[k] || ends.has(a)) return
    const { ids } = walk(k)
    out.push({ pts: ids.map(point), closed: false })
  })
  segs.forEach(([a], k) => {
    if (used[k]) return
    const { ids } = walk(k)
    const pts = ids.map(point)
    if (ids[ids.length - 1] !== a) pts.push(point(a))
    out.push({ pts, closed: true })
  })
  return out
}

/* ── Exact distance to the walls, to put contour points right ──────────────────────────────────────────── */

class Walls {
  private cells = new Map<number, number[]>()
  private stamp: number[] = []
  private tick = 0
  constructor(readonly segs: number[], private cell: number) {
    for (let s = 0; s < segs.length; s += 4) {
      const id = s / 4
      for (let cx = Math.floor(Math.min(segs[s], segs[s + 2]) / cell); cx <= Math.floor(Math.max(segs[s], segs[s + 2]) / cell); cx++) {
        for (let cy = Math.floor(Math.min(segs[s + 1], segs[s + 3]) / cell); cy <= Math.floor(Math.max(segs[s + 1], segs[s + 3]) / cell); cy++) {
          const key = cx * 100_003 + cy
          const list = this.cells.get(key)
          if (list) list.push(id)
          else this.cells.set(key, [id])
        }
      }
    }
    this.stamp = new Array<number>(segs.length / 4).fill(0)
  }

  /** Nearest wall point within `limit` of (x, y): distance and the point; null when none is that near */
  nearest(x: number, y: number, limit: number): { d: number; q: P2 } | null {
    let best: { d: number; q: P2 } | null = null
    this.tick++
    const s = this.segs
    for (let cx = Math.floor((x - limit) / this.cell); cx <= Math.floor((x + limit) / this.cell); cx++) {
      for (let cy = Math.floor((y - limit) / this.cell); cy <= Math.floor((y + limit) / this.cell); cy++) {
        for (const id of this.cells.get(cx * 100_003 + cy) ?? []) {
          if (this.stamp[id] === this.tick) continue
          this.stamp[id] = this.tick
          const [ax, ay, bx, by] = [s[4 * id], s[4 * id + 1], s[4 * id + 2], s[4 * id + 3]]
          const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy
          const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0
          const q: P2 = [ax + t * dx, ay + t * dy]
          const d = Math.hypot(x - q[0], y - q[1])
          if (d <= limit && (!best || d < best.d)) best = { d, q }
        }
      }
    }
    return best
  }
}

/** Move a point along the line from its nearest wall point until it is exactly `target` away from the walls */
function polish(p: P2, target: number, walls: Walls): P2 {
  let cur = p
  for (let k = 0; k < 3; k++) {
    const n = walls.nearest(cur[0], cur[1], target * 1.2 + 0.6)
    if (!n || n.d < 1e-9) return cur
    if (Math.abs(n.d - target) < 1e-6) return cur
    const s = target / n.d
    cur = [n.q[0] + (cur[0] - n.q[0]) * s, n.q[1] + (cur[1] - n.q[1]) * s]
    if (Math.abs(n.d - target) < 0.02) return cur
  }
  return cur
}

/**
 * A contour line put exactly at `level` from the walls, with as few points as keep every chord within `tol` of the
 * exact line: start from every few grid points, then split any chord whose middle is not on the line.
 */
function exactContour(raw: P2[], level: number, walls: Walls, spacing: number, tol: number): P2[] {
  const every = Math.max(1, Math.round(spacing))
  const pick = raw.filter((_, i) => i % every === 0 || i === raw.length - 1).map(p => polish(p, level, walls))
  const split = (a: P2, b: P2, depth: number): P2[] => {
    const mid: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    if (depth > 8 || dist(a, b) < 0.4) return [b]
    const exact = polish(mid, level, walls)
    return dist(exact, mid) > tol ? [...split(a, exact, depth + 1), ...split(exact, b, depth + 1)] : [b]
  }
  const out: P2[] = [pick[0]]
  for (let i = 1; i < pick.length; i++) out.push(...split(pick[i - 1], pick[i], 0))
  return out
}

/** Douglas–Peucker: fewest points that stay within `tol` of the line */
function simplify(pts: P2[], tol: number): P2[] {
  if (pts.length < 3) return pts
  const keep = new Uint8Array(pts.length)
  keep[0] = keep[pts.length - 1] = 1
  const stack: [number, number][] = [[0, pts.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    let worst = -1, at = -1
    const [ax, ay] = pts[a], dx = pts[b][0] - ax, dy = pts[b][1] - ay, l2 = dx * dx + dy * dy
    for (let i = a + 1; i < b; i++) {
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((pts[i][0] - ax) * dx + (pts[i][1] - ay) * dy) / l2)) : 0
      const d = Math.hypot(pts[i][0] - ax - t * dx, pts[i][1] - ay - t * dy)
      if (d > worst) { worst = d; at = i }
    }
    if (worst > tol) { keep[at] = 1; stack.push([a, at], [at, b]) }
  }
  return pts.filter((_, i) => keep[i])
}

/** The parts of a polyline inside a box (Liang–Barsky per piece); pieces that join stay one run */
function clipToBox(pts: P2[], box: [number, number, number, number]): P2[][] {
  const [x0, y0, x1, y1] = box
  const runs: P2[][] = []
  let run: P2[] = []
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1]
    const dx = bx - ax, dy = by - ay
    let t0 = 0, t1 = 1
    for (const [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]]) {
      if (p === 0) { if (q < 0) { t0 = 2; break } continue }
      const r = q / p
      if (p < 0) { if (r > t1) { t0 = 2; break } if (r > t0) t0 = r } else { if (r < t0) { t0 = 2; break } if (r < t1) t1 = r }
    }
    if (t0 > t1) { if (run.length > 1) runs.push(run); run = []; continue }
    const a: P2 = [ax + t0 * dx, ay + t0 * dy], b: P2 = [ax + t1 * dx, ay + t1 * dy]
    if (!run.length || dist(run[run.length - 1], a) > 1e-6) { if (run.length > 1) runs.push(run); run = [a] }
    run.push(b)
    if (t1 < 1) { runs.push(run); run = [] }
  }
  if (run.length > 1) runs.push(run)
  return runs
}

interface Pass { j: number; pts: P2[]; closed: boolean }

/**
 * A pass cut down to the stretches where stock remains under the cutter. Each stretch starts a little before the stock, where
 * the cutter is in the air (nothing above the level within its reach), so it can go down there; a pass that has no such place
 * is kept whole.
 */
function restPieces(pass: Pass, rest: RestStock, r: number, z: number): Pass[] {
  // Points along the pass at most 0.5 mm apart
  const sp: P2[] = [pass.pts[0]]
  for (let i = 1; i < pass.pts.length; i++) {
    const a = pass.pts[i - 1], b = pass.pts[i]
    const n = Math.max(1, Math.ceil(dist(a, b) / 0.5))
    for (let k = 1; k <= n; k++) sp.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n])
  }
  const need = sp.map(p => rest.remains(p[0], p[1], r - 0.05, z))
  if (need.every(Boolean)) return [pass]
  if (!need.some(Boolean)) return []
  const air = sp.map(p => !rest.remains(p[0], p[1], r + 0.1, z))
  let seq = sp, flags = need, free = air
  if (pass.closed) {
    // A ring: start it where the cutter is in the air, so no stretch runs over the start
    const start = air.findIndex(Boolean)
    if (start < 0) return [pass]
    const rot = <T>(a: T[]) => [...a.slice(start, -1), ...a.slice(0, start), a[start]]
    seq = rot(sp); flags = rot(need); free = rot(air)
  }
  const out: Pass[] = []
  for (let i = 0; i < seq.length;) {
    if (!flags[i]) { i++; continue }
    let e = i
    while (e + 1 < seq.length && flags[e + 1]) e++
    // Back up to a place in the air; on to one point past the stock
    let s0 = i - 1
    while (s0 > 0 && !free[s0]) s0--
    if (s0 < 0 || !free[s0]) return [pass]
    const e0 = Math.min(seq.length - 1, e + 1)
    out.push({ j: pass.j, pts: seq.slice(s0, e0 + 1), closed: false })
    i = e + 1
  }
  return out.filter(o => o.pts.length >= 2)
}

/* ── The program ──────────────────────────────────────────────────────────────────────────────────────── */

const CHECK_STEP = 0.4
/** Most levels one program may have */
const MAX_LEVELS = 400

export function roughing(mesh: Mesh, frame: MachFrame, name: string, s: RoughSettings, rest?: RestStock): RoughResult {
  const tris = toMachining(mesh, frame, s.side)
  if (tris.length < 9) throw new Error('The model has no triangles to rough.')
  const r = s.tool.dia / 2
  const a = s.axialAllowance, ar = s.radialAllowance
  if (s.tool.cornerRadius > r + 1e-9) throw new Error('The corner radius cannot be more than half the cutter diameter.')

  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let i = 0; i < tris.length; i += 3) {
    minX = Math.min(minX, tris[i]); maxX = Math.max(maxX, tris[i])
    minY = Math.min(minY, tris[i + 1]); maxY = Math.max(maxY, tris[i + 1])
    minZ = Math.min(minZ, tris[i + 2]); maxZ = Math.max(maxZ, tris[i + 2])
  }
  // The top of the part is Z0 for a model with a frame; for an STL, lift it to Z0 here
  const lift = -maxZ
  if (Math.abs(lift) > 1e-9) for (let i = 2; i < tris.length; i += 3) tris[i] += lift
  minZ += lift; maxZ += lift
  const m = s.stockMargin
  // The stock drawn in the model editor (its box as seen from this side) replaces the part's box plus the margin
  const stock: [number, number, number, number] = s.stockBox ?? [minX - m, minY - m, maxX + m, maxY + m]
  const floorZ = minZ + a
  const depth = -floorZ
  if (depth <= 0.01) throw new Error('The part is too shallow to rough with this axial allowance.')
  // Heights where a flat face lies (and which of them face up): the sections just above and below them differ, and
  // a level of its own is put just over each floor, so the layer above a floor is cut right down to its allowance
  const flatZ = new Set<number>(), floors = new Set<number>()
  for (let i = 0; i < tris.length; i += 9) {
    if (Math.abs(tris[i + 2] - tris[i + 5]) < 1e-7 && Math.abs(tris[i + 2] - tris[i + 8]) < 1e-7) {
      const zf = Math.round(tris[i + 2] * 1e4) / 1e4
      flatZ.add(zf)
      const up = (tris[i + 3] - tris[i]) * (tris[i + 7] - tris[i + 1]) - (tris[i + 4] - tris[i + 1]) * (tris[i + 6] - tris[i])
      if (up > 0) floors.add(zf)
    }
  }
  const regular = Math.ceil(depth / s.stepDown - 1e-9)
  if (regular > MAX_LEVELS) throw new Error(`That is ${regular} levels. Use a bigger step-down (at most ${MAX_LEVELS} levels).`)
  const wanted = [...Array.from({ length: regular }, (_, k) => Math.max(floorZ, -s.stepDown * (k + 1)))]
  if (floors.size <= 60) for (const c of floors) if (c + a < -0.01 && c + a > floorZ + 0.01) wanted.push(c + a)
  const levels: number[] = []
  for (const zz of wanted.sort((p, q) => q - p)) if (!levels.length || levels[levels.length - 1] - zz > 0.02) levels.push(zz)
  if (levels.length > MAX_LEVELS) throw new Error(`That is ${levels.length} levels. Use a bigger step-down (at most ${MAX_LEVELS} levels).`)

  // The grid covers the cutter's whole reach: the stock plus the cutter and a little more
  const pad = r + 3
  const gw = stock[2] - stock[0] + 2 * pad, gh = stock[3] - stock[1] + 2 * pad
  const h = Math.max(Math.min(0.6, r / 6), 0.2, Math.sqrt(gw * gh / 160_000))
  const grid = new Grid(stock[0] - pad, stock[1] - pad, h, gw, gh)
  const clipBox: [number, number, number, number] = [stock[0] - r - 1, stock[1] - r - 1, stock[2] + r + 1, stock[3] + r + 1]

  const critical = flatZ.size <= 400 ? [...flatZ].sort((p, q) => q - p) : []
  const sampleStep = Math.max(0.1, Math.min(s.stepDown / 2, 1))
  const EPS = 5e-5
  const sampleTop = (zLevel: number) => zLevel - a + EPS
  // Section heights are added from the top down: each level takes in the heights between the last one and its own
  const known = new Set<string>()
  const wall: number[] = []
  let sampledTo = 0
  const addSections = (downTo: number) => {
    const zs = [downTo]
    for (let z = sampledTo - sampleStep; z > downTo; z -= sampleStep) zs.push(z)
    for (const c of critical) if (c <= sampledTo + 1e-9 && c >= downTo - 2e-3) zs.push(c + 2e-3, c - 2e-3)
    for (const z of zs) {
      if (z > sampledTo + 1e-9 || z < downTo - 1e-9) continue
      const segs = sectionAt(tris, z + 1.2345678e-7)
      if (!segs.length) continue
      grid.add(segs)
      for (let k = 0; k < segs.length; k += 4) {
        const key = [segs[k], segs[k + 1], segs[k + 2], segs[k + 3]].map(v => Math.round(v * 1e3)).join(',')
        if (known.has(key)) continue
        known.add(key)
        wall.push(segs[k], segs[k + 1], segs[k + 2], segs[k + 3])
      }
    }
    sampledTo = downTo
  }

  const fanuc = s.dialect === 'FANUC'
  const note = (text: string) => fanuc ? `(${text.replace(/[()]/g, ' ')})` : `; ${text}`
  const clean = name.replace(/[^A-Za-z0-9 ._-]/g, ' ').slice(0, 40).toUpperCase()
  const t = s.tool.toolNo
  const rpm = s.rpm ?? Math.round(Math.min(6000, 1000 * s.cuttingSpeed / (Math.PI * s.tool.dia)))
  const feed = s.feed ?? Math.max(1, Math.round(rpm * s.flutes * s.feedPerTooth))
  const plunge = Math.max(1, Math.round(feed / 2))
  const safe = s.safeZ
  const notes: string[] = []
  const code: string[] = fanuc ? ['%', `O${String(s.programNo).padStart(4, '0')} (${clean} - 3D ROUGHING BY Z LEVEL)`] : [`; ${clean} - 3D ROUGHING BY Z LEVEL`]
  code.push(note(`X0 Y0 = PART ${s.side === 'A' ? 'AXIS' : 'AXIS, SIDE B TURNED OVER'}, Z0 = TOP OF THE PART. STOCK = OUTLINE BOX + ${num(m)} ALL ROUND, TOP AT Z0`))
  code.push(fanuc ? 'G21 G17 G40 G49 G80 G90 G94' : 'G71 G17 G40 G90 G94')
  const title = `END MILL ${num(s.tool.dia)}${s.tool.cornerRadius > 0 ? ` R${num(s.tool.cornerRadius)}` : ''}`
  code.push(note(`T${t} = ${title}`), fanuc ? `T${t} M06` : `T${t} M6`)
  if (fanuc) code.push(`G${s.workOffset ?? 54} G00 X0. Y0.`, `S${rpm} M03`, `G43 Z${num(safe)} H${t} M08`)
  else code.push(`S${rpm} M3`, `G${s.workOffset ?? 54} G0 X0. Y0.`, `Z${num(safe)} D1 M8`)

  let at: P2 = [0, 0], z = safe
  let minutes = 0, cutLength = 0, passes = 0, uncut = 0, points = 0, minGap = Infinity
  const paths: { z: number; pts: P2[] }[] = []
  const rapid = (p: P2) => { code.push(`G00 X${num(p[0])} Y${num(p[1])}`); minutes += dist(at, p) / 8000; at = p }
  const down = (to: number, f: number) => { code.push(`G01 Z${num(to)} F${f}`); minutes += Math.abs(to - z) / f; z = to }
  const lineTo = (p: P2) => {
    code.push(`G01 X${num(p[0])} Y${num(p[1])} F${feed}`)
    const l = dist(at, p)
    minutes += l / feed; cutLength += l; at = p
  }

  const step = s.stepDown
  const d0 = r + ar + 0.012
  const tolS = 0.01
  const sw = s.stepOver * s.tool.dia
  const failures: string[] = []
  const cuts: { z: number; pts: P2[] }[] = []
  let restKept = 0, restSkipped = 0
  const length = (pts: P2[]) => pts.reduce((sum, p, i) => (i ? sum + dist(pts[i - 1], p) : 0), 0)

  for (const [li, zl] of levels.entries()) {
    const top = li === 0 ? 0 : levels[li - 1]
    addSections(sampleTop(zl))
    grid.solve()
    const walls = new Walls(wall, Math.max(2, r))
    // How far from the walls the stock reaches here: loops are needed up to there
    let reach = 0
    for (let j = 0; j < grid.ny; j++) {
      for (let i = 0; i < grid.nx; i++) {
        const [x, y] = grid.at(i, j)
        if (x < stock[0] || x > stock[2] || y < stock[1] || y > stock[3]) continue
        reach = Math.max(reach, grid.f[i + j * grid.nx])
      }
    }
    const loops = Math.max(0, Math.ceil((reach - r - d0) / sw - 1e-9))
    const todo: Pass[] = []
    for (let k = 0; k <= loops; k++) {
      const level = d0 + k * sw
      if (level > reach + 1e-6) break
      for (const c of contours(grid, level)) {
        if (c.pts.length < 3) continue
        const fixed = simplify(exactContour(c.pts, level, walls, 1.5 / grid.h, tolS * 0.8), 0.002)
        const closed = c.closed
        const inBox = fixed.every(p => p[0] >= clipBox[0] && p[0] <= clipBox[2] && p[1] >= clipBox[1] && p[1] <= clipBox[3])
        if (closed && inBox) { todo.push({ j: k, pts: fixed, closed: true }); continue }
        let line = fixed
        if (closed) {
          // Start a ring that leaves the box at a point outside it, so every run begins on the box edge
          const out = fixed.findIndex(p => p[0] < clipBox[0] || p[0] > clipBox[2] || p[1] < clipBox[1] || p[1] > clipBox[3])
          if (out > 0) line = [...fixed.slice(out, -1), ...fixed.slice(0, out + 1)]
        }
        for (const run of clipToBox(line, clipBox)) if (run.length >= 2 && run.reduce((l, p, i) => i ? l + dist(run[i - 1], p) : 0, 0) > 0.3) todo.push({ j: k, pts: run, closed: false })
      }
    }
    if (rest) {
      // Rest roughing: keep only the stretches where stock remains under this cutter, starting each where the cutter is in the air
      const kept: Pass[] = []
      for (const pass of todo) {
        const pieces = restPieces(pass, rest, r, zl)
        const before = length(pass.pts), after = pieces.reduce((sum, q) => sum + length(q.pts), 0)
        restKept += after; restSkipped += Math.max(0, before - after)
        kept.push(...pieces)
      }
      todo.length = 0
      todo.push(...kept)
    }
    if (!todo.length) continue
    // Largest distance from the part first, then the next ring in; the nearest start first within a ring
    todo.sort((p, q) => q.j - p.j)
    const ordered: Pass[] = []
    let here: P2 = at
    for (let k = 0; k < todo.length;) {
      let e = k
      while (e < todo.length && todo[e].j === todo[k].j) e++
      const group = todo.slice(k, e)
      while (group.length) {
        let best = 0
        for (let i = 1; i < group.length; i++) if (dist(here, group[i].pts[0]) < dist(here, group[best].pts[0])) best = i
        const [p] = group.splice(best, 1)
        ordered.push(p)
        here = p.pts[p.pts.length - 1]
      }
      k = e
    }

    const slab = new Slab(tris, zl - a + 1e-5, 1e9)
    const holder = s.tool.holderDia ? new Slab(tris, zl + s.tool.stickOut, 1e9) : null
    const levelPts: P2[] = []
    const verify = (px: number, py: number, pz: number) => {
      points++
      const g = slab.gap(px, py, r + 5) - r
      if (g < minGap) minGap = g
      if (g < -1e-6) failures.push(`the cutter would touch the model at X${num(px)} Y${num(py)} Z${num(pz)}`)
      if (holder && s.tool.holderDia) {
        const hg = holder.gap(px, py, s.tool.holderDia / 2 + 5) - s.tool.holderDia / 2
        if (hg < -1e-6) failures.push(`the holder (Ø${num(s.tool.holderDia)}) would touch the model at X${num(px)} Y${num(py)} with the tool tip at Z${num(zl)}. Use a longer tool or a smaller holder`)
      }
    }
    const sample = (from: P2, to: P2, zz: number) => {
      const n = Math.max(1, Math.ceil(dist(from, to) / CHECK_STEP))
      for (let k = 0; k <= n; k++) verify(from[0] + (to[0] - from[0]) * k / n, from[1] + (to[1] - from[1]) * k / n, zz)
    }

    for (const pass of ordered) {
      const start = pass.pts[0]
      let ramp: { c: P2; rho: number; turns: number } | null = null
      if (pass.closed) {
        // Helical entry: a circle through the start that leaves the part's side of the ring clear
        const n = walls.nearest(start[0], start[1], d0 + sw * (pass.j + 2) + 5)
        const out: P2 = n && n.d > 1e-9 ? [(start[0] - n.q[0]) / n.d, (start[1] - n.q[1]) / n.d] : [1, 0]
        const need = r + ar
        for (const rho of [0.6 * r, 0.45 * r, 0.3 * r, 0.2 * r]) {
          const c: P2 = [start[0] + out[0] * rho, start[1] + out[1] * rho]
          let ok = true
          for (let k = 0; k < 36 && ok; k++) {
            const ang = k * Math.PI / 18
            const px = c[0] + rho * Math.cos(ang), py = c[1] + rho * Math.sin(ang)
            const w = walls.nearest(px, py, need + 1)
            if (w && w.d < need - 1e-6) ok = false
          }
          if (!ok) continue
          const perTurn = 2 * Math.PI * rho * Math.tan(s.rampAngle * Math.PI / 180)
          ramp = { c, rho, turns: Math.max(1, Math.ceil((top - zl) / perTurn)) }
          break
        }
        if (!ramp) { uncut++; continue }
      }

      code.push(`G00 Z${num(safe)}`)
      z = safe
      if (ramp) {
        // Down to 1 mm over the layer's top (everything above it is already cut), then round and down
        rapid(start)
        code.push(`G00 Z${num(top + 1)}`)
        minutes += (safe - top - 1) / 8000
        z = top + 1
        down(top, plunge)
        for (let k = 1; k <= ramp.turns; k++) {
          const zk = top - (top - zl) * k / ramp.turns
          code.push(`G03 X${num(start[0])} Y${num(start[1])} Z${num(zk)} I${num(ramp.c[0] - start[0])} J${num(ramp.c[1] - start[1])} F${plunge}`)
          const len = 2 * Math.PI * ramp.rho
          minutes += len / plunge
          cutLength += len
          for (let q = 0; q < 36; q++) {
            const ang = Math.atan2(start[1] - ramp.c[1], start[0] - ramp.c[0]) + (q / 36) * 2 * Math.PI
            verify(ramp.c[0] + ramp.rho * Math.cos(ang), ramp.c[1] + ramp.rho * Math.sin(ang), top - (top - zl) * (k - 1 + q / 36) / ramp.turns)
          }
        }
        z = zl
        // One full circle at the bottom, so the floor under the ramp is clean
        code.push(`G03 X${num(start[0])} Y${num(start[1])} I${num(ramp.c[0] - start[0])} J${num(ramp.c[1] - start[1])} F${feed}`)
        minutes += 2 * Math.PI * ramp.rho / feed
        at = start
      } else {
        rapid(start)
        code.push(`G00 Z${num(top + 1)}`)
        minutes += (safe - top - 1) / 8000
        z = top + 1
        down(zl, plunge)
        verify(start[0], start[1], zl)
      }
      // Along the pass
      for (let k = 1; k < pass.pts.length; k++) {
        sample(pass.pts[k - 1], pass.pts[k], zl)
        lineTo(pass.pts[k])
      }
      levelPts.push(...pass.pts)
      cuts.push({ z: zl, pts: pass.pts })
      rest?.cut(pass.pts, zl, r)
      passes++
    }
    code.push(`G00 Z${num(safe)}`)
    z = safe
    if (levelPts.length) paths.push({ z: zl, pts: levelPts })
    if (failures.length) {
      throw new Error(`Refused: ${failures[0]}. The roughing is not written because the cutter cannot be kept clear of the model here. Try a bigger allowance, a smaller cutter, or a shorter step-down.`)
    }
  }

  code.push('M09', 'M05', ...(fanuc ? ['G91 G28 Z0.', 'G90', 'M30', '%'] : ['M30']))
  if (uncut) notes.push(`${uncut} ring(s) are NOT cut: there is no room for the helical entry (small pockets and the middle of large ones). Pre-drill them or open them with another tool.`)
  notes.push(
    'Cuts only what a flat end mill can reach from above: under an overhang the stock stays. A bull-nose cutter is treated as a flat one of the same diameter.',
    `Left on: ${num(ar)} mm on the walls, ${num(a)} mm above floors. ${s.stockBox
      ? `The stock is the box of the stock drawn in the model editor (${stock.map(num).join(', ')} as X0 Y0 X1 Y1), top at the top of the part: face the top first if the real stock is higher.`
      : `The stock is taken as the model's outline box plus ${num(m)} mm, top at the top of the part: face the top first if the real stock is higher.`}`,
    `Every cutting move was measured against the model's triangles: the smallest gap between the cutter and the model is ${num(minGap)} mm. The model's surface is made of flat triangles; curved faces lie up to about 0.1 mm inside the true surface, which the allowance must cover.`,
    'Every program must be checked on the control\'s graphics and dry run before cutting.',
  )
  return {
    code: code.join('\n'), minutes: Math.round((minutes + 0.3) * 100) / 100, levels: levels.length, passes, cutLength: Math.round(cutLength),
    notes, paths, checked: { points, minGap: Math.round(minGap * 1000) / 1000 }, floorZ, cuts, stock,
    ...(rest && { rest: { kept: Math.round(restKept), skipped: Math.round(restSkipped) } }),
  }
}
