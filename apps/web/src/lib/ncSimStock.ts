// Material removal and clearance for the NC simulator: a voxel stock that the tool path cuts away, a simple chuck / vice
// and tool body (cutter, shank, holder) as boxes and cylinders, and tests of the path against them.
//
// Everything here works in the part's LOCAL frame: x = frame.u, y = frame.v, z = frame.d, origin frame.o. A lathe's axis
// is local z (x = y = 0). The numbers are assumptions the user can change; none of this knows the real machine.
import type { CamEditsView } from './api'
import { startAngle, type Mode, type Seg, type V3 } from './ncSim'
import type { Frame, RotaryAxis } from './ncSimWorld'
import { holderPoints } from './latheHolders'

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const r3 = (n: number) => Math.round(n * 1000) / 1000

export const toLocal = (p: V3, f: Frame): V3 => { const q = sub(p, f.o); return [dot(q, f.u), dot(q, f.v), dot(q, f.d)] }
export const fromLocal = (l: V3, f: Frame): V3 => [
  f.o[0] + f.u[0] * l[0] + f.v[0] * l[1] + f.d[0] * l[2],
  f.o[1] + f.u[1] * l[0] + f.v[1] * l[1] + f.d[1] * l[2],
  f.o[2] + f.u[2] * l[0] + f.v[2] * l[1] + f.d[2] * l[2],
]

/** The direction from the tool tip up the tool body (towards the spindle / holder), in local coordinates */
export function toolAxisLocal(mode: Mode, angle: number, rot: RotaryAxis): V3 {
  switch (mode) {
    case 'MILL_A': return [0, 0, 1]
    case 'MILL_B': return [0, 0, -1]
    case 'LATHE_A': case 'LATHE_B': return [1, 0, 0]
    case 'ROTARY': {
      const t = ((rot.reverse ? -(angle - rot.offset) : angle - rot.offset) * Math.PI) / 180
      return [Math.cos(t), Math.sin(t), 0]
    }
  }
}

// ── Tool body ───────────────────────────────────────────────────────────────
export interface ToolDims {
  /** Cutting part: diameter and flute length. On a lathe: the nose (a sphere), no length */
  cutDia: number; cutLen: number
  shankDia: number; shankLen: number
  holderDia: number; holderLen: number
  /** Taper of the holder's spindle end ("BT40", "HSK-A63"...): only the 3D drawing uses it (flange and taper above the holder); the check does not */
  holderTaper?: string | null
  /** A lathe insert: only the nose is modelled, plus the holder's outline when one is chosen (latheHolders.ts) */
  nose?: boolean
  lathe?: { outline: [number, number][]; backZ: 1 | -1 }
}
export type BodyPart = 'cut' | 'shank' | 'holder'
export interface BodyPoint { p: V3; r: number; part: BodyPart; h: number }

/** The cutter diameter a tool's label says ("D10", "Ø6.5", "10 MM"), if any */
export function diameterFromLabel(label: string): number | null {
  const m = /(?:\bD|Ø|DIA\.?\s*)\s*(\d+(?:\.\d+)?)/i.exec(label) ?? /(\d+(?:\.\d+)?)\s*MM\b/i.exec(label)
  const v = m ? Number(m[1]) : NaN
  return Number.isFinite(v) && v >= 0.3 && v <= 250 ? v : null
}

/** Points along the tool axis from the tip, with the radius of the body there. Starts a little off the tip. */
export function bodyPoints(tip: V3, axis: V3, t: ToolDims, eps = 0.05): BodyPoint[] {
  const out: BodyPoint[] = []
  const at = (h: number): V3 => [tip[0] + axis[0] * h, tip[1] + axis[1] * h, tip[2] + axis[2] * h]
  if (t.nose) {
    const nose: BodyPoint = { p: tip, r: t.cutDia / 2, part: 'cut', h: 0 }
    if (!t.lathe) return [nose]
    // The holder: points of its half-section outline behind the nose (`h` is the distance from the nose, > 0 so the part check looks at them)
    const pts = holderPoints(tip, t.lathe, Math.max(3, eps * 3))
    return [nose, ...pts.map((p): BodyPoint => ({ p, r: 0.3, part: 'holder', h: Math.max(Math.hypot(p[0] - tip[0], p[2] - tip[2]), 0.1) }))]
  }
  const parts: [BodyPart, number, number, number][] = [
    ['cut', 0, Math.max(t.cutLen, 0), t.cutDia / 2],
    ['shank', t.cutLen, t.cutLen + Math.max(t.shankLen, 0), t.shankDia / 2],
    ['holder', t.cutLen + t.shankLen, t.cutLen + t.shankLen + Math.max(t.holderLen, 0), t.holderDia / 2],
  ]
  for (const [part, h0, h1, r] of parts) {
    if (h1 - h0 <= 1e-9 || r <= 0) continue
    const step = Math.min(Math.max(r, 1), 6)
    const n = Math.max(1, Math.ceil((h1 - h0) / step))
    for (let k = 0; k <= n; k++) {
      const h = h0 + (h1 - h0) * k / n
      if (h < eps) continue
      out.push({ p: at(h), r, part, h })
    }
  }
  if (!out.length) out.push({ p: tip, r: t.cutDia / 2, part: 'cut', h: 0 })
  return out
}

// ── Fixtures ────────────────────────────────────────────────────────────────
export type Fixture =
  | { name: string; kind: 'box'; lo: V3; hi: V3 }
  | { name: string; kind: 'cyl'; r: number; z0: number; z1: number; /** Centre across the axis when it is not on it (placed in the model editor) */ c?: [number, number] }

/** Distance from a point to a fixture's solid (0 inside) */
export function distToFixture(p: V3, f: Fixture): number {
  if (f.kind === 'box') {
    const d = [0, 1, 2].map(k => Math.max(f.lo[k] - p[k], 0, p[k] - f.hi[k]))
    return Math.hypot(d[0], d[1], d[2])
  }
  const radial = Math.max(Math.hypot(p[0] - (f.c?.[0] ?? 0), p[1] - (f.c?.[1] ?? 0)) - f.r, 0)
  const axial = Math.max(Math.min(f.z0, f.z1) - p[2], 0, p[2] - Math.max(f.z0, f.z1))
  return Math.hypot(radial, axial)
}
const fixtureBox = (f: Fixture): { lo: V3; hi: V3 } => f.kind === 'box' ? { lo: f.lo, hi: f.hi }
  : { lo: [(f.c?.[0] ?? 0) - f.r, (f.c?.[1] ?? 0) - f.r, Math.min(f.z0, f.z1)], hi: [(f.c?.[0] ?? 0) + f.r, (f.c?.[1] ?? 0) + f.r, Math.max(f.z0, f.z1)] }

export interface FixtureSettings {
  on: boolean
  /** Lathe / 4th axis: chuck body, jaws, and how far the jaws grip along the part */
  chuckDia: number; chuckLen: number; jawOD: number; jawLen: number; grip: number
  /** VMC: vice jaws' height above the base, jaw thickness, base height, length of the vice along Y */
  viceGrip: number; viceJaw: number; viceBase: number; viceLen: number
}
export interface StockSpec { lo: V3; hi: V3; round: boolean; R: number }

/** Sensible starting values from the size of the stock: assumptions, shown to the user as such */
export function defaultFixtureSettings(stock: StockSpec, thickness: number): FixtureSettings {
  const dia = stock.round ? 2 * stock.R : Math.max(stock.hi[0] - stock.lo[0], stock.hi[1] - stock.lo[1])
  const jawOD = Math.ceil((dia + 50) / 5) * 5
  return {
    on: true,
    chuckDia: Math.max(165, jawOD + 40), chuckLen: 80, jawOD, jawLen: 40, grip: 20,
    viceGrip: Math.round(Math.min(Math.max(thickness * 0.35, 5), 20)), viceJaw: 25, viceBase: 40,
    viceLen: Math.ceil((stock.hi[1] - stock.lo[1] + 80) / 10) * 10,
  }
}

/** The chuck and jaws (lathe, 4th axis) or the vice (VMC), in local coordinates, around the stock */
export function buildFixtures(mode: Mode, stock: StockSpec, part: { lo: V3; hi: V3 }, s: FixtureSettings): Fixture[] {
  if (!s.on) return []
  if (mode === 'LATHE_A' || mode === 'LATHE_B' || mode === 'ROTARY') {
    const back = mode === 'LATHE_B' ? 1 : -1                  // which way the chuck lies along local z
    const face = back < 0 ? part.lo[2] + s.grip : part.hi[2] - s.grip
    const jawEnd = face + back * s.jawLen
    const chuckEnd = jawEnd + back * s.chuckLen
    return [
      { name: 'jaws', kind: 'cyl', r: s.jawOD / 2, z0: face, z1: jawEnd },
      { name: 'chuck', kind: 'cyl', r: s.chuckDia / 2, z0: jawEnd, z1: chuckEnd },
    ]
  }
  const dir = mode === 'MILL_B' ? -1 : 1                      // the tool comes from +z on side A
  const bottom = dir > 0 ? part.lo[2] : part.hi[2]
  const midY = (stock.lo[1] + stock.hi[1]) / 2
  const y0 = midY - s.viceLen / 2, y1 = midY + s.viceLen / 2
  const z = (a: number, b: number): [number, number] => [Math.min(bottom + dir * a, bottom + dir * b), Math.max(bottom + dir * a, bottom + dir * b)]
  const [bz0, bz1] = z(-s.viceBase, 0), [jz0, jz1] = z(0, s.viceGrip)
  const x0 = stock.lo[0] - s.viceJaw, x1 = stock.hi[0] + s.viceJaw
  return [
    { name: 'vice base', kind: 'box', lo: [x0, y0, bz0], hi: [x1, y1, bz1] },
    { name: 'vice jaw', kind: 'box', lo: [x0, y0, jz0], hi: [stock.lo[0], y1, jz1] },
    { name: 'vice jaw', kind: 'box', lo: [stock.hi[0], y0, jz0], hi: [x1, y1, jz1] },
  ]
}

// ── Stock grid ──────────────────────────────────────────────────────────────
export class StockGrid {
  readonly nx: number; readonly ny: number; readonly nz: number
  readonly data: Uint8Array
  readonly initial: Uint8Array
  constructor(readonly lo: V3, readonly hi: V3, readonly vox: number, round: boolean, R: number) {
    this.nx = Math.max(1, Math.ceil((hi[0] - lo[0]) / vox)); this.ny = Math.max(1, Math.ceil((hi[1] - lo[1]) / vox)); this.nz = Math.max(1, Math.ceil((hi[2] - lo[2]) / vox))
    this.data = new Uint8Array(this.nx * this.ny * this.nz)
    for (let k = 0; k < this.nz; k++) for (let j = 0; j < this.ny; j++) for (let i = 0; i < this.nx; i++) {
      const c = this.centre(i, j, k)
      if (!round || Math.hypot(c[0], c[1]) <= R) this.data[this.idx(i, j, k)] = 1
    }
    this.initial = this.data.slice()
  }
  idx(i: number, j: number, k: number) { return (k * this.ny + j) * this.nx + i }
  centre(i: number, j: number, k: number): V3 { return [this.lo[0] + (i + 0.5) * this.vox, this.lo[1] + (j + 0.5) * this.vox, this.lo[2] + (k + 0.5) * this.vox] }
  cellOf(p: V3): [number, number, number] | null {
    const i = Math.floor((p[0] - this.lo[0]) / this.vox), j = Math.floor((p[1] - this.lo[1]) / this.vox), k = Math.floor((p[2] - this.lo[2]) / this.vox)
    return i < 0 || j < 0 || k < 0 || i >= this.nx || j >= this.ny || k >= this.nz ? null : [i, j, k]
  }
  occupied(p: V3): boolean { const c = this.cellOf(p); return !!c && this.data[this.idx(c[0], c[1], c[2])] === 1 }
  /** Material at the point and a little way (d) either side along every axis: a tool merely touching the surface is not in it */
  deepOccupied(p: V3, d: number): boolean {
    if (!this.occupied(p)) return false
    for (let k = 0; k < 3; k++) for (const s of [-1, 1]) {
      const q: V3 = [...p]; q[k] += s * d
      if (!this.occupied(q)) return false
    }
    return true
  }
  /** Removes the material within `r` of the tool: a cylinder along `axis` from the tip up `len` (a flat cutter), or a sphere */
  cut(tip: V3, axis: V3, r: number, len: number, sphere: boolean): number {
    const reach = sphere ? r : Math.max(r, len) + r
    const lo = [0, 1, 2].map(a => Math.max(0, Math.floor((tip[a] - reach - this.lo[a]) / this.vox)))
    const hi = [this.nx - 1, this.ny - 1, this.nz - 1].map((n, a) => Math.min(n, Math.floor((tip[a] + reach - this.lo[a]) / this.vox)))
    let removed = 0
    const r2 = r * r
    for (let k = lo[2]; k <= hi[2]; k++) for (let j = lo[1]; j <= hi[1]; j++) for (let i = lo[0]; i <= hi[0]; i++) {
      const ix = this.idx(i, j, k)
      if (!this.data[ix]) continue
      const c = this.centre(i, j, k)
      const dx = c[0] - tip[0], dy = c[1] - tip[1], dz = c[2] - tip[2]
      let hit: boolean
      if (sphere) hit = dx * dx + dy * dy + dz * dz <= r2
      else {
        const h = dx * axis[0] + dy * axis[1] + dz * axis[2]
        hit = h >= -this.vox * 0.01 && h <= len && dx * dx + dy * dy + dz * dz - h * h <= r2
      }
      if (hit) { this.data[ix] = 0; removed++ }
    }
    return removed
  }
  reset() { this.data.set(this.initial) }
  count(a: Uint8Array = this.data): number { let n = 0; for (let i = 0; i < a.length; i++) if (a[i]) n++; return n }
  get cellVolume() { return this.vox ** 3 }
}

/** The grid size for a cap on the number of cells */
export function voxelSize(lo: V3, hi: V3, capCells: number): number {
  const vol = Math.max((hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2]), 1e-6)
  return Math.max(Math.cbrt(vol / capCells), 0.05)
}

/** The stock round the part: the program's own stock if its header says it (a lathe), else the part's box plus a margin */
export function autoStock(part: { lo: V3; hi: V3; R: number }, round: boolean, margin: number, fromProgram: { dia: number; length: number } | null): StockSpec {
  if (round) {
    const R = fromProgram ? fromProgram.dia / 2 : part.R + margin
    const mid = (part.lo[2] + part.hi[2]) / 2
    const half = fromProgram ? fromProgram.length / 2 : (part.hi[2] - part.lo[2]) / 2 + margin
    return { lo: [-R, -R, mid - half], hi: [R, R, mid + half], round: true, R }
  }
  return { lo: [part.lo[0] - margin, part.lo[1] - margin, part.lo[2] - margin], hi: [part.hi[0] + margin, part.hi[1] + margin, part.hi[2] + margin], round: false, R: 0 }
}

/** What a CAM-made lathe program says about its stock: "(STOCK DIA 60 - LENGTH 110)" */
export function stockFromCode(code: string): { dia: number; length: number } | null {
  const m = /\(STOCK DIA\s+([\d.]+)\s*-\s*LENGTH\s+([\d.]+)\)/i.exec(code)
  return m && Number(m[1]) > 0 && Number(m[2]) > 0 ? { dia: Number(m[1]), length: Number(m[2]) } : null
}

/** The part's extent in local coordinates from its triangle corners (flat x y z lists, in model coordinates) */
export function partBounds(positions: number[][], f: Frame): { lo: V3; hi: V3; R: number } {
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity]
  let R = 0
  for (const arr of positions) for (let i = 0; i + 2 < arr.length; i += 3) {
    const l = toLocal([arr[i], arr[i + 1], arr[i + 2]], f)
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], l[k]); hi[k] = Math.max(hi[k], l[k]) }
    R = Math.max(R, Math.hypot(l[0], l[1]))
  }
  return { lo, hi, R }
}

// ── Model against stock ─────────────────────────────────────────────────────
/** Fills `model` (1 = inside the finished part) for the cells [from, to) of the initial stock; returns the next cell */
export function fillModel(grid: StockGrid, model: Uint8Array, inside: (local: V3) => boolean, from: number, to: number): number {
  const end = Math.min(to, grid.data.length)
  for (let ix = from; ix < end; ix++) {
    if (!grid.initial[ix]) continue
    const i = ix % grid.nx, j = Math.floor(ix / grid.nx) % grid.ny, k = Math.floor(ix / (grid.nx * grid.ny))
    if (inside(grid.centre(i, j, k))) model[ix] = 1
  }
  return end
}

export interface Comparison {
  /** 0 fine, 1 material left above the model, 2 over-cut below it: only cells more than one voxel from the model's surface */
  state: Uint8Array
  leftVolume: number; overVolume: number; leftCells: number; overCells: number
  /** Within a cell of the surface: not counted, the grid cannot tell */
  tolerance: number
}

export function compareStock(grid: StockGrid, model: Uint8Array): Comparison {
  const state = new Uint8Array(grid.data.length)
  let left = 0, over = 0
  const { nx, ny, nz } = grid
  const stride = [1, nx, nx * ny]
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const ix = grid.idx(i, j, k)
    if (!grid.initial[ix]) continue
    const stock = grid.data[ix] === 1, inModel = model[ix] === 1
    if (stock === inModel) continue                                  // both or neither: right
    // The cell's six neighbours must all agree with the model, or it is at the surface
    const want = inModel ? 1 : 0
    const at = [i, j, k], size = [nx, ny, nz]
    let deep = true
    for (let a = 0; a < 3 && deep; a++) for (const s of [-1, 1]) {
      const n = at[a] + s
      if (n < 0 || n >= size[a]) continue                            // beyond the stock: no information
      const nix = ix + s * stride[a]
      if (!grid.initial[nix]) continue
      if (model[nix] !== want) { deep = false; break }
    }
    if (!deep) continue
    if (stock) { state[ix] = 1; left++ } else { state[ix] = 2; over++ }
  }
  return { state, leftCells: left, overCells: over, leftVolume: left * grid.cellVolume, overVolume: over * grid.cellVolume, tolerance: grid.vox }
}

/** Cells to draw: the exposed remaining stock (a neighbour is empty), as local centres */
export function exposedStock(grid: StockGrid, max: number): Float32Array {
  const out: number[] = []
  const { nx, ny, nz } = grid
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!grid.data[grid.idx(i, j, k)]) continue
    const edge = i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1
      || !grid.data[grid.idx(i - 1, j, k)] || !grid.data[grid.idx(i + 1, j, k)] || !grid.data[grid.idx(i, j - 1, k)]
      || !grid.data[grid.idx(i, j + 1, k)] || !grid.data[grid.idx(i, j, k - 1)] || !grid.data[grid.idx(i, j, k + 1)]
    if (edge) out.push(...grid.centre(i, j, k))
  }
  return thin(out, max)
}
export function flaggedCells(grid: StockGrid, state: Uint8Array, which: 1 | 2, max: number): Float32Array {
  const out: number[] = []
  for (let k = 0; k < grid.nz; k++) for (let j = 0; j < grid.ny; j++) for (let i = 0; i < grid.nx; i++) {
    if (state[grid.idx(i, j, k)] === which) out.push(...grid.centre(i, j, k))
  }
  return thin(out, max)
}
function thin(flat: number[], max: number): Float32Array {
  const n = flat.length / 3
  if (n <= max) return Float32Array.from(flat)
  const keep = Math.ceil(n / max), out: number[] = []
  for (let c = 0; c < n; c += keep) out.push(flat[c * 3], flat[c * 3 + 1], flat[c * 3 + 2])
  return Float32Array.from(out)
}

// ── The run ─────────────────────────────────────────────────────────────────
export interface SimIssue { severity: 'error' | 'warning' | 'info'; line: number; text: string; at: V3; kind: 'stock' | 'fixture' | 'part' }

export interface RunOptions {
  segs: Seg[]                      // machine coordinates, as parsed
  /** Machine position -> local frame */
  toLocalPoint: (q: V3, angle: number) => V3
  mode: Mode
  rot: RotaryAxis
  grid: StockGrid
  fixtures: Fixture[]
  toolFor: (tool: number) => ToolDims
  /** Only set when the model's triangles are indexed: true if the local point is deeper than a skin inside the finished part */
  inPart?: (local: V3) => boolean
  /** The part's own cut is checked elsewhere; set false to skip */
  cutStock?: boolean
}

const MAX_ISSUES = 300

/** Plays a program on the stock one move at a time, cutting it and recording what the tool body touches */
export class StockRun {
  cursor = 0
  issues: SimIssue[] = []
  /** How many cells have been removed so far */
  removed = 0
  private seen = new Map<string, SimIssue & { n: number }>()
  private partBudget = 20_000
  /** A change to the grid since the last look */
  dirty = false
  private fixBoxes: { lo: V3; hi: V3 }[]
  constructor(private o: RunOptions) {
    this.fixBoxes = o.fixtures.map(fixtureBox)
  }

  /** Turns the finished-part test on (or off): the caller resets and runs again to apply it from the start */
  setPartCheck(fn: RunOptions['inPart']) { this.o.inPart = fn }

  reset() {
    this.cursor = 0; this.issues = []; this.seen.clear(); this.removed = 0; this.partBudget = 20_000
    this.o.grid.reset(); this.dirty = true
  }

  private report(kind: SimIssue['kind'], line: number, key: string, text: string, at: V3) {
    const k = `${kind}:${line}:${key}`
    const known = this.seen.get(k)
    if (known) { known.n++; return }
    if (this.issues.length >= MAX_ISSUES) return
    const issue = { severity: 'error' as const, line, text, at, kind, n: 1 }
    this.seen.set(k, issue)
    this.issues.push(issue)
  }

  /** Runs moves up to (not including) index `to`, for at most `budgetMs`; returns true when it got there */
  advance(to: number, budgetMs = 15): boolean {
    const o = this.o, g = o.grid
    const end = Math.min(to, o.segs.length)
    const t0 = performance.now()
    while (this.cursor < end) {
      this.move(o.segs[this.cursor])
      this.cursor++
      if ((this.cursor & 15) === 0 && performance.now() - t0 > budgetMs) break
    }
    void g
    return this.cursor >= end
  }

  private move(s: Seg) {
    const o = this.o, g = o.grid
    const a = o.toLocalPoint(s.a, startAngle(s)), b = o.toLocalPoint(s.b, s.angle)
    const axis = toolAxisLocal(o.mode, s.angle, o.rot)
    const tool = o.toolFor(s.tool)
    const dist = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    const step = s.rapid ? Math.max(g.vox * 1.5, dist / 400) : Math.max(g.vox * 0.8, 0.2)
    const n = Math.max(1, Math.ceil(dist / step))
    const reach = (tool.nose ? tool.cutDia + (tool.lathe ? Math.max(...tool.lathe.outline.map(p => Math.hypot(p[0], p[1]))) : 0) : tool.cutLen + tool.shankLen + tool.holderLen) + Math.max(tool.holderDia, tool.shankDia, tool.cutDia) / 2
    const tolerance = g.vox * 0.6
    const cutR = tool.nose ? Math.max(tool.cutDia / 2, g.vox * 0.75) : tool.cutDia / 2
    for (let i = 0; i <= n; i++) {
      const t = i / n
      const p: V3 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
      const body = bodyPoints(p, axis, tool, g.vox * 0.5)
      // The fixture: anything of the tool body nearer than its radius (a box test first, to skip far-away samples)
      o.fixtures.forEach((f, fi) => {
        const box = this.fixBoxes[fi]
        // Farther from the fixture's box than the tool is long: nothing of the body can touch it
        const gap = Math.hypot(...[0, 1, 2].map(k => Math.max(box.lo[k] - p[k], 0, p[k] - box.hi[k])))
        if (gap > reach + 1) return
        for (const bp of body) {
          if (distToFixture(bp.p, f) < bp.r - 0.05) {
            this.report('fixture', s.line, f.name, `The ${bp.part === 'cut' ? 'cutter' : bp.part === 'shank' ? 'tool shank' : 'tool holder'} runs into the ${f.name}${s.rapid ? ' on a rapid move' : ''}`, p)
            return
          }
        }
      })
      // The stock
      if (s.rapid) {
        for (const bp of body) {
          const rings = bp.r > g.vox * 1.5 ? ringPoints(bp.p, axis, bp.r - g.vox * 1.2) : []
          if ([bp.p, ...rings].some(q => g.deepOccupied(q, tolerance))) {
            this.report('stock', s.line, bp.part, `A rapid move (G0) takes the ${bp.part === 'cut' ? 'cutter' : bp.part === 'shank' ? 'tool shank' : 'tool holder'} into uncut material`, p)
            break
          }
        }
      } else {
        for (const bp of body) {
          if (bp.part === 'cut') continue
          const rings = bp.r > g.vox * 1.5 ? ringPoints(bp.p, axis, bp.r - g.vox * 1.2) : []
          if ([bp.p, ...rings].some(q => g.deepOccupied(q, tolerance))) {
            this.report('stock', s.line, bp.part, `The ${bp.part === 'shank' ? 'tool shank' : 'tool holder'} rubs against uncut material while cutting`, p)
            break
          }
        }
        if (o.cutStock !== false) { const r = g.cut(p, axis, cutR, tool.nose ? 0 : tool.cutLen, !!tool.nose); if (r) { this.removed += r; this.dirty = true } }
      }
      // The finished part, by the tool body (the tip itself is checked by the model check)
      if (o.inPart && this.partBudget > 0) {
        for (const bp of body) {
          if (bp.h <= 0 || (bp.part === 'cut' && bp.h < g.vox)) continue
          this.partBudget--
          if (o.inPart(bp.p)) {
            this.report('part', s.line, bp.part, `The ${bp.part === 'cut' ? 'cutter body' : bp.part === 'shank' ? 'tool shank' : 'tool holder'} goes into the finished part${s.rapid ? ' on a rapid move' : ''}`, p)
            break
          }
        }
      }
    }
  }

  get finished() { return this.cursor >= this.o.segs.length }
  get total() { return this.o.segs.length }
}

/** Four points round the axis at radius r (a cheap stand-in for the tool's side) */
function ringPoints(c: V3, axis: V3, r: number): V3[] {
  // Two unit vectors perpendicular to the axis
  const ref: V3 = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
  const e1 = norm(cross(axis, ref)), e2 = cross(axis, e1)
  return [e1, e2, [-e1[0], -e1[1], -e1[2]], [-e2[0], -e2[1], -e2[2]]].map((e): V3 => [c[0] + e[0] * r, c[1] + e[1] * r, c[2] + e[2] * r])
}
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l] }

/** Plain text for the volumes, in cm³ */
export const cm3 = (mm3: number) => `${r3(mm3 / 1000)} cm³`

/**
 * The stock drawn in the model editor as the simulator's stock (local coordinates = the editor's machining frame).
 * A round bar is simulated round only when it is centred on the axis; a tube is simulated as a bar (its bore is not
 * removed) and a drawn outline by its box. `note` says so on the screen.
 */
export function stockFromEdits(edits: CamEditsView | undefined): { spec: StockSpec; note: string } | null {
  const s = edits?.stock
  if (!s) return null
  const box = (): StockSpec => ({ lo: [s.x[0], s.y[0], s.z[0]], hi: [s.x[1], s.y[1], s.z[1]], round: false, R: 0 })
  const centred = Math.abs(s.cx) < 0.01 && Math.abs(s.cy) < 0.01
  if ((s.shape === 'CYLINDER' || s.shape === 'TUBE') && s.dia && centred) {
    const R = s.dia / 2
    return { spec: { lo: [-R, -R, s.z[0]], hi: [R, R, s.z[1]], round: true, R }, note: `Stock from the model editor: ${s.text}${s.shape === 'TUBE' ? ' (simulated as a solid bar: the bore is not removed)' : ''}.` }
  }
  const rough = s.shape === 'POLYGON' ? ' (simulated by its box)' : s.shape === 'CYLINDER' || s.shape === 'TUBE' ? ' (off the axis: simulated by its box)' : ''
  return { spec: box(), note: `Stock from the model editor: ${s.text}${rough}.` }
}

/** The fixtures placed in the model editor, as the simulator's solids */
export function fixturesFromEdits(edits: CamEditsView | undefined): Fixture[] {
  return (edits?.fixtures ?? []).map((f): Fixture => f.shape === 'CYLINDER' && f.dia
    ? { name: f.name, kind: 'cyl', r: f.dia / 2, z0: f.z[0], z1: f.z[1], c: [f.cx, f.cy] }
    : { name: f.name, kind: 'box', lo: [f.x[0], f.y[0], f.z[0]], hi: [f.x[1], f.y[1], f.z[1]] })
}
