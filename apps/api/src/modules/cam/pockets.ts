// Closed pockets and slots from the solid's faces, seen from one end of the main axis: a flat floor whose whole
// outline is walled. Anything open, angled, rounded at the floor or covered is left and reported.
import { type EdgeUse, type Face, type Solid, type V, cross, dot, mul, sub, unit } from './step'

export type P2 = [number, number]
/** One piece of a pocket outline: a straight line, or an arc about `c`. The metal to remove is on its left. */
export interface Seg2 { from: P2; to: P2; arc?: { c: P2; r: number; ccw: boolean } }
export interface Pocket {
  side: 'A' | 'B'
  /** Heights from the outermost face of that side (0, negative into the part) */
  top: number; floor: number
  /** Open at the bottom: cut a little past it */
  through: boolean
  /** The outline first (counter clockwise), then islands (clockwise) */
  loops: Seg2[][]
}
export interface Frame { o: V; d: V; zMin: number; zMax: number }
export interface PocketResult { pockets: Pocket[]; walls: Set<Face>; warnings: string[] }

const EPS = 0.02

/** Directions across the main axis: X and Y as seen from end A */
export function across(d: V): { u: V; v: V } {
  const ref: V = Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
  const u = unit(sub(ref, mul(d, dot(ref, d))))
  return { u, v: cross(d, u) }
}

export const dist = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** Points along a piece, about every `step` mm and never more than 5° apart on an arc */
export function along(s: Seg2, step = 0.5): P2[] {
  if (!s.arc) {
    const n = Math.max(1, Math.ceil(dist(s.from, s.to) / step))
    return Array.from({ length: n + 1 }, (_, i): P2 => [s.from[0] + (s.to[0] - s.from[0]) * i / n, s.from[1] + (s.to[1] - s.from[1]) * i / n])
  }
  const { c, r, ccw } = s.arc
  const a0 = Math.atan2(s.from[1] - c[1], s.from[0] - c[0])
  let turn = Math.atan2(s.to[1] - c[1], s.to[0] - c[0]) - a0
  if (ccw) while (turn <= 1e-9) turn += 2 * Math.PI
  else while (turn >= -1e-9) turn -= 2 * Math.PI
  const n = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 36)), Math.ceil(Math.abs(turn) * r / step))
  return Array.from({ length: n + 1 }, (_, i): P2 => [c[0] + r * Math.cos(a0 + turn * i / n), c[1] + r * Math.sin(a0 + turn * i / n)])
}

export const polygonOf = (loop: Seg2[]): P2[] => loop.flatMap(s => along(s, 1).slice(0, -1))
const area = (ring: P2[]) => ring.reduce((sum, [x, y], i) => { const [x2, y2] = ring[(i + 1) % ring.length]; return sum + x * y2 - x2 * y }, 0) / 2

/** Inside the outline and outside every island (even–odd over all rings) */
export function inside(p: P2, rings: P2[][]) {
  let hit = false
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j]
      if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) hit = !hit
    }
  }
  return hit
}

const reverse = (loop: Seg2[]): Seg2[] => [...loop].reverse().map(s => ({ from: s.to, to: s.from, ...(s.arc && { arc: { ...s.arc, ccw: !s.arc.ccw } }) }))

/** A full circle as two halves (an arc cannot start and end on one point in the pieces above) */
export function circleLoop(c: P2, r: number): Seg2[] {
  const a: P2 = [c[0] + r, c[1]], b: P2 = [c[0] - r, c[1]]
  return [{ from: a, to: b, arc: { c, r, ccw: true } }, { from: b, to: a, arc: { c, r, ccw: true } }]
}

export function findPockets(solid: Solid, frame: Frame, turned: boolean): PocketResult {
  const { u, v } = across(frame.d)
  const height = (p: V) => dot(sub(p, frame.o), frame.d)
  const users = new Map<number, Face[]>()
  for (const f of solid.faces) {
    for (const use of f.bounds.flat()) {
      const list = users.get(use.id) ?? []
      if (!list.includes(f)) users.set(use.id, [...list, f])
    }
  }
  const neighbour = (f: Face, use: EdgeUse) => users.get(use.id)?.find(o => o !== f)
  const flat = (f: Face) => f.kind === 'PLANE' && Math.abs(dot(f.d, frame.d)) > 0.99999
  const upright = (f: Face) => (f.kind === 'PLANE' && Math.abs(dot(f.d, frame.d)) < 0.00001) || (f.kind === 'CYL' && Math.abs(dot(f.d, frame.d)) > 0.99999)

  /** A loop's edges as flat pieces in the X / Y of one side; null when a curve is neither a line nor an arc */
  const pieces = (loop: EdgeUse[], side: 1 | -1): Seg2[] | null => {
    const at = (p: V): P2 => [dot(sub(p, frame.o), u), side * dot(sub(p, frame.o), v)]
    const out: Seg2[] = []
    for (const use of loop) {
      const from = at(use.pts[0]), to = at(use.pts[use.pts.length - 1])
      if (!use.circle) {
        if (use.pts.length > 2) return null
        if (dist(from, to) > 1e-6) out.push({ from, to })
        continue
      }
      if (Math.abs(dot(use.circle.n, frame.d)) < 0.99999) return null
      const c = at(use.circle.c), r = use.circle.r
      // Which way it turns, from three points on it
      const k = Math.floor(use.pts.length / 2)
      const a = at(use.pts[0]), m = at(use.pts[k]), b = at(use.pts[Math.min(use.pts.length - 1, k + 1)])
      const ccw = (a[0] - c[0]) * (m[1] - c[1]) - (a[1] - c[1]) * (m[0] - c[0]) > 0
        || (dist(a, m) < 1e-9 && (m[0] - c[0]) * (b[1] - c[1]) - (m[1] - c[1]) * (b[0] - c[0]) > 0)
      if (dist(from, to) < 1e-6) {
        const mid = at(use.pts[k])
        out.push({ from, to: mid, arc: { c, r, ccw } }, { from: mid, to: from, arc: { c, r, ccw } })
      } else out.push({ from, to, arc: { c, r, ccw } })
    }
    return out
  }

  /** Outline counter clockwise, islands clockwise: the metal to remove is then on the left everywhere */
  const oriented = (loops: Seg2[][]) => loops.map((loop, i) => (area(polygonOf(loop)) > 0) === (i === 0) ? loop : reverse(loop))

  const roundOnAxis = (loops: Seg2[][]) => turned && loops.every(l => l.every(s => s.arc && Math.hypot(...s.arc.c) < 0.01))
  const pockets: Pocket[] = []
  const walls = new Set<Face>()
  let open = 0, odd = 0, covered = 0

  for (const f of solid.faces) {
    if (!flat(f) || !f.bounds.length) continue
    const side: 1 | -1 = dot(f.d, frame.d) * (f.same ? 1 : -1) > 0 ? 1 : -1
    const level = side * height(f.o)
    const outermost = side > 0 ? frame.zMax : -frame.zMin
    const rise = (g: Face) => Math.max(...g.pts.map(p => side * height(p) - level))
    const loops = f.bounds.map(loop => {
      const next = loop.map(use => neighbour(f, use))
      const up = next.filter(g => g && rise(g) > EPS) as Face[]
      return { loop, up, next, all: up.length === loop.length, none: up.length === 0 }
    })
    // The outline is the biggest loop; an island's walls rise, a hole in the floor goes down
    const ringOf = (l: EdgeUse[]) => l.flatMap(use => use.pts.map((p): P2 => [dot(sub(p, frame.o), u), dot(sub(p, frame.o), v)]))
    const sizes = loops.map(l => Math.abs(area(ringOf(l.loop))))
    const outer = loops[sizes.indexOf(Math.max(...sizes))]

    if (level > outermost - EPS) {
      // A top face: openings in it that go right through are cut from end A
      if (side < 0) continue
      for (const l of loops) {
        if (l === outer || l.up.length) continue
        const down = l.next as (Face | undefined)[]
        if (!down.every(g => g && upright(g))) continue
        const depth = Math.min(...(down as Face[]).flatMap(g => g.pts.map(height)))
        // Through: the walls end in openings of faces that look the other way
        const through = (down as Face[]).every(g => g.bounds.flat().some(use => {
          const h = neighbour(g, use)
          return !!h && flat(h) && dot(h.d, frame.d) * (h.same ? 1 : -1) < 0 && Math.abs(height(h.o) - depth) < EPS
        }))
        const cut = pieces(l.loop, 1)
        if (!through || !cut || (cut.every(s => s.arc && Math.abs(s.arc.r - cut[0].arc!.r) < 0.001))) continue   // round: a hole
        for (const g of down as Face[]) walls.add(g)
        pockets.push({ side: 'A', top: level - frame.zMax, floor: depth - frame.zMax, through: true, loops: oriented([cut]) })
      }
      continue
    }

    if (outer.none) continue                                    // a lower step face with nothing round it
    if (!outer.all) { open++; continue }
    if (outer.up.some(g => !upright(g))) { odd++; continue }
    const islands = loops.filter(l => l !== outer && !l.none)
    if (islands.some(l => !l.all || l.up.some(g => !upright(g)))) { odd++; continue }
    const cut = [outer, ...islands].map(l => pieces(l.loop, side))
    if (cut.some(x => !x)) { odd++; continue }
    const outline = oriented(cut as Seg2[][])
    // A round floor is a hole's or a counterbore's: the hole list has it
    if (outline.length === 1 && outline[0].every(s => s.arc && dist(s.arc.c, outline[0][0].arc!.c) < 0.001)) continue
    if (roundOnAxis(outline)) continue                          // turned on the lathe
    const wallFaces = [...outer.up, ...islands.flatMap(l => l.up)]
    const top = Math.max(...wallFaces.map(g => level + rise(g)))

    // Is there metal over it? A flat face higher up that reaches over the middle of the pocket
    const rings = outline.map(polygonOf)
    const probe = rings[0].map((p, i): P2 => { const q = rings[0][(i + Math.floor(rings[0].length / 2)) % rings[0].length]; return [p[0] * 0.55 + q[0] * 0.45, p[1] * 0.55 + q[1] * 0.45] })
      .filter(p => inside(p, rings))
    const lid = solid.faces.some(g => {
      if (g === f || !flat(g) || side * height(g.o) <= level + EPS) return false
      const over = g.bounds.map(l => l.flatMap(use => use.pts.slice(0, -1).map((p): P2 => [dot(sub(p, frame.o), u), side * dot(sub(p, frame.o), v)])))
      return probe.some(p => inside(p, over))
    })
    if (lid) { covered++; continue }

    for (const g of wallFaces) walls.add(g)
    pockets.push({ side: side > 0 ? 'A' : 'B', top: top - outermost, floor: level - outermost, through: false, loops: outline })
  }

  const warnings: string[] = []
  if (open) warnings.push(`${open} open slot(s) or step(s) are NOT milled. Add them by hand or with CAM software.`)
  if (odd) warnings.push(`${odd} pocket(s) with angled, rounded or curved walls are NOT milled.`)
  if (covered) warnings.push(`${covered} pocket(s) with metal over them (undercut) are NOT milled.`)
  return { pockets, walls, warnings }
}

/* ── Tool path inside an outline ───────────────────────────────────────── */

const left = (d: P2): P2 => [-d[1], d[0]]
const direction = (s: Seg2, atEnd: boolean): P2 => {
  if (!s.arc) { const l = dist(s.from, s.to); return [(s.to[0] - s.from[0]) / l, (s.to[1] - s.from[1]) / l] }
  const p = atEnd ? s.to : s.from, k = s.arc.ccw ? 1 : -1
  return [-(p[1] - s.arc.c[1]) / s.arc.r * k, (p[0] - s.arc.c[0]) / s.arc.r * k]
}

function shift(s: Seg2, r: number): Seg2 | null {
  if (!s.arc) {
    const n = left(direction(s, false))
    return { from: [s.from[0] + n[0] * r, s.from[1] + n[1] * r], to: [s.to[0] + n[0] * r, s.to[1] + n[1] * r] }
  }
  const radius = s.arc.ccw ? s.arc.r - r : s.arc.r + r
  if (radius < 0.01) return null
  const move = (p: P2): P2 => [s.arc!.c[0] + (p[0] - s.arc!.c[0]) * radius / s.arc!.r, s.arc!.c[1] + (p[1] - s.arc!.c[1]) * radius / s.arc!.r]
  return { from: move(s.from), to: move(s.to), arc: { ...s.arc, r: radius } }
}

/** The path of a cutter's centre `r` inside a loop, or null when a cutter that size cannot follow it */
export function offsetLoop(loop: Seg2[], r: number): Seg2[] | null {
  const moved = loop.map(s => shift(s, r))
  if (moved.some(s => !s)) return null
  const out = moved as Seg2[]
  const joins: (Seg2 | null)[] = out.map(() => null)
  for (let i = 0; i < out.length; i++) {
    const a = out[i], b = out[(i + 1) % out.length]
    if (dist(a.to, b.from) < 0.001) continue
    const inWay = direction(loop[i], true), outWay = direction(loop[(i + 1) % loop.length], false)
    const turn = inWay[0] * outWay[1] - inWay[1] * outWay[0]
    if (turn < 0) joins[i] = { from: a.to, to: b.from, arc: { c: loop[i].to, r, ccw: false } }   // round an outward corner
    else {
      if (a.arc || b.arc) return null
      const d1: P2 = [a.to[0] - a.from[0], a.to[1] - a.from[1]], d2: P2 = [b.to[0] - b.from[0], b.to[1] - b.from[1]]
      const det = d1[0] * d2[1] - d1[1] * d2[0]
      if (Math.abs(det) < 1e-9) return null
      const t = ((b.from[0] - a.from[0]) * d2[1] - (b.from[1] - a.from[1]) * d2[0]) / det
      const x: P2 = [a.from[0] + d1[0] * t, a.from[1] + d1[1] * t]
      a.to = x
      b.from = x
    }
  }
  // A line that now runs backwards means the cutter does not fit
  if (out.some((s, i) => !s.arc && (s.to[0] - s.from[0]) * (loop[i].to[0] - loop[i].from[0]) + (s.to[1] - s.from[1]) * (loop[i].to[1] - loop[i].from[1]) < -1e-9)) return null
  return out.flatMap((s, i) => joins[i] ? [s, joins[i]!] : [s]).filter(s => s.arc || dist(s.from, s.to) > 1e-6)
}

/** Distance from a point to the outlines */
export function clearance(p: P2, rings: P2[][]) {
  let best = Infinity
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x1, y1] = ring[j], [x2, y2] = ring[i]
      const dx = x2 - x1, dy = y2 - y1, l = dx * dx + dy * dy
      const t = l ? Math.max(0, Math.min(1, ((p[0] - x1) * dx + (p[1] - y1) * dy) / l)) : 0
      best = Math.min(best, Math.hypot(p[0] - x1 - t * dx, p[1] - y1 - t * dy))
    }
  }
  return best
}

export interface PocketPath {
  tool: number
  /** Straight zig-zag cuts that clear the middle */
  rows: [P2, P2][]
  /** A pass round the walls leaving the finishing allowance, then the pass on size */
  semi: Seg2[][]
  finish: Seg2[][]
}

/**
 * The tool path for one cutter size, or null. Every pass is checked against the outline again point by point:
 * the cutter's edge must never cross a wall.
 */
export function pocketPath(pocket: Pocket, tool: number, stepOver: number, allowance: number): PocketPath | null {
  const r = tool / 2
  const rings = pocket.loops.map(l => l.flatMap(s => along(s, 0.5).slice(0, -1)))
  const safe = (path: Seg2[], least: number) => path.every(s => along(s, 0.5).every(p => inside(p, rings) && clearance(p, rings) >= least - 0.02))

  const loopsAt = (offset: number): Seg2[][] | null => {
    const out = pocket.loops.map(l => offsetLoop(l, offset))
    return out.every((l): l is Seg2[] => !!l && l.length > 0) && out.every(l => safe(l, offset)) ? out : null
  }
  // Half a millimetre of play at least, so the walls are cut on size and not by a cutter as wide as the slot
  if (!loopsAt(r + 0.25)) return null
  const finish = loopsAt(r)
  if (!finish) return null
  const semi = allowance > 0 ? loopsAt(r + allowance) ?? [] : []

  const xs = rings[0].map(p => p[0]), ys = rings[0].map(p => p[1])
  // Cut along the longer side
  const swap = Math.max(...ys) - Math.min(...ys) > Math.max(...xs) - Math.min(...xs)
  const at = (a: number, b: number): P2 => swap ? [b, a] : [a, b]
  const [alongs, acrosses] = swap ? [ys, xs] : [xs, ys]
  const keep = r + allowance
  const lo = Math.min(...acrosses) + keep, hi = Math.max(...acrosses) - keep
  const count = hi < lo ? 0 : Math.max(1, Math.ceil((hi - lo) / (stepOver * tool)) + 1)
  const rows: [P2, P2][] = []
  for (let i = 0; i < count; i++) {
    const b = count === 1 ? (lo + hi) / 2 : lo + (hi - lo) * i / (count - 1)
    let start: number | null = null, last = 0
    for (let a = Math.min(...alongs); a <= Math.max(...alongs) + 0.2; a += 0.2) {
      const p = at(a, b)
      const ok = inside(p, rings) && clearance(p, rings) >= keep - 0.001
      if (ok) { start ??= a; last = a }
      else if (start !== null) { rows.push([at(start, b), at(last, b)]); start = null }
    }
    if (start !== null) rows.push([at(start, b), at(last, b)])
  }
  return { tool, rows, semi, finish }
}
