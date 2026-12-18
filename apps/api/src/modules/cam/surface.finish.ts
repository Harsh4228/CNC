// 3D finishing of a model with a ball-nose or bull-nose end mill, on any closed mesh (a STEP model through mesh.ts, or an STL):
//  - Z-LEVEL (waterline) finishing for the STEEP parts of the model: the tool goes round the model at a fixed height, one layer
//    at a time, touching the surface;
//  - SCALLOP (parallel raster) finishing for the SHALLOW parts: straight passes side by side, the tool following the surface, with
//    the distance between passes worked out from the cusp (scallop) height the person wants.
// The model is split into steep and shallow where its slope crosses a threshold angle given by the person.
//
// How it works, and how it stays safe:
//  - The tool is a surface of revolution: a flat bottom (bull-nose) or a point (ball) and a rounded corner, grown by the amount to
//    leave on (stock to leave) all round. Its profile pf(rho) is the height of its surface above its tip at distance rho.
//  - Planning uses a height field of the model (the highest point of the mesh in every small cell). The lowest height the tip may have
//    at a place (the "drop") is max over the cells within reach of (cell height - pf(distance to the cell)). Using the highest point of a cell and the
//    nearest point of it makes this never lower than the truth, so the plan is on the safe side. A contour of the drop at a level is
//    the exact waterline at that level; a pass along a line follows the drop. Both are 3-axis: stock under an overhang is not reached.
//  - Then EVERY output point, and points between them, is checked against the REAL TRIANGLES by an exact method, not the height field:
//    for each triangle near the tool the highest value of (z - pf) over the triangle inside the tool's reach is found (the function
//    is concave on a flat triangle, so the maximum is at the one place where the slope matches the tool, or on an edge). A path that
//    is lower than that (by more than the path tolerance) at any checked point is REFUSED, not written. The holder is checked against
//    the height field the same way.
// Not proven on a machine. Steep and shallow are told apart by the slope of the height field; a tool that cannot reach (a
// small ball in a deep narrow slot) gives short passes, and rest material under overhangs is left.
import type { Mesh } from './mesh'
import type { P2 } from './pockets'
import type { V } from './step'
import { Grid, type MachFrame, contours, toMachining } from './surface'

export interface FinishTool {
  toolNo: number
  dia: number
  /** Corner radius: half the diameter is a ball nose; between 0 (not allowed) and that is a bull nose */
  cornerRadius: number
  stickOut: number
  holderDia?: number
}

export type FinishStrategy = 'BOTH' | 'ZLEVEL' | 'SCALLOP'

export interface FinishSettings {
  dialect: 'FANUC' | 'SIEMENS'
  workOffset?: number
  programNo: number
  tool: FinishTool
  strategy: FinishStrategy
  /** Slope (degrees from flat) from which a part of the model counts as steep */
  slopeAngle: number
  /** Z-level: depth of each layer, mm */
  stepDown: number
  /** Raster: the cusp height left between two passes, mm */
  scallop: number
  /** Raster direction, degrees from X */
  rasterAngle: number
  /** Material left on the model (normal to the surface), mm; 0 = to size */
  stockToLeave: number
  /** How far a straight chord of the path may lie off the exact path, mm */
  tolerance: number
  /** Rapid height above the top of the part */
  safeZ: number
  cuttingSpeed: number
  feedPerTooth: number
  flutes: number
  rpm?: number
  feed?: number
  side: 'A' | 'B'
}

export interface FinishPath { kind: 'Z' | 'R'; z: number; pts: V[] }

export interface FinishResult {
  code: string
  minutes: number
  /** Z levels made, and raster passes */
  levels: number
  rasterPasses: number
  cutLength: number
  notes: string[]
  paths: FinishPath[]
  /** The points measured against the real triangles, and the smallest gap between the tool and the (grown) model; negative = into it */
  checked: { points: number; minGap: number }
  /** Share of the model's footprint that is steep / shallow, % */
  steepShare: number
  /** The step between raster passes in plan, mm (0 when there are none) */
  stepOver: number
}

const num = (n: number) => {
  const s = (Math.round(n * 1000) / 1000 || 0).toFixed(3).replace(/0+$/, '')
  return s === '-0.' ? '0.' : s
}

/* ── The tool ──────────────────────────────────────────────────────────────────────────────────────────── */

interface Profile { a: number; rc: number; L: number; reach: number; at: (rho: number) => number }

/** Height of the tool's surface above its tip at distance rho, grown by `leave`; Infinity beyond its reach */
export function toolProfile(dia: number, cornerRadius: number, leave: number): Profile {
  const r = dia / 2, rc = cornerRadius, a = r - rc, L = leave, Rm = rc + L, reach = r + L
  return {
    a, rc, L, reach,
    at: (rho: number) => (rho <= a ? -L : rho > reach ? Infinity : rc - Math.sqrt(Math.max(0, Rm * Rm - (rho - a) * (rho - a)))),
  }
}

/* ── The height field ──────────────────────────────────────────────────────────────────────────────────── */

const BLOCK = 8

class HeightField {
  readonly nx: number
  readonly ny: number
  readonly H: Float32Array
  readonly slope: Float32Array
  private readonly bnx: number
  private readonly bny: number
  private readonly bmax: Float32Array
  /** The cell that gave the last drop */
  lastCell = -1
  readonly minH: number

  /** Lowest value any neighbour of a cell takes (the floor under a wall, or the cell itself) */
  readonly low: Float32Array

  constructor(tris: number[], readonly h: number, readonly x0: number, readonly y0: number, w: number, hh: number, floor: number) {
    this.nx = Math.ceil(w / h) + 1
    this.ny = Math.ceil(hh / h) + 1
    const n = this.nx * this.ny
    this.H = new Float32Array(n).fill(NaN)
    this.slope = new Float32Array(n)
    this.low = new Float32Array(n)
    for (let i = 0; i < tris.length; i += 9) this.raster(tris, i)
    this.bnx = Math.ceil(this.nx / BLOCK)
    this.bny = Math.ceil(this.ny / BLOCK)
    this.bmax = new Float32Array(this.bnx * this.bny).fill(-Infinity)
    let lo = Infinity
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const v = this.H[i + j * this.nx]
        if (Number.isNaN(v)) continue
        lo = Math.min(lo, v)
        const b = (i >> 3) + (j >> 3) * this.bnx
        if (v > this.bmax[b]) this.bmax[b] = v
      }
    }
    this.minH = lo
    // Slope of every cell: the steepest rise to a neighbour that has surface
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const v = this.H[i + j * this.nx]
        if (Number.isNaN(v)) continue
        let best = 0, low = v
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            if (!di && !dj) continue
            const ii = i + di, jj = j + dj
            // Beside the model (or a hole) the wall goes down to the bottom of the part
            const o = ii < 0 || jj < 0 || ii >= this.nx || jj >= this.ny ? NaN : this.H[ii + jj * this.nx]
            const other = Number.isNaN(o) ? floor : o
            if (other < low) low = other
            best = Math.max(best, Math.abs(v - other) / (this.h * Math.hypot(di, dj)))
          }
        }
        this.slope[i + j * this.nx] = Math.atan(best)
        this.low[i + j * this.nx] = low
      }
    }
  }

  /** The highest point of the triangle over every cell it touches */
  private raster(t: number[], i: number) {
    const { h, x0, y0, nx, ny, H } = this
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = [t[i], t[i + 1], t[i + 2], t[i + 3], t[i + 4], t[i + 5], t[i + 6], t[i + 7], t[i + 8]]
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
    if (Math.abs(det) < 1e-12) return
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - x0) / h)), i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - x0) / h))
    const j0 = Math.max(0, Math.floor((Math.min(ay, by, cy) - y0) / h)), j1 = Math.min(ny - 1, Math.floor((Math.max(ay, by, cy) - y0) / h))
    const zAt = (x: number, y: number) => {
      const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det, l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det
      return l1 * az + l2 * bz + (1 - l1 - l2) * cz
    }
    const inside = (x: number, y: number) => {
      const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det, l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det
      return l1 >= -1e-9 && l2 >= -1e-9 && 1 - l1 - l2 >= -1e-9
    }
    for (let j = j0; j <= j1; j++) {
      for (let k = i0; k <= i1; k++) {
        const xa = x0 + k * h, xb = xa + h, ya = y0 + j * h, yb = ya + h
        let best: number
        if (inside(xa, ya) && inside(xb, ya) && inside(xa, yb) && inside(xb, yb)) best = Math.max(zAt(xa, ya), zAt(xb, ya), zAt(xa, yb), zAt(xb, yb))
        else {
          // The triangle cut to the cell: its highest corner
          let poly: V[] = [[ax, ay, az], [bx, by, bz], [cx, cy, cz]]
          for (const [axis, at, above] of [[0, xa, true], [0, xb, false], [1, ya, true], [1, yb, false]] as const) {
            const next: V[] = []
            for (let m = 0; m < poly.length; m++) {
              const p = poly[m], q = poly[(m + 1) % poly.length]
              const pin = above ? p[axis] >= at : p[axis] <= at, qin = above ? q[axis] >= at : q[axis] <= at
              if (pin) next.push(p)
              if (pin !== qin) {
                const s = (at - p[axis]) / (q[axis] - p[axis])
                next.push([p[0] + (q[0] - p[0]) * s, p[1] + (q[1] - p[1]) * s, p[2] + (q[2] - p[2]) * s])
              }
            }
            poly = next
            if (!poly.length) break
          }
          if (!poly.length) continue
          best = Math.max(...poly.map(p => p[2]))
        }
        const at = k + j * nx
        if (Number.isNaN(H[at]) || best > H[at]) H[at] = best
      }
    }
  }

  has(x: number, y: number) {
    const i = Math.floor((x - this.x0) / this.h), j = Math.floor((y - this.y0) / this.h)
    return i >= 0 && j >= 0 && i < this.nx && j < this.ny && !Number.isNaN(this.H[i + j * this.nx])
  }

  private rhoMin(x: number, y: number, i: number, j: number) {
    const xa = this.x0 + i * this.h, ya = this.y0 + j * this.h
    return Math.hypot(Math.max(xa - x, 0, x - xa - this.h), Math.max(ya - y, 0, y - ya - this.h))
  }

  /**
   * The lowest height of the tool tip at (x, y) that keeps the tool out of the model (safe side). -Infinity when no part of the
   * model is within reach. Sets `lastCell` to the cell that decides it.
   */
  drop(x: number, y: number, p: Profile): number {
    const { h, x0, y0, nx, ny } = this
    const R = p.reach
    const i0 = Math.max(0, Math.floor((x - R - x0) / h)), i1 = Math.min(nx - 1, Math.floor((x + R - x0) / h))
    const j0 = Math.max(0, Math.floor((y - R - y0) / h)), j1 = Math.min(ny - 1, Math.floor((y + R - y0) / h))
    this.lastCell = -1
    if (i1 < i0 || j1 < j0) return -Infinity
    const cand: { ub: number; bi: number; bj: number }[] = []
    for (let bj = j0 >> 3; bj <= j1 >> 3; bj++) {
      for (let bi = i0 >> 3; bi <= i1 >> 3; bi++) {
        const m = this.bmax[bi + bj * this.bnx]
        if (m === -Infinity) continue
        const xa = x0 + bi * BLOCK * h, ya = y0 + bj * BLOCK * h
        const rho = Math.hypot(Math.max(xa - x, 0, x - xa - BLOCK * h), Math.max(ya - y, 0, y - ya - BLOCK * h))
        if (rho > R) continue
        cand.push({ ub: m - p.at(rho), bi, bj })
      }
    }
    cand.sort((u, v) => v.ub - u.ub)
    let best = -Infinity
    for (const c of cand) {
      if (c.ub <= best) break
      for (let j = Math.max(j0, c.bj * BLOCK); j <= Math.min(j1, c.bj * BLOCK + BLOCK - 1); j++) {
        for (let i = Math.max(i0, c.bi * BLOCK); i <= Math.min(i1, c.bi * BLOCK + BLOCK - 1); i++) {
          const v = this.H[i + j * nx]
          if (Number.isNaN(v)) continue
          const rho = this.rhoMin(x, y, i, j)
          if (rho > R) continue
          const d = v - p.at(rho)
          if (d > best) { best = d; this.lastCell = i + j * nx }
        }
      }
    }
    return best
  }

  /** The highest cell within `rad` of (x, y) (the holder's check) */
  highest(x: number, y: number, rad: number): number {
    const { h, x0, y0, nx, ny } = this
    let best = -Infinity
    for (let j = Math.max(0, Math.floor((y - rad - y0) / h)); j <= Math.min(ny - 1, Math.floor((y + rad - y0) / h)); j++) {
      for (let i = Math.max(0, Math.floor((x - rad - x0) / h)); i <= Math.min(nx - 1, Math.floor((x + rad - x0) / h)); i++) {
        const v = this.H[i + j * nx]
        if (!Number.isNaN(v) && v > best && this.rhoMin(x, y, i, j) <= rad) best = v
      }
    }
    return best
  }
}

/* ── The exact drop against the real triangles ─────────────────────────────────────────────────────────── */

const GOLD = 0.6180339887498949

/** The highest value of g(l) on [lo, hi] for a concave g, by golden-section search */
function maxConcave(g: (l: number) => number, lo: number, hi: number): number {
  let a = lo, b = hi
  let c = b - GOLD * (b - a), d = a + GOLD * (b - a)
  let gc = g(c), gd = g(d)
  for (let k = 0; k < 26; k++) {
    if (gc < gd) { a = c; c = d; gc = gd; d = a + GOLD * (b - a); gd = g(d) }
    else { b = d; d = c; gd = gc; c = b - GOLD * (b - a); gc = g(c) }
  }
  return Math.max(gc, gd, g(lo), g(hi))
}

export class TriDrop {
  private readonly n: number
  private readonly bb: Float64Array
  private readonly zmax: Float64Array
  /** Slope of each triangle's plane (gx, gy); NaN for a vertical one */
  private readonly grad: Float64Array
  private readonly start: Int32Array
  private readonly items: Int32Array
  private readonly gx0: number
  private readonly gy0: number
  private readonly gnx: number
  private readonly gny: number
  private readonly stamp: Int32Array
  private tick = 0
  private candId: number[] = []
  private candUb: number[] = []

  constructor(private readonly t: number[], private readonly cell = 4) {
    const n = (this.n = t.length / 9)
    this.bb = new Float64Array(n * 4)
    this.zmax = new Float64Array(n)
    this.grad = new Float64Array(n * 2)
    this.stamp = new Int32Array(n)
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (let k = 0; k < n; k++) {
      const i = k * 9
      const lx = Math.min(t[i], t[i + 3], t[i + 6]), hx = Math.max(t[i], t[i + 3], t[i + 6])
      const ly = Math.min(t[i + 1], t[i + 4], t[i + 7]), hy = Math.max(t[i + 1], t[i + 4], t[i + 7])
      this.bb[4 * k] = lx; this.bb[4 * k + 1] = ly; this.bb[4 * k + 2] = hx; this.bb[4 * k + 3] = hy
      this.zmax[k] = Math.max(t[i + 2], t[i + 5], t[i + 8])
      const nx = (t[i + 4] - t[i + 1]) * (t[i + 8] - t[i + 2]) - (t[i + 5] - t[i + 2]) * (t[i + 7] - t[i + 1])
      const ny = (t[i + 5] - t[i + 2]) * (t[i + 6] - t[i]) - (t[i + 3] - t[i]) * (t[i + 8] - t[i + 2])
      const nz = (t[i + 3] - t[i]) * (t[i + 7] - t[i + 1]) - (t[i + 4] - t[i + 1]) * (t[i + 6] - t[i])
      const ok = Math.abs(nz) > 1e-9 * Math.hypot(nx, ny, nz)
      this.grad[2 * k] = ok ? -nx / nz : NaN
      this.grad[2 * k + 1] = ok ? -ny / nz : NaN
      x0 = Math.min(x0, lx); y0 = Math.min(y0, ly); x1 = Math.max(x1, hx); y1 = Math.max(y1, hy)
    }
    this.gx0 = x0; this.gy0 = y0
    this.gnx = Math.floor((x1 - x0) / cell) + 1; this.gny = Math.floor((y1 - y0) / cell) + 1
    // Cells to triangles, in two passes (count, then fill)
    const counts = new Int32Array(this.gnx * this.gny + 1)
    const range = (k: number) => [
      Math.floor((this.bb[4 * k] - x0) / cell), Math.floor((this.bb[4 * k + 2] - x0) / cell),
      Math.floor((this.bb[4 * k + 1] - y0) / cell), Math.floor((this.bb[4 * k + 3] - y0) / cell),
    ]
    for (let k = 0; k < n; k++) {
      const [a, b, c, d] = range(k)
      for (let cy = c; cy <= d; cy++) for (let cx = a; cx <= b; cx++) counts[cx + cy * this.gnx + 1]++
    }
    for (let c = 1; c < counts.length; c++) counts[c] += counts[c - 1]
    this.start = counts
    this.items = new Int32Array(counts[counts.length - 1])
    const fill = counts.slice(0, counts.length - 1)
    for (let k = 0; k < n; k++) {
      const [a, b, c, d] = range(k)
      for (let cy = c; cy <= d; cy++) for (let cx = a; cx <= b; cx++) this.items[fill[cx + cy * this.gnx]++] = k
    }
  }

  /** The exact drop at (x, y): the highest tip height the model's real triangles allow; -Infinity when nothing is within reach */
  drop(x: number, y: number, p: Profile): number {
    const R = p.reach, c = this.cell
    this.tick++
    const ids = this.candId, ubs = this.candUb
    ids.length = 0; ubs.length = 0
    const ca = Math.max(0, Math.floor((x - R - this.gx0) / c)), cb = Math.min(this.gnx - 1, Math.floor((x + R - this.gx0) / c))
    const cc = Math.max(0, Math.floor((y - R - this.gy0) / c)), cd = Math.min(this.gny - 1, Math.floor((y + R - this.gy0) / c))
    for (let cy = cc; cy <= cd; cy++) {
      for (let cx = ca; cx <= cb; cx++) {
        const cellNo = cx + cy * this.gnx
        for (let q = this.start[cellNo]; q < this.start[cellNo + 1]; q++) {
          const k = this.items[q]
          if (this.stamp[k] === this.tick) continue
          this.stamp[k] = this.tick
          const bx = Math.max(this.bb[4 * k] - x, 0, x - this.bb[4 * k + 2]), by = Math.max(this.bb[4 * k + 1] - y, 0, y - this.bb[4 * k + 3])
          if (bx * bx + by * by > R * R) continue
          const rho = this.distance(k * 9, x, y)
          if (rho > R) continue
          let ub = this.zmax[k] - p.at(rho)
          // A tighter bound from the face's slope: z(q) <= z(centre) + s rho for every point of its plane
          const gx = this.grad[2 * k]
          if (gx === gx) {
            const gy = this.grad[2 * k + 1], s = Math.hypot(gx, gy)
            const zc = this.t[k * 9 + 2] + gx * (x - this.t[k * 9]) + gy * (y - this.t[k * 9 + 1])
            const rs = p.a + (p.rc + p.L) * s / Math.sqrt(1 + s * s)
            const phi = rs >= rho ? s * rs - p.at(rs) : s * rho - p.at(rho)
            ub = Math.min(ub, zc + phi)
          }
          ids.push(k); ubs.push(ub)
        }
      }
    }
    let best = -Infinity
    for (let done = 0; done < ids.length; done++) {
      // The candidate with the highest bound first; stop when none can beat what was found
      let pick = -1, top = -Infinity
      for (let q = 0; q < ids.length; q++) if (ubs[q] > top) { top = ubs[q]; pick = q }
      if (pick < 0 || top <= best) break
      ubs[pick] = -Infinity
      best = Math.max(best, this.triMax(ids[pick] * 9, x, y, p))
    }
    return best
  }

  /** Distance in plan from (x, y) to triangle at i (0 inside it) */
  private distance(i: number, x: number, y: number): number {
    const t = this.t
    const x0 = t[i], y0 = t[i + 1], x1 = t[i + 3], y1 = t[i + 4], x2 = t[i + 6], y2 = t[i + 7]
    const d0 = (x1 - x0) * (y - y0) - (y1 - y0) * (x - x0), d1 = (x2 - x1) * (y - y1) - (y2 - y1) * (x - x1), d2 = (x0 - x2) * (y - y2) - (y0 - y2) * (x - x2)
    if ((d0 >= 0 && d1 >= 0 && d2 >= 0) || (d0 <= 0 && d1 <= 0 && d2 <= 0)) return 0
    let best = Infinity
    for (let e = 0; e < 3; e++) {
      const ax = t[i + 3 * e], ay = t[i + 3 * e + 1], bx = t[i + 3 * ((e + 1) % 3)], by = t[i + 3 * ((e + 1) % 3) + 1]
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy
      const s = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0
      const ex = x - ax - s * dx, ey = y - ay - s * dy
      best = Math.min(best, ex * ex + ey * ey)
    }
    return Math.sqrt(best)
  }

  private triMax(i: number, cx: number, cy: number, p: Profile): number {
    const t = this.t
    const reach2 = p.reach * p.reach
    let best = -Infinity
    const f = (qx: number, qy: number, qz: number) => {
      const rho = Math.sqrt((qx - cx) * (qx - cx) + (qy - cy) * (qy - cy))
      return rho > p.reach ? -Infinity : qz - p.at(rho)
    }
    // Inside the face: the one place where its slope matches the tool's
    const x0 = t[i], y0 = t[i + 1], z0 = t[i + 2], x1 = t[i + 3], y1 = t[i + 4], z1 = t[i + 5], x2 = t[i + 6], y2 = t[i + 7], z2 = t[i + 8]
    const nx = (y1 - y0) * (z2 - z0) - (z1 - z0) * (y2 - y0)
    const ny = (z1 - z0) * (x2 - x0) - (x1 - x0) * (z2 - z0)
    const nz = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0)
    if (Math.abs(nz) > 1e-9 * Math.hypot(nx, ny, nz)) {
      const gx = -nx / nz, gy = -ny / nz, s = Math.hypot(gx, gy)
      const det = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
      if (Math.abs(det) > 1e-14) {
        const inTri = (x: number, y: number) => {
          const l1 = ((y1 - y2) * (x - x2) + (x2 - x1) * (y - y2)) / det
          const l2 = ((y2 - y0) * (x - x2) + (x0 - x2) * (y - y2)) / det
          return l1 >= -1e-12 && l2 >= -1e-12 && 1 - l1 - l2 >= -1e-12
        }
        const zOf = (x: number, y: number) => z0 + gx * (x - x0) + gy * (y - y0)
        if (s < 1e-12) {
          if (inTri(cx, cy)) best = Math.max(best, zOf(cx, cy) - p.at(0))
        } else {
          const ux = gx / s, uy = gy / s
          const rho = p.a + (p.rc + p.L) * s / Math.sqrt(1 + s * s)
          if (inTri(cx + ux * rho, cy + uy * rho)) best = Math.max(best, zOf(cx + ux * rho, cy + uy * rho) - p.at(rho))
          if (inTri(cx + ux * p.reach, cy + uy * p.reach)) best = Math.max(best, zOf(cx + ux * p.reach, cy + uy * p.reach) - p.at(p.reach))
        }
      }
    }
    // The edges (clipped to the tool's reach): f is concave along each
    for (let e = 0; e < 3; e++) {
      const ia = i + 3 * e, ib = i + 3 * ((e + 1) % 3)
      const ax = t[ia], ay = t[ia + 1], az = t[ia + 2]
      const dx = t[ib] - ax, dy = t[ib + 1] - ay, dz = t[ib + 2] - az
      const a = dx * dx + dy * dy
      if (a < 1e-18) { best = Math.max(best, f(ax, ay, az), f(ax, ay, az + dz)); continue }
      // Skip an edge that cannot beat what is found
      const sNear = Math.max(0, Math.min(1, ((cx - ax) * dx + (cy - ay) * dy) / a))
      const eNear = Math.sqrt((ax + dx * sNear - cx) ** 2 + (ay + dy * sNear - cy) ** 2)
      if (eNear > p.reach || Math.max(az, az + dz) - p.at(eNear) <= best) continue
      const b = 2 * (dx * (ax - cx) + dy * (ay - cy)), c = (ax - cx) ** 2 + (ay - cy) ** 2 - reach2
      const disc = b * b - 4 * a * c
      if (disc < 0) continue
      const s = Math.sqrt(disc)
      const lo = Math.max(0, (-b - s) / (2 * a)), hi = Math.min(1, (-b + s) / (2 * a))
      if (hi < lo) continue
      best = Math.max(best, maxConcave(l => f(ax + dx * l, ay + dy * l, az + dz * l), lo, hi))
    }
    return best
  }
}

/* ── The program ───────────────────────────────────────────────────────────────────────────────────────── */

const MAX_LEVELS = 400
const MAX_POINTS = 600_000
const MAX_CELLS = 2_000_000
/** Time the exact fitting of the path may take, ms; past it the height-field plan stands (on the safe side) */
const EXACT_MS = 15_000

interface Run { pts: V[]; closed: boolean; kind: 'Z' | 'R'; level: number }

export function finishing(mesh: Mesh, frame: MachFrame, name: string, s: FinishSettings): FinishResult {
  const tris = toMachining(mesh, frame, s.side)
  if (tris.length < 9) throw new Error('The model has no triangles to finish.')
  const r = s.tool.dia / 2, rc = s.tool.cornerRadius
  if (!(rc > 0)) throw new Error('Finishing needs a ball-nose or bull-nose cutter: give the corner radius (half the diameter for a ball).')
  if (rc > r + 1e-9) throw new Error('The corner radius cannot be more than half the cutter diameter.')
  const L = s.stockToLeave
  const prof = toolProfile(s.tool.dia, rc, L)
  const tol = s.tolerance

  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let i = 0; i < tris.length; i += 3) {
    minX = Math.min(minX, tris[i]); maxX = Math.max(maxX, tris[i])
    minY = Math.min(minY, tris[i + 1]); maxY = Math.max(maxY, tris[i + 1])
    minZ = Math.min(minZ, tris[i + 2]); maxZ = Math.max(maxZ, tris[i + 2])
  }
  const lift = -maxZ
  if (Math.abs(lift) > 1e-9) for (let i = 2; i < tris.length; i += 3) tris[i] += lift
  minZ += lift; maxZ += lift

  const w = maxX - minX, hh = maxY - minY
  let h = Math.max(0.1, Math.min(0.3, rc / 8))
  while ((w / h + 2) * (hh / h + 2) > MAX_CELLS) h *= 1.25
  const hf = new HeightField(tris, h, minX - h, minY - h, w + 2 * h, hh + 2 * h, minZ)
  const exact = new TriDrop(tris)
  // The height field gives a plan that is never too low but up to a cell's rise too high; the exact drop (against the real
  // triangles) puts the path right on the surface. It costs more, so it is used up to a budget; past that the plan stands.
  const deadline = performance.now() + EXACT_MS
  let calls = 0, outOfTime = false
  const fine = (x: number, y: number) => {
    if (!outOfTime && (++calls & 63) === 0 && performance.now() > deadline) outOfTime = true
    return outOfTime ? hf.drop(x, y, prof) : exact.drop(x, y, prof)
  }

  const steepAt = (cell: number) => cell >= 0 && hf.slope[cell] >= (s.slopeAngle * Math.PI) / 180 - 1e-9
  const doZ = s.strategy !== 'SCALLOP', doR = s.strategy !== 'ZLEVEL'

  // Steep and shallow shares (of the cells that have surface)
  let cells = 0, steepCells = 0, steepLo = Infinity, steepHi = -Infinity, shallowMax = 0
  for (let k = 0; k < hf.H.length; k++) {
    if (Number.isNaN(hf.H[k])) continue
    cells++
    if (steepAt(k)) { steepCells++; steepLo = Math.min(steepLo, hf.low[k]); steepHi = Math.max(steepHi, hf.H[k]) }
    else shallowMax = Math.max(shallowMax, hf.slope[k])
  }
  const steepShare = cells ? Math.round((1000 * steepCells) / cells) / 10 : 0

  const link = L + 3
  const runs: Run[] = []
  const notes: string[] = []

  /**
   * The point where the real drop crosses `target`, looking from a safe point `lo` in direction `dir` (towards the model, a unit vector),
   * starting `from` mm away: step on until it is over, then halve.
   * Gives `lo` back when no crossing is found within a short way (the plan stays on the safe side).
   */
  const crossing = (lo: P2, dir: P2, from: number, target: number): P2 => {
    const len = from
    if (outOfTime) return lo
    const dx = dir[0], dy = dir[1]
    const pointAt = (m: number): P2 => [lo[0] + dx * m, lo[1] + dy * m]
    let m1 = len + 0.05
    const limit = len + 0.9
    while (m1 < limit && fine(...pointAt(m1)) <= target) m1 += 0.3
    if (!(fine(...pointAt(m1)) > target)) return lo
    let m0 = 0
    for (let k = 0; k < 9; k++) {
      const mid = (m0 + m1) / 2
      if (fine(...pointAt(mid)) > target) m1 = mid
      else m0 = mid
    }
    return pointAt(m0)
  }
  /** Between two points of a waterline, more points where the straight chord would go into the model by more than the tolerance allows */
  const mend = (a: P2, b: P2, target: number, depth: number): P2[] => {
    if (depth > 5 || outOfTime || Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.05) return []
    const mid: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    const over = fine(mid[0], mid[1]) - target
    if (!(over > tol * 0.4)) return []
    // Away from the model: the contour runs with the model on its left, so away is to the right of the chord; then in again to the crossing
    const cl = Math.hypot(b[0] - a[0], b[1] - a[1])
    const nx = (b[1] - a[1]) / cl, ny = -(b[0] - a[0]) / cl
    let out: P2 = mid
    for (let k = 1; k <= 24; k++) {
      out = [mid[0] + nx * 0.05 * k, mid[1] + ny * 0.05 * k]
      if (fine(out[0], out[1]) <= target) break
    }
    if (!(fine(out[0], out[1]) <= target)) return []
    const gl2 = Math.hypot(mid[0] - out[0], mid[1] - out[1])
    if (gl2 < 1e-9) return []
    const c = crossing(out, [(mid[0] - out[0]) / gl2, (mid[1] - out[1]) / gl2], gl2, target)
    if (Math.hypot(c[0] - mid[0], c[1] - mid[1]) > 1.5) return []
    return [...mend(a, c, target, depth + 1), c, ...mend(c, b, target, depth + 1)]
  }

  /* Z levels: the contour of the drop at each level */
  let levels = 0
  if (doZ && steepCells) {
    const gd = Math.max(h, Math.min(0.35, r / 4))
    const pad = prof.reach + 1
    const gw = w + 2 * pad, gh = hh + 2 * pad
    let g = gd
    while ((gw / g + 1) * (gh / g + 1) > 250_000) g *= 1.2
    const grid = new Grid(minX - pad, minY - pad, g, gw, gh)
    const floor = hf.minH - 10
    const steepNode = new Uint8Array(grid.nx * grid.ny)
    for (let j = 0; j < grid.ny; j++) {
      for (let i = 0; i < grid.nx; i++) {
        const [x, y] = grid.at(i, j)
        const d = hf.drop(x, y, prof)
        grid.f[i + j * grid.nx] = d === -Infinity ? floor : d
        if (d !== -Infinity && steepAt(hf.lastCell)) steepNode[i + j * grid.nx] = 1
      }
    }
    const depth = steepHi - steepLo
    const count = Math.ceil(depth / s.stepDown - 1e-9) + 1
    if (count > MAX_LEVELS) throw new Error(`That is ${count} levels. Use a bigger step-down (at most ${MAX_LEVELS} levels).`)
    const zs = Array.from({ length: count }, (_, k) => Math.max(steepLo, steepHi - k * s.stepDown))
    for (const zt of zs) {
      const target = zt - 0.002
      for (const c of contours(grid, target)) {
        if (c.pts.length < 3) continue
        const safe: V[] = []
        const steep: boolean[] = []
        for (const p of c.pts) {
          // The point lies on a grid edge: find the edge, then close in on the exact crossing by halving
          const fi = (p[0] - grid.x0) / g, fj = (p[1] - grid.y0) / g
          const onRow = Math.abs(fj - Math.round(fj)) < 1e-6
          const i0 = onRow ? Math.floor(fi) : Math.round(fi), j0 = onRow ? Math.round(fj) : Math.floor(fj)
          const A: P2 = grid.at(i0, j0), B: P2 = onRow ? grid.at(i0 + 1, j0) : grid.at(i0, j0 + 1)
          let lo: P2 = A, hi: P2 = B
          const dA = hf.drop(A[0], A[1], prof), dB = hf.drop(B[0], B[1], prof)
          if ((dA > target) === (dB > target)) continue
          if (dA > target) { lo = B; hi = A }   // lo is the safe end (drop at or below the level)
          for (let k = 0; k < 15; k++) {
            const m: P2 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2]
            if (hf.drop(m[0], m[1], prof) > target) hi = m
            else lo = m
          }
          hf.drop(hi[0], hi[1], prof)
          steep.push(steepAt(hf.lastCell))
          // Towards the model: up the slope of the drop on the grid (the contour is not along a grid line)
          const gi = Math.max(1, Math.min(grid.nx - 2, Math.round((lo[0] - grid.x0) / g))), gj = Math.max(1, Math.min(grid.ny - 2, Math.round((lo[1] - grid.y0) / g)))
          const gx = grid.f[gi + 1 + gj * grid.nx] - grid.f[gi - 1 + gj * grid.nx], gy = grid.f[gi + (gj + 1) * grid.nx] - grid.f[gi + (gj - 1) * grid.nx]
          const gn = Math.hypot(gx, gy)
          const toward: P2 = gn > 1e-9 ? [gx / gn, gy / gn] : [(hi[0] - lo[0]) / (Math.hypot(hi[0] - lo[0], hi[1] - lo[1]) || 1), (hi[1] - lo[1]) / (Math.hypot(hi[0] - lo[0], hi[1] - lo[1]) || 1)]
          const at = crossing(lo, toward, 0.05, target)
          safe.push([at[0], at[1], zt])
        }
        // More points where a chord would cut into the model; then keep the steep stretches (at least two points)
        for (let k = (c.closed ? safe.length : safe.length - 1) - 1; k >= 0; k--) {
          const nextK = (k + 1) % safe.length
          if (!steep[k] || !steep[nextK]) continue
          const extra = mend([safe[k][0], safe[k][1]], [safe[nextK][0], safe[nextK][1]], target, 0)
          if (!extra.length) continue
          safe.splice(k + 1, 0, ...extra.map((q): V => [q[0], q[1], zt]))
          steep.splice(k + 1, 0, ...extra.map(() => true))
        }
        let run: V[] = []
        const flush = () => { if (run.length >= 2) runs.push({ pts: run, closed: false, kind: 'Z', level: zt }); run = [] }
        const n = safe.length
        const allSteep = n > 0 && steep.every(Boolean)
        if (allSteep && c.closed && n >= 3) {
          const ring = Math.hypot(safe[0][0] - safe[n - 1][0], safe[0][1] - safe[n - 1][1]) < 1e-6 ? safe : [...safe, safe[0]]
          runs.push({ pts: ring, closed: true, kind: 'Z', level: zt })
          continue
        }
        for (let k = 0; k < n; k++) { if (steep[k]) run.push(safe[k]); else flush() }
        flush()
      }
      levels++
    }
  } else if (doZ) notes.push(`No part of the model is steeper than ${num(s.slopeAngle)}°, so there is no Z-level finishing.`)

  /* Raster: parallel lines over the shallow parts */
  let stepOver = 0, rasterPasses = 0
  if (doR) {
    const alphaMax = Math.min(s.strategy === 'BOTH' ? shallowMax : (s.slopeAngle * Math.PI) / 180, (s.slopeAngle * Math.PI) / 180)
    const hs = Math.min(s.scallop, rc * 0.99)
    const across = 2 * (prof.a + Math.sqrt(Math.max(0, 2 * rc * hs - hs * hs)))
    stepOver = Math.max(0.05, across * Math.cos(Math.min(alphaMax, (80 * Math.PI) / 180)))
    const th = (s.rasterAngle * Math.PI) / 180
    const ux = Math.cos(th), uy = Math.sin(th), vx = -Math.sin(th), vy = Math.cos(th)
    const corners: P2[] = [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]]
    const us = corners.map(c => c[0] * ux + c[1] * uy), vs = corners.map(c => c[0] * vx + c[1] * vy)
    const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs)
    const lines = Math.floor((v1 - v0) / stepOver) + 1
    if (lines > 4000) throw new Error(`That is ${lines} raster passes. Allow a taller scallop or a bigger cutter.`)
    const ds = Math.max(0.1, Math.min(0.25, tol * 20))
    let total = 0
    for (let ln = 0; ln < lines; ln++) {
      const v = Math.min(v1, v0 + ln * stepOver)
      const forward = ln % 2 === 0
      const raw: { p: V; ok: boolean }[] = []
      const n = Math.ceil((u1 - u0) / ds)
      for (let k = 0; k <= n; k++) {
        const u = forward ? u0 + k * ds : u1 - k * ds
        const x = u * ux + v * vx, y = u * uy + v * vy
        let ok = hf.has(x, y)
        let z = 0
        if (ok) {
          z = hf.drop(x, y, prof)
          if (z === -Infinity || (s.strategy === 'BOTH' && steepAt(hf.lastCell))) ok = false
          else {
            const f = fine(x, y)
            if (f !== -Infinity) z = Math.min(z, f)
          }
        }
        raw.push({ p: [x, y, z], ok })
      }
      total += raw.length
      if (total > MAX_POINTS) throw new Error('The raster has too many points. Allow a bigger tolerance or a taller scallop.')
      let cur: V[] = []
      const flush = () => {
        if (cur.length >= 3) runs.push({ pts: fitRun(cur, tol, fine), closed: false, kind: 'R', level: 0 })
        cur = []
      }
      for (const q of raw) { if (q.ok) cur.push(q.p); else flush() }
      flush()
    }
    rasterPasses = runs.filter(x => x.kind === 'R').length
  }

  /* Order: Z levels top down, then the raster lines in order */
  const zRuns = runs.filter(x => x.kind === 'Z').sort((p, q) => q.level - p.level)
  const ordered: Run[] = []
  let here: P2 = [0, 0]
  for (let k = 0; k < zRuns.length;) {
    let e = k
    while (e < zRuns.length && zRuns[e].level === zRuns[k].level) e++
    const group = zRuns.slice(k, e)
    while (group.length) {
      let best = 0
      for (let i = 1; i < group.length; i++) if (Math.hypot(group[i].pts[0][0] - here[0], group[i].pts[0][1] - here[1]) < Math.hypot(group[best].pts[0][0] - here[0], group[best].pts[0][1] - here[1])) best = i
      const [pick] = group.splice(best, 1)
      ordered.push(pick)
      here = [pick.pts[pick.pts.length - 1][0], pick.pts[pick.pts.length - 1][1]]
    }
    k = e
  }
  ordered.push(...runs.filter(x => x.kind === 'R'))

  /* The check against the real triangles (and the holder), at every vertex and between them */
  let points = 0, minGap = Infinity
  const failures: string[] = []
  const fine2 = (x: number, y: number) => exact.drop(x, y, prof)
  const verify = (x: number, y: number, z: number, vertex: boolean) => {
    points++
    const d = exact.drop(x, y, prof)
    let gap = d === -Infinity ? 10 : z - d
    // Between vertices the path may be off its exact line by the tolerance, in any direction: on a steep wall that is a step in
    // plan, not in height. The tool moved sideways by the tolerance must be clear.
    if (!vertex && gap < -tol) {
      for (let k = 0; k < 8 && gap < -tol; k++) {
        const e = fine2(x + tol * Math.cos(k * Math.PI / 4), y + tol * Math.sin(k * Math.PI / 4))
        if (e === -Infinity || z - e > gap) gap = e === -Infinity ? 10 : z - e
      }
    }
    if (gap < minGap) minGap = gap
    if (gap < -(vertex ? 1e-6 : tol) - 1e-9) failures.push(`the tool would cut into the model by ${num(-gap)} mm at X${num(x)} Y${num(y)} Z${num(z)}`)
    if (s.tool.holderDia) {
      const top = hf.highest(x, y, s.tool.holderDia / 2)
      if (top > z + s.tool.stickOut + 1e-6) failures.push(`the holder (Ø${num(s.tool.holderDia)}) would touch the model at X${num(x)} Y${num(y)} with the tool tip at Z${num(z)}. Use a longer tool or a smaller holder`)
    }
  }
  for (const run of ordered) {
    for (let k = 0; k < run.pts.length; k++) {
      const p = run.pts[k]
      verify(p[0], p[1], p[2], true)
      if (k + 1 < run.pts.length) {
        const q = run.pts[k + 1]
        const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.5))
        for (let m = 1; m < n; m++) verify(p[0] + (q[0] - p[0]) * m / n, p[1] + (q[1] - p[1]) * m / n, p[2] + (q[2] - p[2]) * m / n, false)
      }
      if (failures.length) break
    }
    if (failures.length) break
  }
  if (failures.length) throw new Error(`Refused: ${failures[0]}. The finishing is not written. Try a smaller step, a bigger tolerance, or a shorter tool holder.`)

  /* Code */
  const fanuc = s.dialect === 'FANUC'
  const note = (text: string) => fanuc ? `(${text.replace(/[()]/g, ' ')})` : `; ${text}`
  const clean = name.replace(/[^A-Za-z0-9 ._-]/g, ' ').slice(0, 40).toUpperCase()
  const t = s.tool.toolNo
  const rpm = s.rpm ?? Math.round(Math.min(8000, 1000 * s.cuttingSpeed / (Math.PI * s.tool.dia)))
  const feed = s.feed ?? Math.max(1, Math.round(rpm * s.flutes * s.feedPerTooth))
  const plunge = Math.max(1, Math.round(feed / 2))
  const code: string[] = fanuc ? ['%', `O${String(s.programNo).padStart(4, '0')} (${clean} - 3D FINISHING)`] : [`; ${clean} - 3D FINISHING`]
  code.push(note(`X0 Y0 = PART ${s.side === 'A' ? 'AXIS' : 'AXIS, SIDE B TURNED OVER'}, Z0 = TOP OF THE PART`))
  code.push(fanuc ? 'G21 G17 G40 G49 G80 G90 G94' : 'G71 G17 G40 G90 G94')
  code.push(note(`T${t} = ${rc >= r - 1e-9 ? 'BALL NOSE' : `BULL NOSE R${num(rc)}`} END MILL ${num(s.tool.dia)}`), fanuc ? `T${t} M06` : `T${t} M6`)
  if (fanuc) code.push(`G${s.workOffset ?? 54} G00 X0. Y0.`, `S${rpm} M03`, `G43 Z${num(s.safeZ)} H${t} M08`)
  else code.push(`S${rpm} M3`, `G${s.workOffset ?? 54} G0 X0. Y0.`, `Z${num(s.safeZ)} D1 M8`)

  let minutes = 0, cutLength = 0
  let at: V = [0, 0, s.safeZ]
  let lastKind = ''
  const paths: FinishPath[] = []
  for (const run of ordered) {
    if (run.kind !== lastKind) {
      code.push(note(run.kind === 'Z' ? `Z-LEVEL FINISHING OF THE STEEP PARTS (OVER ${num(s.slopeAngle)} DEG), STEP-DOWN ${num(s.stepDown)}` : `RASTER FINISHING OF THE SHALLOW PARTS, STEP ${num(stepOver)}, CUSP ${num(s.scallop)}`))
      lastKind = run.kind
    }
    const first = run.pts[0]
    code.push(`G00 Z${num(link)}`)
    code.push(`G00 X${num(first[0])} Y${num(first[1])}`)
    code.push(`G00 Z${num(first[2] + 1)}`)
    code.push(`G01 Z${num(first[2])} F${plunge}`)
    minutes += Math.hypot(first[0] - at[0], first[1] - at[1]) / 8000 + (link - first[2]) / 8000 + 1 / plunge
    for (let k = 1; k < run.pts.length; k++) {
      const p = run.pts[k], q = run.pts[k - 1]
      code.push(`G01 X${num(p[0])} Y${num(p[1])} Z${num(p[2])} F${feed}`)
      const l = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
      minutes += l / feed; cutLength += l
    }
    at = run.pts[run.pts.length - 1]
    paths.push({ kind: run.kind, z: run.level, pts: run.pts })
  }
  code.push(`G00 Z${num(s.safeZ)}`, 'M09', 'M05', ...(fanuc ? ['G91 G28 Z0.', 'G90', 'M30', '%'] : ['M30']))

  const bits = rc >= r - 1e-9 ? 'ball-nose' : 'bull-nose'
  if (outOfTime) notes.push('The exact fitting of the path took too long and was stopped part of the way: the rest of the path is planned from a height field of the model. It never cuts into the model but may stand a little (up to about 0.3 mm on slopes) above the surface.')
  notes.push(
    `${num(steepShare)} % of the model's footprint is steeper than ${num(s.slopeAngle)}° (finished by Z level), the rest by raster passes${doR ? ` ${num(stepOver)} mm apart for a cusp of ${num(s.scallop)} mm on flat and gently sloping faces (slopes up to ${num(Math.min(shallowMax * 180 / Math.PI, s.slopeAngle))}°; the cusp is taller across a steeper face)` : ''}.`,
    `${bits} cutter: every pass keeps the tool ${num(L)} mm off the model. Every point of every pass (${points} points, vertices and between them) was measured against the model's real triangles: the smallest gap between the tool and the model is ${num(minGap)} mm (negative would be a cut into it; between vertices up to the path tolerance ${num(tol)} mm is allowed).`,
    'Only what the tool can reach from above is finished (3 axes): stock under an overhang stays. Rough the part first; the finishing assumes the stock above the model is already gone. Speeds are not adjusted for the ball-nose effective diameter.',
    'Check this on the control\'s graphics and dry run before cutting. Not proven on a machine.',
  )
  return {
    code: code.join('\n'), minutes: Math.round((minutes + 0.3) * 100) / 100, levels, rasterPasses, cutLength: Math.round(cutLength), notes, paths,
    checked: { points, minGap: Math.round(minGap * 1000) / 1000 }, steepShare, stepOver: Math.round(stepOver * 1000) / 1000,
  }
}

/**
 * A run of points along one straight line, cut down to the fewest vertices that never lie lower than the path the tool
 * must follow (no cut into the model) and never more than `tol` above it; then every stretch is looked at again, finely.
 */
function fitRun(raw: V[], tol: number, drop: (x: number, y: number) => number): V[] {
  const keep = new Uint8Array(raw.length)
  keep[0] = keep[raw.length - 1] = 1
  const stack: [number, number][] = [[0, raw.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    let lowest = 0, lowAt = -1, highest = 0, highAt = -1
    for (let i = a + 1; i < b; i++) {
      const f = (i - a) / (b - a)
      const dev = raw[a][2] + (raw[b][2] - raw[a][2]) * f - raw[i][2]
      if (dev < lowest - 1e-12) { lowest = dev; lowAt = i }
      if (dev > highest) { highest = dev; highAt = i }
    }
    const at = lowAt >= 0 ? lowAt : highest > tol ? highAt : -1
    if (at >= 0) { keep[at] = 1; stack.push([a, at], [at, b]) }
  }
  let out = raw.filter((_, i) => keep[i])
  // Between the vertices the real surface may rise higher than the samples saw: add a vertex wherever the chord dips below it
  for (let guard = 0; guard < 6; guard++) {
    const next: V[] = [out[0]]
    let added = false
    for (let i = 1; i < out.length; i++) {
      const p = out[i - 1], q = out[i]
      const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.1))
      let worst = 0, worstAt: V | null = null
      for (let m = 1; m < n; m++) {
        const f = m / n, x = p[0] + (q[0] - p[0]) * f, y = p[1] + (q[1] - p[1]) * f, z = p[2] + (q[2] - p[2]) * f
        const d = drop(x, y)
        if (d - z > worst) { worst = d - z; worstAt = [x, y, d] }
      }
      if (worstAt) { next.push(worstAt); added = true }
      next.push(q)
    }
    out = next
    if (!added) break
  }
  return out
}

/**
 * Every point of a tool path against the real triangles (mesh in machining coordinates): the smallest gap between the tool tip and
 * the lowest height the model allows there (negative = into the model) and the first point that is more than `allow` into it.
 * Used by the finishing itself and by the tests.
 */
export function checkFinish(tris: number[], pts: V[], dia: number, cornerRadius: number, leave = 0, allow = 1e-6): { minGap: number; bad: V | null } {
  const exact = new TriDrop(tris)
  const prof = toolProfile(dia, cornerRadius, leave)
  let minGap = Infinity, bad: V | null = null
  for (const p of pts) {
    const d = exact.drop(p[0], p[1], prof)
    const gap = d === -Infinity ? Infinity : p[2] - d
    if (gap < minGap) minGap = gap
    if (gap < -allow && !bad) bad = p
  }
  return { minGap, bad }
}
