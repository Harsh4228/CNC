// Pattern, mirror and order of the features of one by-hand operation (VMC). Pure functions on part data, like
// zero.ts shiftPart: the picked holes and pockets are COPIED to new places in the part data (already at the work zero),
// and the operation then cuts the originals and the copies like any other features. Nothing in the code text is edited.
//
//   Linear pattern    copy k is the original moved by k * (dx, dy), k = 0 .. count-1
//   Circular pattern  copy k is the original turned by k * step degrees about (cx, cy), counter-clockwise from above
//   Mirror            about the X axis of the work zero (Y becomes -Y), the Y axis (X becomes -X), or both (4 quadrants)
//
// Coordinates are those of the work zero as seen from the side of the feature (side B is already turned over). The
// pattern is made first, then the mirror is applied to the whole pattern. A copy that lands outside the block, on
// another hole, or inside another pocket is refused in words. Copies on top of an existing identical feature are not
// made twice: the operation uses the one already in the model.
import type { Hole } from './features'
import { round3 } from './features'
import { type P2, type Pocket, type Seg2, inside, polygonOf } from './pockets'
import { type ShiftedPart, type Side, sideExtent } from './zero'

export type Pattern =
  | { kind: 'LINEAR'; count: number; dx: number; dy: number }
  | { kind: 'CIRCULAR'; count: number; step: number; cx?: number; cy?: number }
export type MirrorAbout = 'X' | 'Y' | 'XY'
/** Turn the copies about (cx, cy), counter-clockwise from above, and / or grow or shrink them about the same kind of point */
export interface Rotate { angle: number; cx?: number; cy?: number }
export interface Scale { factor: number; cx?: number; cy?: number }
export interface TransformSpec { pattern?: Pattern; mirror?: MirrorAbout; rotate?: Rotate; scale?: Scale }

/** Scale may only change the size by a factor in this range, and only closed pockets get a new size (a hole keeps its diameter) */
export const SCALE_MIN = 0.25
export const SCALE_MAX = 4

/** A way of moving a point, and whether it turns the part over (a mirror) */
interface Move { map: (p: P2) => P2; mirrored: boolean; /** size factor of the move (1 = same size) */ scale?: number }
const IDENTITY: Move = { map: p => p, mirrored: false }
const clean = (v: number) => round3(v) + 0 // -0 -> 0

/** The moves of the pattern, the original first */
export function patternMoves(pattern: Pattern | undefined): Move[] {
  if (!pattern) return [IDENTITY]
  if (!Number.isInteger(pattern.count) || pattern.count < 2) throw new Error('A pattern needs at least 2 places (the original and one copy).')
  if (pattern.kind === 'LINEAR') {
    if (!pattern.dx && !pattern.dy) throw new Error('A linear pattern needs a step: give a distance in X or Y.')
    return Array.from({ length: pattern.count }, (_, k): Move => ({ map: p => [clean(p[0] + k * pattern.dx), clean(p[1] + k * pattern.dy)], mirrored: false }))
  }
  if (!pattern.step) throw new Error('A circular pattern needs an angle between copies.')
  if (Math.abs(pattern.step) * (pattern.count - 1) > 360 + 1e-9) throw new Error(`${pattern.count} copies ${pattern.step}° apart go more than once round the circle, so copies would lie on each other. Use fewer copies or a smaller angle.`)
  const [cx, cy] = [pattern.cx ?? 0, pattern.cy ?? 0]
  return Array.from({ length: pattern.count }, (_, k): Move => {
    const a = (k * pattern.step * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a)
    return { map: (p) => { const dx = p[0] - cx, dy = p[1] - cy; return [clean(cx + dx * c - dy * s), clean(cy + dx * s + dy * c)] }, mirrored: false }
  })
}

/**
 * Rotate and scale: for each pattern move one more place, the same place turned and / or resized about the point given.
 * The original and the pattern stay as they are, so a rotate or a scale always ADDS places (it never moves the model's own feature).
 */
function withRotateScale(base: Move[], spec: TransformSpec): Move[] {
  const { rotate, scale } = spec
  if (!rotate && !scale) return base
  if (rotate && (!Number.isFinite(rotate.angle) || !rotate.angle || Math.abs(rotate.angle) > 360)) throw new Error('Rotate needs an angle between -360 and 360 degrees, not 0.')
  if (scale && (!(scale.factor >= SCALE_MIN) || scale.factor > SCALE_MAX || scale.factor === 1)) throw new Error(`Scale needs a factor from ${SCALE_MIN} to ${SCALE_MAX}, not 1. A bigger change is not made: the cutter, the walls and the block would no longer match.`)
  const f = scale?.factor ?? 1
  const a = ((rotate?.angle ?? 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a)
  const [rx, ry] = [rotate?.cx ?? 0, rotate?.cy ?? 0], [sx, sy] = [scale?.cx ?? 0, scale?.cy ?? 0]
  const turn = (p: P2): P2 => rotate ? [clean(rx + (p[0] - rx) * c - (p[1] - ry) * s), clean(ry + (p[0] - rx) * s + (p[1] - ry) * c)] : p
  const size = (p: P2): P2 => scale ? [clean(sx + (p[0] - sx) * f), clean(sy + (p[1] - sy) * f)] : p
  return [...base, ...base.map((m): Move => ({ map: p => size(turn(m.map(p))), mirrored: m.mirrored, scale: (m.scale ?? 1) * f }))]
}

/** Every move: each pattern move, then (if asked) the same mirrored about X, about Y, or both */
export function allMoves(spec: TransformSpec): Move[] {
  const pat = patternMoves(spec.pattern)
  const base = withRotateScale(pat, spec)
  if (!spec.mirror) return base
  const flips: Move[] = [{ map: p => [p[0], clean(-p[1])], mirrored: true }]
  if (spec.mirror === 'Y') flips[0] = { map: p => [clean(-p[0]), p[1]], mirrored: true }
  if (spec.mirror === 'XY') flips.push({ map: p => [clean(-p[0]), p[1]], mirrored: true }, { map: p => [clean(-p[0]), clean(-p[1])], mirrored: false })
  return [...base, ...base.flatMap(m => flips.map((f): Move => ({ map: p => f.map(m.map(p)), mirrored: m.mirrored !== f.mirrored })))]
}

const moveSeg = (s: Seg2, m: Move): Seg2 => ({
  from: m.map(s.from), to: m.map(s.to), ...(s.arc && { arc: { ...s.arc, c: m.map(s.arc.c), ...(m.scale && m.scale !== 1 && { r: round3(s.arc.r * m.scale) }) } }),
})
/** A loop moved; a mirror reverses the walk (so an outline stays counter-clockwise) and each piece's ends, which keeps every arc's direction */
const moveLoop = (loop: Seg2[], m: Move): Seg2[] => {
  const moved = loop.map(s => moveSeg(s, m))
  return m.mirrored ? moved.reverse().map(s => ({ ...s, from: s.to, to: s.from })) : moved
}

export interface TransformResult {
  part: ShiftedPart
  /** The ids to cut: the originals and the copies, in the order the copies were made */
  ids: string[]
  notes: string[]
}

const same = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.005

/**
 * The part with copies of the chosen holes and pockets added at the end of its lists, so the ids of what is already
 * there do not change. `ids` are the picked features (H0, P1 ...), already seen from the work zero.
 */
export function transformFeatures(part: ShiftedPart, ids: string[], spec: TransformSpec, toolDia?: number): TransformResult {
  if (part.turned) throw new Error('Patterns and mirrors are for milled parts, not turned parts.')
  if (!spec.pattern && !spec.mirror && !spec.rotate && !spec.scale) return { part, ids, notes: [] }
  const moves = allMoves(spec)
  const holes: Hole[] = [...part.holes], pockets: Pocket[] = [...part.pockets]
  const out: string[] = []
  const notes: string[] = []
  let made = 0, existing = 0

  for (const id of ids) {
    if (id.startsWith('H')) {
      const hole = part.holes[Number(id.slice(1))]
      if (!hole || hole.side === 'R') throw new Error(`${id} is not a hole on a flat side of this model.`)
      for (const [k, m] of moves.entries()) {
        if (k === 0) { out.push(id); continue }
        const at = m.map([hole.x, hole.y])
        const copy: Hole = { ...hole, x: at[0], y: at[1] }
        const found = holes.findIndex(h => h.side === hole.side && same([h.x, h.y], at) && Math.abs(h.dia - hole.dia) < 0.01 && Math.abs(h.top - hole.top) < 0.01 && Math.abs(h.bottom - hole.bottom) < 0.01)
        if (found >= 0) { if (!out.includes(`H${found}`)) out.push(`H${found}`); existing++; continue }
        const extent = sideExtent(part.extentBy[hole.side], hole.side), r = hole.dia / 2
        if (at[0] - r < extent.x[0] - 0.01 || at[0] + r > extent.x[1] + 0.01 || at[1] - r < extent.y[0] - 0.01 || at[1] + r > extent.y[1] + 0.01) {
          throw new Error(`A copy of ${id} (Ø${hole.dia}) at X${at[0]} Y${at[1]} is outside the block (X ${extent.x[0]} to ${extent.x[1]}, Y ${extent.y[0]} to ${extent.y[1]}). Change the pattern.`)
        }
        const hit = holes.findIndex(h => h.side === hole.side && Math.hypot(h.x - at[0], h.y - at[1]) < (h.dia + hole.dia) / 2 - 0.01)
        if (hit >= 0) throw new Error(`A copy of ${id} at X${at[0]} Y${at[1]} runs into hole H${hit} (Ø${holes[hit].dia} at X${holes[hit].x} Y${holes[hit].y}). Change the pattern.`)
        holes.push(copy); out.push(`H${holes.length - 1}`); made++
      }
    } else {
      const pocket = part.pockets[Number(id.slice(1))]
      if (!pocket) throw new Error(`${id} is not a pocket of this model any more. Choose it again.`)
      if (pocket.open) throw new Error(`${id} is a step or open slot: it is open at its sides, so a copy would cut where the model has no wall. Only closed pockets can be copied.`)
      for (const [k, m] of moves.entries()) {
        if (k === 0) { out.push(id); continue }
        const loops = pocket.loops.map(l => moveLoop(l, m))
        const key = polygonOf(loops[0])
        if (m.scale && m.scale !== 1 && toolDia) {
          const xs = key.map(q => q[0]), ys = key.map(q => q[1])
          const narrow = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
          if (narrow < toolDia + 0.01) throw new Error(`A copy of ${id} scaled by ${m.scale} is only ${round3(narrow)} wide, and the cutter is �${toolDia}. The tool is too big for it. Use a bigger factor or a smaller cutter.`)
        }
        const found = pockets.findIndex(p => p.side === pocket.side && !p.open && Math.abs(p.floor - pocket.floor) < 0.01 && Math.abs(p.top - pocket.top) < 0.01
          && polygonOf(p.loops[0]).length === key.length && key.every(pt => polygonOf(p.loops[0]).some(q => same(q, pt))))
        if (found >= 0) { if (!out.includes(`P${found}`)) out.push(`P${found}`); existing++; continue }
        const extent = sideExtent(part.extentBy[pocket.side], pocket.side)
        if (key.some(pt => pt[0] < extent.x[0] - 0.01 || pt[0] > extent.x[1] + 0.01 || pt[1] < extent.y[0] - 0.01 || pt[1] > extent.y[1] + 0.01)) {
          throw new Error(`A copy of ${id} is outside the block (X ${extent.x[0]} to ${extent.x[1]}, Y ${extent.y[0]} to ${extent.y[1]}). Change the pattern.`)
        }
        // Touching along an edge is fine: each point is moved 0.05 mm towards the middle of the copy before it is tried
        const mid: P2 = [key.reduce((s, q) => s + q[0], 0) / key.length, key.reduce((s, q) => s + q[1], 0) / key.length]
        const inner = key.map((q): P2 => { const d = Math.hypot(mid[0] - q[0], mid[1] - q[1]) || 1; return [q[0] + (mid[0] - q[0]) * 0.05 / d, q[1] + (mid[1] - q[1]) * 0.05 / d] })
        const hit = pockets.findIndex(p => p.side === pocket.side && inner.some(pt => inside(pt, p.loops.map(polygonOf))))
        if (hit >= 0) throw new Error(`A copy of ${id} lands inside pocket P${hit}. Change the pattern.`)
        pockets.push({ ...pocket, loops }); out.push(`P${pockets.length - 1}`); made++
      }
    }
  }
  if (existing) notes.push(`${existing} copy place${existing === 1 ? ' is' : 's are'} already a feature of the model, so the model's own feature is cut and no second one is added.`)
  notes.push(`Pattern / mirror / rotate / scale: ${made} new place${made === 1 ? '' : 's'} added to the ${ids.length} chosen (these places are not in the 3D model). Check them against the drawing.`)
  if (spec.scale) notes.push('Scale: a copied hole keeps its diameter (only its place is scaled); a copied pocket is scaled in plan, its depth stays. Rotate and scale add places and leave the model\'s own feature where it is.')
  return { part: { ...part, holes, pockets }, ids: out, notes }
}

export interface Placed { id: string; side: Side; at: P2 }

/** Where a feature is cut (a hole's centre, a pocket's middle), for ordering */
export function placeOf(part: ShiftedPart, id: string): Placed {
  if (id.startsWith('H')) {
    const h = part.holes[Number(id.slice(1))]
    if (!h || h.side === 'R') throw new Error(`${id} is not a hole on a flat side of this model.`)
    return { id, side: h.side, at: [h.x, h.y] }
  }
  const p = part.pockets[Number(id.slice(1))]
  if (!p) throw new Error(`${id} is not a pocket of this model any more. Choose it again.`)
  const ring = polygonOf(p.loops[0])
  return { id, side: p.side, at: [ring.reduce((s, q) => s + q[0], 0) / ring.length, ring.reduce((s, q) => s + q[1], 0) / ring.length] }
}

/** Length of the rapid moves from X0 Y0 through the places in this order, per side added up */
export function travel(part: ShiftedPart, ids: string[]): number {
  let total = 0
  for (const side of ['A', 'B'] as const) {
    let at: P2 = [0, 0]
    for (const p of ids.map(i => placeOf(part, i)).filter(p => p.side === side)) { total += Math.hypot(p.at[0] - at[0], p.at[1] - at[1]); at = p.at }
  }
  return round3(total)
}

/**
 * The order the features of one operation are cut in. 'PICKED' keeps the order the person gave (they can move each
 * one up or down). 'NEAREST' goes to the nearest feature not yet cut, starting from X0 Y0 on each side; ties go to the
 * one picked first. It is a short route, not the shortest.
 */
export function orderFeatures(part: ShiftedPart, ids: string[], how: 'PICKED' | 'NEAREST' = 'PICKED'): string[] {
  const dup = ids.find((id, i) => ids.indexOf(id) !== i)
  if (dup) throw new Error(`${dup} is chosen twice in one operation. Choose each hole or pocket once.`)
  if (how === 'PICKED') return ids
  const out: string[] = []
  for (const side of ['A', 'B'] as const) {
    const left = ids.map(i => placeOf(part, i)).filter(p => p.side === side)
    let at: P2 = [0, 0]
    while (left.length) {
      let best = 0
      left.forEach((p, i) => { if (Math.hypot(p.at[0] - at[0], p.at[1] - at[1]) < Math.hypot(left[best].at[0] - at[0], left[best].at[1] - at[1]) - 1e-9) best = i })
      const [next] = left.splice(best, 1)
      out.push(next.id); at = next.at
    }
  }
  return out
}

interface Prepared { kind: string; features: string[]; side?: Side; external?: boolean; transform?: TransformSpec; order?: 'PICKED' | 'NEAREST'; toolDia?: number }

/** The sides an operation list works on, from the features it picks and the side it names */
export function sidesUsed(part: ShiftedPart, operations: Prepared[]): Set<Side> {
  const out = new Set<Side>()
  for (const o of operations) {
    if (o.side) out.add(o.side)
    for (const id of o.features) {
      if (id.startsWith('E')) continue
      const f = id.startsWith('H') ? part.holes[Number(id.slice(1))] : part.pockets[Number(id.slice(1))]
      if (f && f.side !== 'R') out.add(f.side)
    }
  }
  return out
}

/**
 * Before any code is made: copies for patterns and mirrors, then the order of each operation's features. Each
 * operation's `features` is replaced by the ids to cut. `name(o, n)` gives the words for an error ("Operation 2 (drilling)").
 */
export function prepareOperations<O extends Prepared>(part: ShiftedPart, operations: O[], name: (o: O, n: number) => string): { part: ShiftedPart; operations: O[]; notes: string[][] } {
  let cur = part
  const notes: string[][] = []
  const done = operations.map((o, n) => {
    const at = name(o, n)
    try {
      let ids = o.features
      const mine: string[] = []
      if (o.transform && (o.transform.pattern || o.transform.mirror || o.transform.rotate || o.transform.scale)) {
        if (o.kind === 'FACE' || o.kind === 'ENGRAVE' || o.external) throw new Error('a pattern or mirror needs holes or pockets chosen on the model. Face milling, engraving and thread milling of bosses cannot be copied.')
        if (!ids.length) throw new Error('nothing is chosen to copy.')
        const t = transformFeatures(cur, ids, o.transform, o.kind === 'MILL' ? o.toolDia : undefined)
        cur = t.part; ids = t.ids; mine.push(...t.notes)
      }
      if (ids.length > 1 || o.order === 'NEAREST') ids = orderFeatures(cur, ids, o.order ?? 'PICKED')
      if (o.order === 'NEAREST' && ids.length > 1) mine.push('Features cut nearest first, from X0 Y0 on each side.')
      notes.push(mine)
      return { ...o, features: ids }
    } catch (e) {
      throw new Error(`${at}: ${(e as Error).message.replace(/^[A-Z]/, c => c.toLowerCase())}`)
    }
  })
  return { part: cur, operations: done, notes }
}
