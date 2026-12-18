// Planar milling by hand (VMC), the pieces NX calls "planar mill" that the basic operations do not have:
//   PLAN_CONTOUR  profile milling along a free edge picked on the model (a step wall, a boss, or the part's outline),
//   PLAN_FACE     face milling inside a boundary, with a cut pattern and a checked overrun,
//   FLOOR_CLEAN   finishing only the flat floor of a pocket that was roughed with a layer left on it.
// Wall and floor stock are separate, sharp internal corners of a path can be rounded, and the non-cutting moves
// (engage height, retract plane, clearance plane) are set per operation.
//
// Everything here is plain geometry on the part data already moved to the work zero (zero.ts). The cutter's edge is
// checked against the part again, point by point, for every path; what cannot be made safely is refused in plain
// words. Nothing here is proven on a machine (docs/cam.md).
import type { Metal, P2, Pocket, Seg2 } from './pockets'
import { along, clearance, dist, inside, metalClearance, offsetLoop, openPath, pocketPath, polygonOf, reverse } from './pockets'
import { round3 } from './features'
import type { Extent } from './mill'
import { R_PLANE } from './mill'
import { Block, type ExtraCtx, type ExtraSide, fail, rpmFor } from './extra'
import { forSide } from './sideSetup'
import { linkIsFree } from './millOptions'
import type { Side } from './zero'
import { PLANAR_KINDS, PLANAR_NAMES, isPlanarKind, type PlanarKind, type PlanarParams } from './planarKinds'

export { PLANAR_KINDS, PLANAR_NAMES, isPlanarKind, type PlanarKind, type PlanarParams }

const FLAT = 0.06
const DEG = Math.PI / 180
const LEAD_ANGLE = 45 * DEG
const lower = (s: string) => s.toLowerCase()

/* ───────────────────────── Edges that can be picked ───────────────────────── */

export interface EdgeEntry {
  id: string
  side: Side
  kind: 'STEP' | 'BOSS' | 'HOLLOW' | 'OUTLINE'
  label: string
  /** The edge's pieces with the open space (where the cutter runs) on the left */
  segs: Seg2[]
  closed: boolean
  /** Which side of the edge is open space, seen from above */
  cutterSide: 'INSIDE' | 'OUTSIDE'
  /** What stands in the way of the cutter */
  metal: Metal
  /** Heights from Z0: the wall's foot and its top; the outline has no foot */
  floor: number | null
  top: number | null
}

const areaOf = (ring: P2[]) => ring.reduce((sum, [x, y], i) => { const [x2, y2] = ring[(i + 1) % ring.length]; return sum + x * y2 - x2 * y }, 0) / 2

/**
 * The edges of the part that can be machined along: every wall of a step or open slot, every boss that stands all
 * round, and the outline of the block on each side (taken as the bounding rectangle of the model; numbered first). `extents` are the
 * block's size as seen from each side. The same list, in the same order, is made for the picking list and for the
 * program, so "E3" means the same thing in both.
 */
export function edgeList(pockets: Pocket[], extents: Record<Side, Extent> | null): EdgeEntry[] {
  const out: EdgeEntry[] = []
  // The outlines come first, so a pocket copied by a pattern later never moves their numbers
  if (extents) {
    for (const side of ['A', 'B'] as const) {
      const { x, y } = extents[side]
      // Clockwise, so the open space (the blank outside the part) is on the left
      const ring: P2[] = [[x[0], y[0]], [x[0], y[1]], [x[1], y[1]], [x[1], y[0]]]
      const segs: Seg2[] = ring.map((p, i) => ({ from: p, to: ring[(i + 1) % 4] }))
      out.push({
        id: `E${out.length}`, side, kind: 'OUTLINE', label: `Part outline, side ${side} (X ${round3(x[0])} to ${round3(x[1])}, Y ${round3(y[0])} to ${round3(y[1])}; the blank outside it)`,
        segs, closed: true, cutterSide: 'OUTSIDE', metal: { lines: [[...ring, ring[0]]], solid: [[ring]] }, floor: null, top: null,
      })
    }
  }
  pockets.forEach((pocket, pi) => {
    if (!pocket.open) return
    pocket.open.chains.forEach((chain, ci) => {
      const ring = chain.segs.flatMap(s => along(s, 1).slice(0, -1))
      const closed = chain.closed
      const ccw = closed && areaOf(ring) > 0
      const xs = ring.map(p => p[0]), ys = ring.map(p => p[1])
      const where = `X ${round3(Math.min(...xs))} to ${round3(Math.max(...xs))}, Y ${round3(Math.min(...ys))} to ${round3(Math.max(...ys))}`
      out.push({
        id: `E${out.length}`, side: pocket.side, kind: !closed ? 'STEP' : ccw ? 'HOLLOW' : 'BOSS',
        label: `${!closed ? 'Step wall' : ccw ? 'Opening edge' : 'Boss edge'} ${pi + 1}.${ci + 1}, ${round3(pocket.top - pocket.floor)} high (${where})`,
        segs: chain.segs, closed, cutterSide: closed && ccw ? 'INSIDE' : 'OUTSIDE', metal: pocket.open!.metal, floor: pocket.floor, top: pocket.top,
      })
    })
  })
  return out
}

/* ───────────────────────── Path helpers ───────────────────────── */

const left = (d: P2): P2 => [-d[1], d[0]]
const dirAt = (s: Seg2, atEnd: boolean): P2 => {
  if (!s.arc) { const l = dist(s.from, s.to); return [(s.to[0] - s.from[0]) / l, (s.to[1] - s.from[1]) / l] }
  const p = atEnd ? s.to : s.from, { c, r, ccw } = s.arc
  const rx = (p[0] - c[0]) / r, ry = (p[1] - c[1]) / r
  return ccw ? [-ry, rx] : [ry, -rx]
}
const pointsOf = (path: Seg2[], step = 1): P2[] => path.flatMap((s, i) => (i === 0 ? along(s, step) : along(s, step).slice(1)))

/**
 * Rounds the sharp internal corners of a cutter-centre path (two straight pieces that meet and turn toward the open
 * side) with an arc of radius `rc`. The path moves away from the wall at those corners, so the cutter never gets closer
 * to the part than before, and a little more metal is left in the corner. A corner whose pieces are too short is left
 * sharp and counted.
 */
export function roundCorners(path: Seg2[], rc: number, closed: boolean): { path: Seg2[]; rounded: number; skipped: number } {
  const n = path.length
  const cuts = path.map(s => ({ ...s }))
  const arcs: (Seg2 | null)[] = path.map(() => null)
  let rounded = 0, skipped = 0
  const space = path.map(s => (s.arc ? 0 : dist(s.from, s.to) / 2))
  const used = path.map(() => 0)
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = path[i], b = path[(i + 1) % n], j = (i + 1) % n
    if (a.arc || b.arc || dist(a.to, b.from) > 1e-3) continue
    const u1 = dirAt(a, true), u2 = dirAt(b, false)
    const cross = u1[0] * u2[1] - u1[1] * u2[0], dot = u1[0] * u2[0] + u1[1] * u2[1]
    if (cross < 1e-6) continue
    const phi = Math.atan2(cross, dot)
    if (phi < 1e-3 || phi > Math.PI - 1e-3) continue
    const t = rc * Math.tan(phi / 2)
    if (used[i] + t > space[i] + 1e-9 || used[j] + t > space[j] + 1e-9) { skipped++; continue }
    used[i] += t; used[j] += t
    const p1: P2 = [a.to[0] - u1[0] * t, a.to[1] - u1[1] * t], p2: P2 = [b.from[0] + u2[0] * t, b.from[1] + u2[1] * t]
    const nrm = left(u1)
    cuts[i].to = p1
    cuts[j].from = p2
    arcs[i] = { from: p1, to: p2, arc: { c: [p1[0] + nrm[0] * rc, p1[1] + nrm[1] * rc], r: rc, ccw: true } }
    rounded++
  }
  return { path: cuts.flatMap((s, i) => (arcs[i] ? [s, arcs[i]!] : [s])), rounded, skipped }
}

/** A lead piece that ends at `S` (in) or starts at `S` (out); `ni` points to the open side */
function leadPiece(kind: 'ARC' | 'LINE', size: number, S: P2, d: P2, ni: P2, into: boolean): Seg2 {
  const al = into ? -1 : 1
  if (kind === 'ARC') {
    const c: P2 = [S[0] + size * ni[0], S[1] + size * ni[1]]
    const far: P2 = [S[0] + size * (ni[0] + al * d[0]), S[1] + size * (ni[1] + al * d[1])]
    const ccw = d[0] * ni[1] - d[1] * ni[0] > 0
    return into ? { from: far, to: S, arc: { c, r: size, ccw } } : { from: S, to: far, arc: { c, r: size, ccw } }
  }
  const far: P2 = [S[0] + size * (Math.sin(LEAD_ANGLE) * ni[0] + al * Math.cos(LEAD_ANGLE) * d[0]), S[1] + size * (Math.sin(LEAD_ANGLE) * ni[1] + al * Math.cos(LEAD_ANGLE) * d[1])]
  return into ? { from: far, to: S } : { from: S, to: far }
}

/* ───────────────────────── Contour along an edge ───────────────────────── */

export interface ContourInput {
  edge: EdgeEntry
  tool: number
  wallStock: number
  floorStock: number
  finishPass: boolean
  stepDown: number
  conventional: boolean
  /** Height of the outer face above Z0 */
  top: number
  edgeSide?: 'INSIDE' | 'OUTSIDE'
  cutDepth?: number
  margin?: number
  lead?: { kind: 'ARC' | 'LINE'; size?: number }
  cornerRound?: number
}
export interface Route {
  /** The wall stock this pass leaves (0 = on size) */
  leaves: number
  /** Where the cutter comes down, and the moves from there (the first move starts at `plunge`) */
  plunge: P2
  moves: Seg2[]
}
export interface ContourPlan {
  /** Heights of the cuts, first (highest) to last */
  levels: number[]
  bottom: number
  routes: Route[]
  notes: string[]
}

/** The path starts in the middle of the longest straight piece (or at the first arc) and runs round to the same point */
function rotated(loop: Seg2[]): { start: P2; body: Seg2[] } {
  const i = loop.reduce((best, seg, j) => !seg.arc && (loop[best].arc || dist(seg.from, seg.to) > dist(loop[best].from, loop[best].to)) ? j : best, 0)
  const first = loop[i]
  const start: P2 = first.arc ? first.from : [(first.from[0] + first.to[0]) / 2, (first.from[1] + first.to[1]) / 2]
  return { start, body: [first.arc ? first : { from: start, to: first.to }, ...loop.slice(i + 1), ...loop.slice(0, i), ...(first.arc ? [] : [{ from: first.from, to: start }])] }
}

export function planContour(i: ContourInput): ContourPlan {
  const { edge, tool } = i, r = tool / 2
  const notes: string[] = []
  if (i.edgeSide && i.edgeSide !== edge.cutterSide) {
    throw new Error(`${edge.id} (${edge.label}) can only be cut on its ${lower(edge.cutterSide)}: that is the open space. The ${lower(i.edgeSide)} is the finished part, and the cutter would cut into it. Choose ${lower(edge.cutterSide)}.`)
  }
  // Heights
  let bottom: number
  if (edge.floor !== null) {
    bottom = edge.floor + i.floorStock
    if (bottom >= i.top - 0.01) throw new Error(`${edge.id}: the wall is only ${round3(i.top - edge.floor)} mm high; with ${i.floorStock} mm left on the floor there is nothing to cut.`)
  } else {
    if (!i.cutDepth) throw new Error(`${edge.id} is the part outline: give how deep to cut from the outer face.`)
    bottom = i.top - i.cutDepth
    const margin = i.margin ?? 0
    if (margin <= i.wallStock + 0.001) throw new Error(`${edge.id}: the blank is ${round3(margin)} mm bigger than the part and ${round3(i.wallStock)} mm is left on the wall, so there is nothing to cut. Give the real margin of the blank, or less wall stock.`)
    if (margin > i.wallStock + tool + 0.001) throw new Error(`${edge.id}: the blank is ${round3(margin)} mm bigger than the part, but one contour pass with Ø${tool} reaches only ${round3(i.wallStock + tool)} mm from the wall. Rough the rest with another operation first, or use a bigger cutter.`)
  }
  const thick = i.top - bottom
  const count = Math.max(1, Math.ceil(thick / i.stepDown - 1e-9))
  const levels = Array.from({ length: count }, (_, k) => round3(i.top - thick * (k + 1) / count))

  // Passes: rough ones leave the wall stock, then (if asked) one on size
  const offsets: { off: number; leaves: number }[] = i.wallStock > 0
    ? [{ off: r + i.wallStock, leaves: i.wallStock }, ...(i.finishPass ? [{ off: r, leaves: 0 }] : [])]
    : [{ off: r, leaves: 0 }]
  if (i.wallStock > 0 && !i.finishPass) notes.push(`${edge.id}: ${round3(i.wallStock)} mm is left on the wall (no finish pass chosen).`)

  const routes: Route[] = []
  const sg = i.conventional ? -1 : 1
  for (const { off, leaves } of offsets) {
    const raw = offsetLoop(edge.segs, off, edge.closed)
    if (!raw?.length) throw new Error(`${edge.id}: a Ø${tool} cutter cannot follow this edge; its corners are tighter than the cutter. Use a smaller cutter.`)
    let path = raw
    if (i.cornerRound) {
      const rr = roundCorners(raw, i.cornerRound, edge.closed)
      path = rr.path
      if (rr.rounded) notes.push(`${edge.id}: ${rr.rounded} sharp internal corner(s) rounded with R${i.cornerRound} on the pass that ${leaves ? 'leaves stock' : 'is on size'}; a little metal stays in each corner.`)
      if (rr.skipped) notes.push(`${edge.id}: ${rr.skipped} corner(s) are too short to round with R${i.cornerRound} and stay sharp.`)
    }
    // Every point of the cutter-centre path must be at least one radius (plus the stock) from anything that stays
    const free = (p: P2) => metalClearance(p, edge.metal) >= off - FLAT
    for (const s of path) {
      for (const p of along(s, 0.5)) {
        if (!free(p)) throw new Error(`${edge.id}: the cutter would touch metal that stays, near X${round3(p[0])} Y${round3(p[1])}. Use a smaller cutter or leave more stock.`)
      }
    }
    const run = i.conventional ? reverse(path) : path
    routes.push({ leaves, ...routeOf(run, edge, i, off, sg, free, notes) })
  }
  return { levels, bottom: round3(bottom), routes, notes }
}

/** Lead-in and lead-out (or the run-on past the ends of an open edge) around a path, kept in free space */
function routeOf(run: Seg2[], edge: EdgeEntry, i: ContourInput, off: number, sg: 1 | -1, free: (p: P2) => boolean, notes: string[]): Omit<Route, 'leaves'> {
  const r = i.tool / 2
  const into = (d: P2): P2 => { const l = left(d); return [sg * l[0], sg * l[1]] }
  const lead = i.lead
  const ok = (seg: Seg2) => along(seg, 0.5).every(free)
  if (edge.closed) {
    const { start, body } = rotated(run)
    if (lead) {
      const dIn = dirAt(body[0], false), dOut = dirAt(body[body.length - 1], true)
      const base = lead.size ?? Math.max(1, 0.5 * i.tool)
      for (const size of [base, base / 2, base / 4]) {
        const a = leadPiece(lead.kind, size, start, dIn, into(dIn), true), b = leadPiece(lead.kind, size, start, dOut, into(dOut), false)
        if (ok(a) && ok(b)) { notes.push(`${edge.id}: ${lead.kind === 'ARC' ? `tangent arc of radius ${size}` : `${size} mm line`} in and out.`); return { plunge: a.from, moves: [a, ...body, b] } }
      }
      notes.push(`${edge.id}: no room for the lead-in you asked for; the cutter comes down on the path itself.`)
    }
    return { plunge: start, moves: body }
  }
  // An open edge: run on past both ends where the way is clear, so the cutter comes in and leaves in the open
  const first = run[0], last = run[run.length - 1]
  if (lead) {
    const dIn = dirAt(first, false), dOut = dirAt(last, true)
    const base = lead.size ?? Math.max(1, 0.5 * i.tool)
    for (const size of [base, base / 2, base / 4]) {
      const a = leadPiece(lead.kind, size, first.from, dIn, into(dIn), true), b = leadPiece(lead.kind, size, last.to, dOut, into(dOut), false)
      if (ok(a) && ok(b)) { notes.push(`${edge.id}: ${lead.kind === 'ARC' ? `tangent arc of radius ${size}` : `${size} mm line`} in and out.`); return { plunge: a.from, moves: [a, ...run, b] } }
    }
    notes.push(`${edge.id}: no room for the lead-in you asked for; the cutter runs on in a straight line instead.`)
  }
  const a = dirAt(first, false), b = dirAt(last, true)
  const before: Seg2 = { from: [first.from[0] - a[0] * (r + 1), first.from[1] - a[1] * (r + 1)], to: first.from }
  const after: Seg2 = { from: last.to, to: [last.to[0] + b[0] * (r + 1), last.to[1] + b[1] * (r + 1)] }
  const moves = [...(ok(before) ? [before] : []), ...run, ...(ok(after) ? [after] : [])]
  if (!ok(before)) notes.push(`${edge.id}: no clear run-on before the edge; the cutter comes down at its start.`)
  return { plunge: moves[0].from, moves }
}

/* ───────────────────────── Face milling inside a boundary ───────────────────────── */

export interface FaceInput {
  /** The boundary, in any order of corners */
  ring: P2[]
  tool: number
  /** Share of the cutter diameter between two cuts */
  stepOver: number
  stock: number
  stepDown: number
  pattern: 'ZIG' | 'ZIGZAG' | 'OFFSET'
  overrun: number
  conventional: boolean
  top: number
  /** Is there only air (no metal that stays) at this point? Asked for the lowest cut. */
  air: (p: P2) => boolean
}
export interface FacePlan {
  levels: number[]
  /** ZIG and ZIGZAG: straight cuts in the order they are made; OFFSET: closed loops from the outside in */
  rows: [P2, P2][]
  /** Zig-zag: the row starts where the one before ended, joined at the cut (true) or by a lift (false) */
  joins: boolean[]
  loops: Seg2[][]
  /** Area of the boundary the cutter cannot reach (mm², estimated on a grid), and the notes */
  leftArea: number
  notes: string[]
}

const circle24 = Array.from({ length: 24 }, (_, k) => [Math.cos(k * Math.PI / 12), Math.sin(k * Math.PI / 12)] as P2)

/** Orients a typed boundary counter clockwise and removes repeated points */
export const boundaryRing = (pts: P2[]): P2[] => {
  const clean = pts.filter((p, k) => dist(p, pts[(k + pts.length - 1) % pts.length]) > 1e-6)
  return areaOf(clean) < 0 ? [...clean].reverse() : clean
}

export function planFace(i: FaceInput): FacePlan {
  const r = i.tool / 2, ring = boundaryRing(i.ring), rings = [ring]
  if (ring.length < 3 || Math.abs(areaOf(ring)) < 1e-6) throw new Error('the boundary needs at least three corners that enclose an area.')
  const notes: string[] = []
  const thick = i.stock
  const count = Math.max(1, Math.ceil(thick / i.stepDown - 1e-9))
  const levels = Array.from({ length: count }, (_, k) => round3(i.top - thick * (k + 1) / count))
  const onBoundary = (p: P2) => inside(p, rings) || clearance(p, rings) < 1e-7
  /** The whole cutter disc: what is outside the boundary must be air */
  const discFree = (p: P2) => circle24.every(([cx, cy]) => { const q: P2 = [p[0] + r * cx, p[1] + r * cy]; return onBoundary(q) || i.air(q) })
  const centreOk = (p: P2) => onBoundary(p) && discFree(p)

  const xs = ring.map(p => p[0]), ys = ring.map(p => p[1])
  const rows: [P2, P2][] = [], loops: Seg2[][] = [], joins: boolean[] = []
  const swept: P2[] = []

  if (i.pattern === 'OFFSET') {
    if (i.overrun > 0) throw new Error('the offset pattern stays inside the boundary: set the overrun to 0, or use zig or zig-zag.')
    const segs: Seg2[] = ring.map((p, k) => ({ from: p, to: ring[(k + 1) % ring.length] }))
    const step = i.stepOver * i.tool
    let d = r, last = -1
    for (let k = 0; k < 400; k++, d += step) {
      const loop = offsetLoop(segs, d)
      if (!loop?.length) break
      loops.push(i.conventional ? reverse(loop) : loop); last = d
    }
    // A strip may be left in the middle, narrower than one step
    const mid = offsetLoop(segs, last + step / 2)
    if (last >= 0 && mid?.length) loops.push(i.conventional ? reverse(mid) : mid)
    if (!loops.length) throw new Error(`the cutter (Ø${i.tool}) does not fit in the boundary.`)
    for (const l of loops) swept.push(...pointsOf(l, 0.5))
  } else {
    const swap = Math.max(...ys) - Math.min(...ys) > Math.max(...xs) - Math.min(...xs)
    const at = (a: number, b: number): P2 => swap ? [b, a] : [a, b]
    const [al, ac] = swap ? [ys, xs] : [xs, ys]
    const aLo = Math.min(...al), aHi = Math.max(...al), bLo = Math.min(...ac), bHi = Math.max(...ac)
    /** Where between a good and a bad value the test changes (30 halvings) */
    const refine = (good: number, bad: number, test: (v: number) => boolean) => {
      for (let k = 0; k < 30; k++) { const m = (good + bad) / 2; if (test(m)) good = m; else bad = m }
      return good
    }
    const runsAt = (b: number): [number, number][] => {
      const out: [number, number][] = []
      let from: number | null = null, prev = aLo
      for (let a = aLo; a <= aHi + 1e-9; a += 0.25) {
        const ok = centreOk(at(a, b))
        if (ok && from === null) from = a === aLo ? a : refine(a, a - 0.25, v => centreOk(at(v, b)))
        if (!ok && from !== null) { out.push([from, refine(prev, a, v => centreOk(at(v, b)))]); from = null }
        prev = a
      }
      if (from !== null) out.push([from, Math.min(prev, aHi)])
      return out.filter(([s, e]) => e - s >= 0.05)
    }
    let bFirst: number | null = null, bLast: number | null = null
    for (let b = bLo; b <= bHi + 1e-9; b += 0.25) {
      if (!runsAt(b).length) continue
      if (bFirst === null) bFirst = b === bLo ? b : refine(b, b - 0.25, v => runsAt(v).length > 0)
      bLast = b
    }
    if (bFirst === null || bLast === null) throw new Error(`the cutter (Ø${i.tool}) does not fit in the boundary. Metal that stays lies outside it, so the cutter must stay inside by its radius; use a smaller cutter.`)
    if (bLast < bHi - 1e-9) { const e = refine(bLast, Math.min(bHi, bLast + 0.25), v => runsAt(v).length > 0); bLast = e }
    const nRows = Math.max(1, Math.ceil((bLast - bFirst) / (i.stepOver * i.tool) - 1e-6) + 1)
    for (let k = 0; k < nRows; k++) {
      const b = nRows === 1 ? (bFirst + bLast) / 2 : bFirst + (bLast - bFirst) * k / (nRows - 1)
      let runs = runsAt(b)
      if (!runs.length) continue
      // The overrun: the cutter centre runs on past both ends of the cut. It is refused where that would reach metal.
      if (i.overrun > 0) {
        runs = runs.map(([s, e]) => {
          for (const [end, sgn] of [[s, -1], [e, 1]] as const) {
            if (!centreOkFar(at(end + sgn * i.overrun, b))) {
              let safe = 0
              for (let ov = 0.1; ov < i.overrun; ov += 0.1) if (centreOkFar(at(end + sgn * ov, b))) safe = ov; else break
              const p = at(end + sgn * i.overrun, b)
              throw new Error(`an overrun of ${i.overrun} mm would put the cutter into metal that stays, near X${round3(p[0])} Y${round3(p[1])}. ${safe > 0 ? `The most that is safe there is ${round3(safe)} mm.` : 'No overrun is safe there.'} Set a smaller overrun, or 0.`)
            }
          }
          return [s - i.overrun, e + i.overrun] as [number, number]
        })
      }
      const ordered = i.pattern === 'ZIGZAG' && k % 2 === 1 ? [...runs].reverse().map(([s, e]): [number, number] => [e, s]) : runs
      for (const [s, e] of ordered) rows.push([at(s, b), at(e, b)])
    }
    for (const [from, to] of rows) swept.push(...along({ from, to }, 0.25))
    rows.forEach(([from], ri) => {
      const prev = ri > 0 ? rows[ri - 1][1] : null
      joins.push(i.pattern === 'ZIGZAG' && !!prev && dist(prev, from) <= i.stepOver * i.tool * 1.001 + 1e-6 && along({ from: prev, to: from }, 0.25).every(centreOkFar))
    })
    notes.push(i.pattern === 'ZIGZAG' ? 'Zig-zag: rows alternate direction, so the cut is climb on one row and conventional on the next.' : 'Zig: every row is cut the same way, with a lift between rows.')

    /** The centre may be outside the boundary by the overrun: only the cutter disc has to be in air there */
    function centreOkFar(p: P2) { return circle24.every(([cx, cy]) => { const q: P2 = [p[0] + r * cx, p[1] + r * cy]; return onBoundary(q) || i.air(q) }) && (onBoundary(p) || i.air(p)) }
  }

  // How much of the boundary is out of reach? (the corners of a round cutter, narrow places)
  const step = Math.max(0.5, Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 120)
  let missed = 0
  for (let x = Math.min(...xs) + step / 2; x < Math.max(...xs); x += step) {
    for (let y = Math.min(...ys) + step / 2; y < Math.max(...ys); y += step) {
      if (!inside([x, y], rings)) continue
      if (!swept.some(q => Math.hypot(q[0] - x, q[1] - y) <= r + 0.001)) missed++
    }
  }
  const leftArea = round3(missed * step * step)
  if (leftArea > 0) notes.push(`About ${leftArea} mm² of the boundary is out of the cutter's reach (the sharp corners of a round cutter's path, or narrow places). It is left uncut.`)
  return { levels, rows, joins, loops, leftArea, notes }
}

/* ───────────────────────── Putting it into the program ───────────────────────── */

interface Heights { engage: number; retractZ: number; clearZ: number }
function heights(c: ExtraCtx, p: PlanarParams, side: Side): Heights {
  const top = c.tops[side], safe = forSide(c.base, side).safeZ
  const engage = p.engage ?? 1
  const retract = p.retract ?? R_PLANE
  if (retract < 1) fail(c.at, 'the retract plane must be at least 1 mm above the outer face, or the cutter could drag across the part between passes.')
  const retractZ = round3(top + retract)
  const clearZ = round3(p.clearance ?? Math.min(safe, retractZ + 5))
  if (clearZ < retractZ - 0.001) fail(c.at, `the clearance plane (Z${clearZ}) is below the retract plane (Z${retractZ}). Raise it, or lower the retract height.`)
  if (clearZ > safe + 0.001) fail(c.at, `the clearance plane (Z${clearZ}) is above the safe height of side ${side} (Z${safe}). Lower it, or raise the safe height in the setup.`)
  return { engage, retractZ, clearZ }
}

const feedOf = (b: Block, c: ExtraCtx, rpm: number) => c.op.feed ?? Math.max(1, Math.round(rpm * b.s.flutes * b.s.feedPerTooth))

/** A rapid up or down, left out when the cutter is there already */
function lift(b: Block, z: number) { if (Math.abs(b.z - z) > 1e-6) b.rapidZ(z) }

function emit(b: Block, seg: Seg2, feed: number) {
  if (seg.arc) b.arc(seg.to, seg.arc.c, seg.arc.ccw, feed)
  else b.line(seg.to, feed)
}

/** Down to the cut: rapid over the retract plane, down to `above` + engage, then at the plunge feed */
function comeDown(b: Block, h: Heights, at: P2, above: number, z: number, plunge: number) {
  lift(b, h.retractZ)
  b.rapidXY(at)
  lift(b, Math.min(h.retractZ, round3(above + h.engage)))
  b.line(at, plunge, z)
}

const paramsOf = (c: ExtraCtx): PlanarParams => c.op.planar ?? {}
const stepOverOf = (c: ExtraCtx) => Math.min(0.95, Math.max(0.1, c.base.stepOver))

/** The edges picked for a contour: only edges (E…), all on one side */
function pickedEdges(c: ExtraCtx): EdgeEntry[] {
  if (c.op.features.some(id => !id.startsWith('E'))) fail(c.at, 'choose edges, not holes or pockets.')
  const all = edgeList(c.part.pockets, { A: c.part.extentBy.A, B: sideExtentOf(c.part.extentBy.B) })
  const out = c.op.features.map((id) => {
    const e = all.find(x => x.id === id)
    if (!e) return fail(c.at, `${id} is not an edge of this model any more. Choose it again.`)
    return e as EdgeEntry
  })
  if (!out.length) fail(c.at, 'no edge is chosen.')
  return out
}
/** extentBy of side B is stored as seen from end A; the edges are made as seen from the side */
const sideExtentOf = (e: Extent): Extent => ({ x: e.x, y: [-e.y[1], -e.y[0]] })

export function planarContour(c: ExtraCtx): ExtraSide[] {
  const { op, at, base } = c
  const p = paramsOf(c)
  if (!op.toolDia) fail(at, 'give the cutter diameter.')
  const edges = pickedEdges(c)
  if (op.side && edges.some(e => e.side !== op.side)) fail(at, `the chosen edge(s) are not all on side ${op.side}.`)
  const out: ExtraSide[] = []
  for (const side of (['A', 'B'] as const).filter(s => edges.some(e => e.side === s))) {
    const s = forSide(base, side)
    const b = new Block(s, c.tops[side])
    const h = heights(c, p, side)
    const rpm = rpmFor(c, op.toolDia!, s.millSpeed, 6000)
    const feed = feedOf(b, c, rpm), plunge = Math.max(1, Math.round(feed / 3))
    const jobs = edges.filter(e => e.side === side).map((edge) => {
      try {
        return { edge, plan: planContour({
          edge, tool: op.toolDia!, wallStock: p.wallStock ?? 0, floorStock: p.floorStock ?? 0, finishPass: !!p.finishPass,
          stepDown: op.stepDown ?? s.stepDown, conventional: !!s.conventional, top: c.tops[side], edgeSide: p.edgeSide,
          cutDepth: p.cutDepth, margin: p.margin, lead: p.lead && p.lead !== 'NONE' ? { kind: p.lead, size: p.leadSize } : undefined, cornerRound: p.cornerRound,
        }) }
      } catch (e) { return fail(at, (e as Error).message) }
    })
    b.tool(op.toolNo, `END MILL ${round3(op.toolDia!)}`, rpm, () => {
      for (const { edge, plan } of jobs) {
        lift(b, h.clearZ)
        for (const route of plan.routes) {
          plan.levels.forEach((z, k) => {
            comeDown(b, h, route.plunge, k === 0 ? c.tops[side] : plan.levels[k - 1], z, plunge)
            for (const seg of route.moves) emit(b, seg, feed)
            lift(b, h.retractZ)
          })
          b.paths.push(pointsOf(route.moves, 0.5))
        }
        b.outlines.push(pointsOf(edge.segs, 0.5))
        lift(b, h.clearZ)
      }
    })
    for (const { edge, plan } of jobs) {
      b.notes.push(...plan.notes)
      b.notes.push(`${edge.id}: ${plan.routes.length} pass(es) at ${plan.levels.length} level(s) down to Z${plan.bottom}${edge.floor !== null && (p.floorStock ?? 0) > 0 ? `, ${round3(p.floorStock!)} mm left on the floor` : ''}. Engage ${h.engage} mm, retract plane Z${h.retractZ}, clearance plane Z${h.clearZ}.`)
    }
    b.notes.push('Contour: the open side of each edge must already be clear (roughed or air), the cutter comes down beside the wall at a slow feed. Cutter centre on the path, no G41 / G42.')
    out.push(b.result(side))
  }
  return out
}

/** Is there only air here, at height `z` (nothing of the part that stays)? */
export function airAt(c: ExtraCtx, side: Side, z: number): (p: P2) => boolean {
  const ext = c.part.extentBy[side], e = side === 'A' ? ext : sideExtentOf(ext)
  const mine = c.part.pockets.filter(x => x.side === side).map(k => ({ k, rings: k.open ? [polygonOf(k.loops[0])] : k.loops.map(polygonOf) }))
  return (p: P2) => {
    if (p[0] < e.x[0] - 0.001 || p[0] > e.x[1] + 0.001 || p[1] < e.y[0] - 0.001 || p[1] > e.y[1] + 0.001) return true
    return mine.some(({ k, rings }) => {
      if (k.floor >= z - 0.01) return false
      if (k.open) return inside(p, rings) && !k.open.metal.solid.some(rr => inside(p, rr))
      return (k.through || k.top >= z - 0.01) && inside(p, rings)
    })
  }
}

export function planarFace(c: ExtraCtx): ExtraSide[] {
  const { op, at, base } = c
  const p = paramsOf(c)
  if (!op.toolDia) fail(at, 'give the face cutter diameter.')
  if (!op.stock || op.stock <= 0) fail(at, 'give how much to take off the face (stock, mm).')
  let side: Side, ring: P2[], top: number, floorLimit = -Infinity
  const picked = c.op.features
  if (picked.length) {
    if (picked.length > 1) fail(at, 'choose one boss edge as the boundary, or none and type the boundary.')
    const e = pickedEdges(c)[0]
    if (e.kind !== 'BOSS') fail(at, `${e.id} is not a boss: the boundary of a face must be a closed edge that stands all round (a boss), or a typed boundary.`)
    side = e.side
    ring = e.segs.flatMap(sg => along(sg, 1e9).slice(0, -1))
    top = c.tops[side]
    floorLimit = e.floor!
  } else {
    if (!p.boundary || p.boundary.length < 3) fail(at, 'type the boundary (at least three corners, X Y from the work zero), or choose a boss edge.')
    if (!op.side) fail(at, 'choose the side to face.')
    side = op.side!
    ring = p.boundary!
    top = c.tops[side]
  }
  const s = forSide(base, side)
  const zBottom = top - op.stock!
  if (zBottom <= floorLimit + 0.01) fail(at, `${round3(op.stock!)} mm off the top reaches the floor beside the boss (Z${round3(floorLimit)}). Take less.`)
  const part = c.part
  if (zBottom < top - (part.zMax - part.zMin) - 0.01) fail(at, 'that is deeper than the part.')
  const b = new Block(s, top)
  const h = heights(c, p, side)
  const rpm = rpmFor(c, op.toolDia!, s.millSpeed, 3500)
  const feed = feedOf(b, c, rpm), plunge = Math.max(1, Math.round(feed / 3))
  let plan: FacePlan
  try {
    plan = planFace({
      ring, tool: op.toolDia!, stepOver: stepOverOf(c), stock: op.stock!, stepDown: op.stepDown ?? s.stepDown, pattern: p.pattern ?? 'ZIGZAG',
      overrun: p.overrun ?? 0, conventional: !!s.conventional, top, air: airAt(c, side, zBottom),
    })
  } catch (e) { return fail(at, (e as Error).message) }
  const pattern = p.pattern ?? 'ZIGZAG'
  b.tool(op.toolNo, `FACE MILL ${round3(op.toolDia!)}`, rpm, () => {
    lift(b, h.clearZ)
    plan.levels.forEach((z, k) => {
      const above = k === 0 ? top : plan.levels[k - 1]
      if (pattern === 'OFFSET') {
        plan.loops.forEach((loop, li) => {
          if (li === 0) comeDown(b, h, loop[0].from, above, z, plunge)
          else b.line(loop[0].from, feed)
          for (const seg of loop) emit(b, seg, feed)
        })
        lift(b, h.retractZ)
      } else {
        plan.rows.forEach(([from, to], ri) => {
          // Zig-zag joins the end of one row to the start of the next at the cut, where the cutter stays in air or inside the boundary
          if (plan.joins[ri]) b.line(from, feed)
          else comeDown(b, h, from, above, z, plunge)
          b.line(to, feed)
          if (!plan.joins[ri + 1]) lift(b, h.retractZ)
        })
      }
      lift(b, h.retractZ)
    })
    lift(b, h.clearZ)
  })
  b.paths.push(...(pattern === 'OFFSET' ? plan.loops.map(l => pointsOf(l, 0.5)) : plan.rows.map(([f, t]) => [f, t])))
  b.outlines.push(boundaryRing(ring))
  b.notes.push(`Boundary face milling (${pattern === 'OFFSET' ? 'offset inward' : pattern === 'ZIG' ? 'zig' : 'zig-zag'}): ${plan.levels.length} level(s) down to Z${round3(zBottom)}, overrun ${p.overrun ?? 0} mm, ${plan.rows.length || plan.loops.length} ${plan.rows.length ? 'row(s)' : 'loop(s)'}. Engage ${h.engage} mm, retract plane Z${h.retractZ}, clearance plane Z${h.clearZ}.`, ...plan.notes)
  b.notes.push('Boundary face milling: the cutter may come down in the stock at the start of a row when the row does not begin in the open; use a cutter that cuts at its centre or run the first row from outside.')
  return [b.result(side)]
}

export function floorClean(c: ExtraCtx): ExtraSide[] {
  const { op, at, base } = c
  const p = paramsOf(c)
  const tool = op.toolDia
  if (!tool) fail(at, 'give the cutter diameter.')
  if (!p.floorStock || p.floorStock <= 0) fail(at, 'give how much is left on the floor by the roughing (floor stock, mm): this operation cuts that layer.')
  if (c.op.features.some(id => !id.startsWith('P'))) fail(at, 'choose pockets, not holes or edges.')
  const picked = c.op.features.map(id => ({ id, pocket: c.part.pockets[Number(id.slice(1))] }))
  if (!picked.length) fail(at, 'no pocket is chosen.')
  const out: ExtraSide[] = []
  for (const side of (['A', 'B'] as const).filter(sd => picked.some(x => x.pocket?.side === sd))) {
    const s = forSide(base, side)
    const b = new Block(s, c.tops[side])
    const h = heights(c, p, side)
    const rpm = rpmFor(c, tool!, s.millSpeed, 6000)
    const feed = feedOf(b, c, rpm), plunge = Math.max(1, Math.round(feed / 3))
    const wall = p.wallStock ?? s.allowance
    const jobs: { id: string; pocket: Pocket; rows: [P2, P2][]; loops: Seg2[][]; levels: number[]; left: boolean }[] = []
    for (const { id, pocket } of picked.filter(x => x.pocket?.side === side)) {
      if (!pocket) fail(at, `${id} is not on this model any more. Choose it again.`)
      if (pocket.through) fail(at, `${id} goes right through: it has no floor to clean.`)
      if (!c.cut(side).includes(pocket)) fail(at, `${id} has not been milled earlier in the list. Rough it first (a milling operation that leaves ${round3(p.floorStock!)} mm on the floor), then clean the floor.`)
      const path = pocket.open ? openPath(pocket, tool!, stepOverOf(c), wall) : pocketPath(pocket, tool!, stepOverOf(c), wall)
      if (!path) fail(at, `${id}: a Ø${tool} cutter does not fit this floor with ${round3(wall)} mm left on the walls. Use a smaller cutter.`)
      let loops = wall > 0 && path!.semi.length ? path!.semi : path!.finish
      let rounded = 0
      if (p.cornerRound) {
        loops = loops.map((l) => { const r = roundCorners(l, p.cornerRound!, true); rounded += r.rounded; return r.path })
        if (rounded) b.notes.push(`${id}: ${rounded} sharp internal corner(s) of the outline pass rounded with R${p.cornerRound}.`)
      }
      if (s.conventional) loops = loops.map(reverse)
      const thick = p.floorStock!
      const n = Math.max(1, Math.ceil(thick / (op.stepDown ?? s.stepDown) - 1e-9))
      const levels = Array.from({ length: n }, (_, k) => round3(pocket.floor + thick * (n - 1 - k) / n)) 
      jobs.push({ id, pocket, rows: path!.rows, loops, levels, left: !!path!.left })
      if (path!.left) b.notes.push(`${id}: some of the floor is out of reach of this cutter and stays as it is.`)
    }
    b.tool(op.toolNo, `END MILL ${round3(tool!)}`, rpm, () => {
      for (const job of jobs) {
        const { pocket } = job
        const layerTop = pocket.floor + p.floorStock!
        lift(b, h.clearZ)
        job.levels.forEach((z, k) => {
          const above = k === 0 ? layerTop : job.levels[k - 1]
          let prev: P2 | null = null
          for (const [from, to] of job.rows) {
            const join = prev && !pocket.open && linkIsFree(pocket, prev, from, tool!, wall)
            if (join) b.line(from, feed)
            else comeDown(b, h, from, above, z, plunge)
            b.line(to, feed)
            prev = to
          }
          if (job.rows.length) lift(b, h.retractZ)
          for (const loop of job.loops) {
            comeDown(b, h, loop[0].from, above, z, plunge)
            for (const seg of loop) emit(b, seg, feed)
            lift(b, h.retractZ)
          }
        })
        lift(b, h.clearZ)
        b.paths.push(...job.rows.map(([f, t]) => [f, t]), ...job.loops.map(l => pointsOf(l, 0.5)))
        b.outlines.push(...pocket.loops.map(polygonOf))
      }
    })
    for (const j of jobs) b.notes.push(`${j.id}: floor Z${round3(j.pocket.floor)} cleaned in ${j.levels.length} cut(s) from ${round3(p.floorStock!)} mm of stock, ${round3(wall)} mm kept off the walls. Engage ${h.engage} mm, retract plane Z${h.retractZ}, clearance plane Z${h.clearZ}.`)
    b.notes.push('Flat-floor cleanup: it trusts that the roughing left only the floor stock you gave; it cannot see the stock.')
    out.push(b.result(side))
  }
  return out
}
