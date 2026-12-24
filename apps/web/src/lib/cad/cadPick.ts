// Picking edges and faces in the 3D view, and finding them again after a rebuild. Also the frames (origin and
// directions) that sketches, holes and datum planes are placed on.
//
// A picked edge or face is kept as WHERE it was (its kind, its place, its direction), not as a kernel id: the kernel
// gives new ids on every rebuild. On each build the edge / face of the same kind and direction nearest to that place is
// taken — nearest in millimetres, or nearest by its place inside the part's box, whichever is closer. So an edge on the
// right side stays picked when the part gets wider, and a hole's edge stays picked when the hole moves a little.
// Pure code (no kernel): the kernel side, which measures real edges and faces, is in cadBuild.ts.
import type { EdgeRef, FaceRef, PlaneName, V3 } from './cadDoc'

export type { EdgeRef, FaceRef, V3 }
export type EdgeKind = EdgeRef['kind']
export type FaceKind = FaceRef['kind']
export interface Box3 { min: V3; max: V3 }
/** An edge as the kernel measured it: `at` is the middle of its points, `dir` a line's direction or a circle's axis */
export interface EdgeDesc { kind: EdgeKind; at: V3; dir?: V3; len: number }
/** A face as the kernel measured it: `at` is its middle, `normal` (flat faces only) points out of the solid */
export interface FaceDesc { kind: FaceKind; at: V3; normal?: V3 }

// ---- small vector helpers ----
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const len = (a: V3) => Math.hypot(a[0], a[1], a[2])
export const dist = (a: V3, b: V3) => len(sub(a, b))
export const unit = (a: V3): V3 => { const l = len(a); return l > 1e-12 ? mul(a, 1 / l) : [0, 0, 1] }
/** Kept in the saved part: 4 decimals is a tenth of a micron, plenty, and keeps the file small (and no -0) */
const r4 = (v: number) => Math.round(v * 1e4) / 1e4 + 0
const r4v = (a: V3): V3 => [r4(a[0]), r4(a[1]), r4(a[2])]

export const diag = (b: Box3) => dist(b.max, b.min)
/** Where a point sits in the box, 0 to 1 on each axis (the middle on an axis the box has no size along) */
export const boxU = (p: V3, b: Box3): V3 => [0, 1, 2].map(i => {
  const s = b.max[i] - b.min[i]
  return s > 1e-9 ? (p[i] - b.min[i]) / s : 0.5
}) as V3

export const edgeRef = (d: EdgeDesc, b: Box3): EdgeRef =>
  ({ kind: d.kind, at: r4v(d.at), u: r4v(boxU(d.at, b)), ...(d.dir ? { dir: r4v(unit(d.dir)) } : {}), len: r4(d.len) })
export const faceRef = (d: FaceDesc, b: Box3): FaceRef =>
  ({ kind: d.kind, at: r4v(d.at), u: r4v(boxU(d.at, b)), ...(d.normal ? { normal: r4v(unit(d.normal)) } : {}) })

/** How far a kept place is from a candidate: in mm, or by place in the box (scaled to mm), whichever is less */
const placeCost = (ref: { at: V3; u: V3 }, at: V3, b: Box3) => Math.min(dist(ref.at, at), dist(ref.u, boxU(at, b)) * diag(b))

/** Same direction within about 10° (a line either way round; a circle's axis either way) */
const PARALLEL = Math.cos(10 * Math.PI / 180)

export function edgeCost(ref: EdgeRef, d: EdgeDesc, b: Box3): number {
  if (ref.kind !== d.kind) return Infinity
  if (ref.dir && d.dir && Math.abs(dot(unit(ref.dir), unit(d.dir))) < PARALLEL) return Infinity
  return placeCost(ref, d.at, b) + 0.05 * Math.abs(ref.len - d.len)
}

export function faceCost(ref: FaceRef, d: FaceDesc, b: Box3): number {
  if (ref.kind !== d.kind) return Infinity
  // a flat face must still face the same way (the top face is not the bottom face)
  if (ref.normal && d.normal && dot(unit(ref.normal), unit(d.normal)) < PARALLEL) return Infinity
  return placeCost(ref, d.at, b)
}

/** Further than this (a quarter of the part's size, at least 1 mm) and the picked edge / face counts as gone */
export const matchLimit = (b: Box3) => Math.max(1, 0.25 * diag(b))

function best<R, D>(ref: R, list: D[], cost: (r: R, d: D, b: Box3) => number, b: Box3): number {
  let at = -1, low = Infinity
  list.forEach((d, i) => { const c = cost(ref, d, b); if (c < low) { low = c; at = i } })
  return low <= matchLimit(b) ? at : -1
}

export const matchEdge = (ref: EdgeRef, list: EdgeDesc[], b: Box3) => best(ref, list, edgeCost, b)
export const matchFace = (ref: FaceRef, list: FaceDesc[], b: Box3) => best(ref, list, faceCost, b)

/** Every kept ref found again: the indexes (each once) and how many could not be found */
export function matchAll<R, D>(refs: R[], list: D[], cost: (r: R, d: D, b: Box3) => number, b: Box3): { found: number[]; missing: number } {
  const found = new Set<number>()
  let missing = 0
  for (const r of refs) { const i = best(r, list, cost, b); if (i < 0) missing++; else found.add(i) }
  return { found: [...found], missing }
}
export const matchEdges = (refs: EdgeRef[], list: EdgeDesc[], b: Box3) => matchAll(refs, list, edgeCost, b)
export const matchFaces = (refs: FaceRef[], list: FaceDesc[], b: Box3) => matchAll(refs, list, faceCost, b)

/**
 * A click on edge `index`: picked already (some kept ref finds it) → unpicked; otherwise added. Refs that no longer find
 * anything are kept as they are, so a click never quietly drops another pick.
 */
export function toggleEdge(refs: EdgeRef[], list: EdgeDesc[], index: number, b: Box3): EdgeRef[] {
  const hits = refs.filter(r => matchEdge(r, list, b) === index)
  return hits.length ? refs.filter(r => !hits.includes(r)) : [...refs, edgeRef(list[index], b)]
}
export function toggleFace(refs: FaceRef[], list: FaceDesc[], index: number, b: Box3): FaceRef[] {
  const hits = refs.filter(r => matchFace(r, list, b) === index)
  return hits.length ? refs.filter(r => !hits.includes(r)) : [...refs, faceRef(list[index], b)]
}

// ---- frames: where a sketch, a hole or a datum plane sits ----

/** An origin, the sketch's X direction and the plane's normal (its Y is normal × X) */
export interface Frame { o: V3; x: V3; n: V3 }
export const yOf = (f: Frame): V3 => cross(f.n, f.x)
/** A point given in the frame (x, y across it, z along its normal) in model coordinates */
export const toWorld = (f: Frame, x: number, y: number, z = 0): V3 => add(add(add(f.o, mul(f.x, x)), mul(yOf(f), y)), mul(f.n, z))

/**
 * The kernel's own named planes, moved `offset` along their normal. XZ faces -Y (a sketch on it extrudes towards -Y),
 * as the kernel has it.
 */
export function planeFrame(plane: PlaneName, offset = 0): Frame {
  const base: Record<PlaneName, Omit<Frame, 'o'>> = {
    XY: { x: [1, 0, 0], n: [0, 0, 1] }, XZ: { x: [1, 0, 0], n: [0, -1, 0] }, YZ: { x: [0, 1, 0], n: [1, 0, 0] },
  }
  const { x, n } = base[plane]
  return { o: mul(n, offset), x, n }
}

/**
 * The frame of a flat face: its middle, its outward normal, and X along the model's X — or level across an upright face
 * (on the front face X runs to the right and Y up). Null for a face that is not flat.
 */
export function faceFrame(f: FaceDesc): Frame | null {
  if (f.kind !== 'PLANE' || !f.normal) return null
  const n = unit(f.normal)
  const x: V3 = Math.abs(n[2]) > 0.999 ? [1, 0, 0] : unit(cross([0, 0, 1], n))
  return { o: f.at, x, n }
}

/** Turn `v` by `deg` about the unit axis `k` (right-hand rule) */
export function rotateV(v: V3, k: V3, deg: number): V3 {
  const t = deg * Math.PI / 180, c = Math.cos(t), s = Math.sin(t)
  return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)))
}

/** A frame moved along its normal, then tilted about its own X or Y axis (through the moved origin) */
export function moveFrame(f: Frame, offset: number, angle = 0, about: 'X' | 'Y' = 'X'): Frame {
  const o = add(f.o, mul(f.n, offset))
  if (!angle) return { ...f, o }
  const k = about === 'X' ? f.x : yOf(f)
  return { o, x: about === 'X' ? f.x : unit(rotateV(f.x, k, angle)), n: unit(rotateV(f.n, k, angle)) }
}

// ---- hit tests for the view ----

/** The nearest point of the screen segment a–b to p: its distance in pixels and how far along it lies (0 to 1) */
export function segDist(p: [number, number], a: [number, number], b: [number, number]): { d: number; t: number } {
  const vx = b[0] - a[0], vy = b[1] - a[1]
  const l2 = vx * vx + vy * vy
  const t = l2 > 1e-12 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l2)) : 0
  return { d: Math.hypot(p[0] - a[0] - t * vx, p[1] - a[1] - t * vy), t }
}

/**
 * How far along the segment a–b (0 to 1) it comes nearest to the ray from `o` along `d`. In 3D, not on screen: under
 * perspective the screen's "halfway along" is not the edge's halfway point.
 */
export function raySegmentParam(o: V3, d: V3, a: V3, b: V3): number {
  const u = sub(b, a), w0 = sub(a, o)
  const uu = dot(u, u), ud = dot(u, d), dd = dot(d, d), uw = dot(u, w0), dw = dot(d, w0)
  const den = uu * dd - ud * ud
  if (uu < 1e-18) return 0
  // parallel: any point does, take the end nearest the ray's start
  const s = den > 1e-12 * uu * dd ? (ud * dw - dd * uw) / den : -uw / uu
  return Math.max(0, Math.min(1, s))
}

/** Which face holds triangle number `tri` of the mesh (faces list their triangles as index ranges, 3 per triangle) */
export function faceAtTriangle(faces: { start: number; count: number }[], tri: number): number {
  const at = tri * 3
  return faces.findIndex(f => at >= f.start && at < f.start + f.count)
}

/** Any unit direction square to `u` */
export const across = (u: V3): V3 => Math.abs(u[2]) < 0.9 ? unit(cross([0, 0, 1], u)) : [1, 0, 0]
