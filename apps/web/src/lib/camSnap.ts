// Picking edges and points on the exact model: the model's face loops become edges (straight runs and circles), and
// the mouse snaps to the nearest vertex, circle centre, edge midpoint or point on an edge, measured in SCREEN pixels
// (the way CAD viewers do: project the candidates, compare distances in pixels, vertices before midpoints before edges).
// Pure maths, no three.js, so it is tested without a browser.
import type { CamFrame, Point3 } from '@/lib/api/cam'

type V = Point3
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const mul = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k]
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const len = (a: V) => Math.sqrt(dot(a, a))
export const round3 = (n: number) => Math.round(n * 1000) / 1000 || 0

export interface Edge {
  kind: 'LINE' | 'CIRCLE' | 'CURVE'
  /** The corner points; a circle keeps all its sample points */
  pts: V[]
  closed: boolean
  length: number
  /** Circles only */
  centre?: V
  radius?: number
}

const pathLength = (pts: V[], closed: boolean) => {
  let s = 0
  for (let i = 0; i + 1 < pts.length; i++) s += len(sub(pts[i + 1], pts[i]))
  return closed && pts.length > 1 ? s + len(sub(pts[0], pts[pts.length - 1])) : s
}

/** The circle through three points (centre and radius), or null when they are in a line */
export function circumcircle(a: V, b: V, c: V): { centre: V; radius: number } | null {
  const ab = sub(b, a), ac = sub(c, a)
  const n = cross(ab, ac), nn = dot(n, n)
  if (nn < 1e-12) return null
  const t = add(mul(cross(n, ab), dot(ac, ac)), mul(cross(ac, n), dot(ab, ab)))
  const centre = add(a, mul(t, 1 / (2 * nn)))
  return { centre, radius: len(sub(centre, a)) }
}

/** Is this closed loop a circle? Returns its centre and radius (all points within 0.5 % of the same radius, round a common centre) */
export function fitCircle(loop: V[]): { centre: V; radius: number } | null {
  if (loop.length < 8) return null
  const n = loop.length
  const c = circumcircle(loop[0], loop[Math.floor(n / 3)], loop[Math.floor((2 * n) / 3)])
  if (!c || c.radius < 1e-6) return null
  const tol = c.radius * 0.005 + 1e-6
  const normal = cross(sub(loop[Math.floor(n / 3)], loop[0]), sub(loop[Math.floor((2 * n) / 3)], loop[0]))
  const nl = len(normal)
  for (const p of loop) {
    if (Math.abs(len(sub(p, c.centre)) - c.radius) > tol) return null
    if (Math.abs(dot(sub(p, c.centre), normal)) / nl > tol) return null
  }
  return c
}

/** Break an open or closed polyline into straight runs: corners where the direction changes by more than a degree */
function straightRuns(loop: V[]): V[][] {
  const n = loop.length
  const corner = (i: number) => {
    const a = sub(loop[i], loop[(i + n - 1) % n]), b = sub(loop[(i + 1) % n], loop[i])
    const la = len(a), lb = len(b)
    if (la < 1e-9 || lb < 1e-9) return false
    return dot(a, b) / (la * lb) < Math.cos((1 * Math.PI) / 180)
  }
  const idx: number[] = []
  for (let i = 0; i < n; i++) if (corner(i)) idx.push(i)
  if (idx.length === 0) return []
  const runs: V[][] = []
  for (let k = 0; k < idx.length; k++) {
    const from = idx[k], to = idx[(k + 1) % idx.length]
    const run: V[] = [loop[from]]
    for (let i = (from + 1) % n; ; i = (i + 1) % n) { run.push(loop[i]); if (i === to) break }
    runs.push(run)
  }
  return runs
}

/** All the edges of a model, from its faces' loops; an edge shared by two faces is kept once */
export function buildEdges(faceLoops: V[][][]): Edge[] {
  const edges: Edge[] = []
  const seen = new Set<string>()
  const key = (a: V, b: V, n: number) => {
    const s = (p: V) => p.map(x => Math.round(x * 100)).join(',')
    const [x, y] = [s(a), s(b)].sort()
    return `${x}|${y}|${n}`
  }
  const keep = (e: Edge) => {
    const k = key(e.pts[0], e.pts[e.pts.length - 1], e.pts.length) + (e.kind === 'CIRCLE' ? `|${round3(e.radius ?? 0)}|${(e.centre ?? [0, 0, 0]).map(x => Math.round(x * 100)).join(',')}` : '')
    if (seen.has(k)) return
    seen.add(k)
    edges.push(e)
  }
  for (const loops of faceLoops) {
    for (const loop of loops) {
      if (loop.length < 2) continue
      const circle = fitCircle(loop)
      if (circle) { keep({ kind: 'CIRCLE', pts: loop, closed: true, length: 2 * Math.PI * circle.radius, centre: circle.centre, radius: circle.radius }); continue }
      const runs = straightRuns(loop)
      if (runs.length === 0) { keep({ kind: 'CURVE', pts: loop, closed: true, length: pathLength(loop, true) }); continue }
      for (const run of runs) {
        const straight = run.length === 2 || run.every(p => distToLine(p, run[0], run[run.length - 1]) < 1e-3)
        keep({ kind: straight ? 'LINE' : 'CURVE', pts: straight ? [run[0], run[run.length - 1]] : run, closed: false, length: pathLength(run, false) })
      }
    }
  }
  return edges
}

function distToLine(p: V, a: V, b: V) {
  const ab = sub(b, a), l = len(ab)
  return l < 1e-12 ? len(sub(p, a)) : len(cross(sub(p, a), ab)) / l
}

export type SnapKind = 'VERTEX' | 'CENTRE' | 'MIDPOINT' | 'EDGE'
export interface Snap { kind: SnapKind; point: V; edge: number }
export type Project = (p: V) => [number, number] | null

/** Nearest point on the segment a-b to the 2D point m: returns the parameter 0..1 and the distance */
export function nearOnSegment2D(m: [number, number], a: [number, number], b: [number, number]) {
  const dx = b[0] - a[0], dy = b[1] - a[1]
  const l2 = dx * dx + dy * dy
  const t = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((m[0] - a[0]) * dx + (m[1] - a[1]) * dy) / l2))
  return { t, d: Math.hypot(m[0] - (a[0] + t * dx), m[1] - (a[1] + t * dy)) }
}

/**
 * What the mouse (in pixels) snaps to. Vertices, circle centres and edge midpoints within `tol` pixels win over a plain
 * point on an edge; among them the nearest on screen wins, a vertex before a centre before a midpoint on a tie.
 */
export function snapAt(edges: Edge[], mouse: [number, number], project: Project, tol = 12): Snap | null {
  const rank: Record<SnapKind, number> = { VERTEX: 0, CENTRE: 1, MIDPOINT: 2, EDGE: 3 }
  let best: (Snap & { d: number }) | null = null
  const offer = (s: Snap, p: V, tolerance: number) => {
    const q = project(p)
    if (!q) return
    const d = Math.hypot(q[0] - mouse[0], q[1] - mouse[1])
    if (d > tolerance) return
    if (!best || d < best.d - 1e-9 || (Math.abs(d - best.d) <= 1e-9 && rank[s.kind] < rank[best.kind])) best = { ...s, d }
  }
  edges.forEach((e, i) => {
    if (e.kind === 'CIRCLE' && e.centre) offer({ kind: 'CENTRE', point: e.centre, edge: i }, e.centre, tol)
    if (e.kind === 'LINE') offer({ kind: 'MIDPOINT', point: mul(add(e.pts[0], e.pts[1]), 0.5), edge: i }, mul(add(e.pts[0], e.pts[1]), 0.5), tol)
    if (e.kind !== 'CIRCLE') { offer({ kind: 'VERTEX', point: e.pts[0], edge: i }, e.pts[0], tol); offer({ kind: 'VERTEX', point: e.pts[e.pts.length - 1], edge: i }, e.pts[e.pts.length - 1], tol) }
  })
  if (best) return { kind: (best as Snap).kind, point: (best as Snap).point, edge: (best as Snap).edge }
  // Otherwise the nearest point on any edge: by distance to each projected segment
  let near: { d: number; point: V; edge: number } | null = null
  edges.forEach((e, i) => {
    const n = e.pts.length, last = e.closed ? n : n - 1
    for (let k = 0; k < last; k++) {
      const a = e.pts[k], b = e.pts[(k + 1) % n]
      const pa = project(a), pb = project(b)
      if (!pa || !pb) continue
      const { t, d } = nearOnSegment2D(mouse, pa, pb)
      if (d <= tol && (!near || d < near.d)) near = { d, point: add(a, mul(sub(b, a), t)), edge: i }
    }
  })
  return near ? { kind: 'EDGE', point: (near as { point: V }).point, edge: (near as { edge: number }).edge } : null
}

/** A point of the model in the part's machining frame (X across, Y up, Z along the part axis) */
export function inFrame(p: V, f: Pick<CamFrame, 'o' | 'u' | 'v' | 'd'>): V {
  const w = sub(p, f.o)
  return [round3(dot(w, f.u)), round3(dot(w, f.v)), round3(dot(w, f.d))]
}

export interface PointToPoint { distance: number; dx: number; dy: number; dz: number }
/** Distance between two model points and the parts of it along the machining frame's axes */
export function between(a: V, b: V, f: Pick<CamFrame, 'o' | 'u' | 'v' | 'd'>): PointToPoint {
  const fa = inFrame(a, f), fb = inFrame(b, f)
  return { distance: round3(len(sub(b, a))), dx: round3(fb[0] - fa[0]), dy: round3(fb[1] - fa[1]), dz: round3(fb[2] - fa[2]) }
}

/** What to tell about an edge that was picked */
export function describeEdge(e: Edge): string {
  if (e.kind === 'CIRCLE' && e.radius !== undefined) return `Circle: radius ${round3(e.radius)} mm, diameter ${round3(e.radius * 2)} mm, length ${round3(e.length)} mm`
  if (e.kind === 'LINE') return `Straight edge: length ${round3(e.length)} mm`
  return `Curved edge: length ${round3(e.length)} mm`
}

export const SNAP_LABEL: Record<SnapKind, string> = { VERTEX: 'Corner', CENTRE: 'Circle centre', MIDPOINT: 'Edge midpoint', EDGE: 'On edge' }
