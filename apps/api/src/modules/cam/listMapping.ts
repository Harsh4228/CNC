// Copying a saved operation list to a similar part. A list names its holes and pockets by id (H3, P1), which only
// mean something on the model they were made on. So each list keeps a snapshot of those features (`describeFeatures`)
// and a copy matches them on the other model by what they are: holes by diameter and position, pockets by size and
// depth. Nothing is guessed: what finds no partner is reported with the reason, and is not put into the copy.
import type { PartFeatures } from './features'
import { polygonOf } from './pockets'

export interface FeatureDesc {
  id: string
  kind: 'HOLE' | 'POCKET'
  side: 'A' | 'B' | 'R'
  /** Hole diameter; for a pocket its short and long outline size */
  dia: number | null
  size: [number, number] | null
  at: [number, number]
  depth: number
}

export interface MapTolerance { dia: number; position: number; size: number; depth: number }
export const DEFAULT_TOLERANCE: MapTolerance = { dia: 0.02, position: 0.5, size: 0.5, depth: 0.5 }

const r3 = (n: number) => Math.round(n * 1000) / 1000

/** The holes and pockets of a part as ids (the same ids modelFeatures gives) with what identifies them */
export function describeFeatures(part: PartFeatures): FeatureDesc[] {
  const holes = part.holes.map((h, i): FeatureDesc => ({
    id: `H${i}`, kind: 'HOLE', side: h.side, dia: r3(h.dia), size: null, at: [r3(h.x), r3(h.y)], depth: r3(h.top - h.bottom),
  }))
  const pockets = part.pockets.map((p, i): FeatureDesc => {
    const pts = polygonOf(p.loops[0] ?? [])
    const xs = pts.map(q => q[0]), ys = pts.map(q => q[1])
    const w = xs.length ? Math.max(...xs) - Math.min(...xs) : 0, h = ys.length ? Math.max(...ys) - Math.min(...ys) : 0
    const at: [number, number] = xs.length ? [(Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2] : [0, 0]
    const size = [Math.min(w, h), Math.max(w, h)].map(r3) as [number, number]
    return { id: `P${i}`, kind: 'POCKET', side: p.side, dia: null, size, at: [r3(at[0]), r3(at[1])], depth: r3((p.open ? 0 : p.top) - p.floor) }
  })
  return [...holes, ...pockets]
}

const dist = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** Why `want` and `have` are or are not the same feature; null when they are */
function mismatch(want: FeatureDesc, have: FeatureDesc, tol: MapTolerance): string | null {
  if (want.kind !== have.kind) return 'not the same kind of feature'
  if (want.side !== have.side) return `on side ${have.side}, not ${want.side}`
  if (want.kind === 'HOLE') {
    if (Math.abs((want.dia ?? 0) - (have.dia ?? 0)) > tol.dia) return `diameter ${have.dia} instead of ${want.dia}`
  } else {
    const [a, b] = want.size ?? [0, 0], [c, d] = have.size ?? [0, 0]
    if (Math.abs(a - c) > tol.size || Math.abs(b - d) > tol.size) return `size ${c} x ${d} instead of ${a} x ${b}`
    if (Math.abs(want.depth - have.depth) > tol.depth) return `depth ${have.depth} instead of ${want.depth}`
  }
  // Holes must sit in the same place; a pocket of the same size may have moved a little, so it gets the same limit
  if (dist(want.at, have.at) > tol.position) return `${r3(dist(want.at, have.at))} mm away from where it was`
  return null
}

export interface Unmapped { operation: number; kind: string; feature: string; description: string; reason: string }

export interface MapReport {
  /** Source feature id → target feature id */
  mapped: Record<string, string>
  unmapped: Unmapped[]
  /** Target features no operation of the list covers */
  uncovered: string[]
  notes: string[]
}

const describe = (f: FeatureDesc) => f.kind === 'HOLE'
  ? `Hole Ø${f.dia} at X${f.at[0]} Y${f.at[1]} on side ${f.side}`
  : `Pocket ${f.size?.join(' x ')} deep ${f.depth} on side ${f.side}`

/** One-to-one: each target feature takes at most one source feature; the nearest fitting one wins */
export function matchFeatures(source: FeatureDesc[], target: FeatureDesc[], used: Set<string>, tol = DEFAULT_TOLERANCE) {
  const taken = new Set<string>()
  const result = new Map<string, { to: string } | { reason: string }>()
  for (const want of source.filter(f => used.has(f.id))) {
    const fits = target.filter(t => !taken.has(t.id) && mismatch(want, t, tol) === null)
      .sort((a, b) => dist(want.at, a.at) - dist(want.at, b.at))
    if (fits[0]) { taken.add(fits[0].id); result.set(want.id, { to: fits[0].id }); continue }
    // Say why the nearest candidate of the same kind failed, so the person knows what to look at
    const same = target.filter(t => t.kind === want.kind).sort((a, b) => dist(want.at, a.at) - dist(want.at, b.at))
    const near = same.find(t => !taken.has(t.id))
    result.set(want.id, { reason: !same.length ? `the new model has no ${want.kind === 'HOLE' ? 'holes' : 'pockets'}`
      : near ? `no match; the closest ${want.kind === 'HOLE' ? 'hole' : 'pocket'} is ${mismatch(want, near, tol)}` : 'every matching feature is already used by another operation' })
  }
  return result
}

interface Op { kind: string; features: string[] }
interface ZeroSide { xy?: { from: string; hole?: string } }
interface ListPayload { operations?: Op[]; zero?: { A?: ZeroSide; B?: ZeroSide } }

/**
 * Maps a VMC list's operations to the target part. An operation keeps the features that found a partner; one left
 * with none (and not a facing) is dropped from the copy. Everything dropped or shortened is in `unmapped`.
 */
export function mapVmcList<T extends ListPayload>(payload: T, source: FeatureDesc[], target: FeatureDesc[], tol = DEFAULT_TOLERANCE): { payload: T; report: MapReport } {
  const ops = payload.operations ?? []
  const used = new Set<string>(ops.flatMap(o => o.features))
  for (const side of ['A', 'B'] as const) { const z = payload.zero?.[side]?.xy; if (z?.from === 'HOLE' && z.hole) used.add(z.hole) }
  const known = new Set(source.map(f => f.id))
  const found = matchFeatures(source, target, used, tol)
  const byId = new Map(source.map(f => [f.id, f]))

  const unmapped: Unmapped[] = []
  const mapped: Record<string, string> = {}
  const notes: string[] = []
  const operations: Op[] = []
  ops.forEach((op, index) => {
    const keep: string[] = []
    for (const id of op.features) {
      const r = found.get(id)
      if (r && 'to' in r) { keep.push(r.to); mapped[id] = r.to; continue }
      const desc = byId.get(id)
      unmapped.push({ operation: index + 1, kind: op.kind, feature: id, description: desc ? describe(desc) : id,
        reason: known.has(id) ? (r && 'reason' in r ? r.reason : 'no match') : 'the saved list has no record of this feature, so it cannot be matched' })
    }
    if (op.features.length && !keep.length) { notes.push(`Operation ${index + 1} (${op.kind}) is not in the copy: none of its features were found on the new model.`); return }
    operations.push({ ...op, features: keep })
  })

  let zero = payload.zero
  for (const side of ['A', 'B'] as const) {
    const z = payload.zero?.[side]?.xy
    if (z?.from !== 'HOLE' || !z.hole) continue
    const r = found.get(z.hole)
    if (r && 'to' in r) { zero = { ...zero, [side]: { ...payload.zero![side], xy: { ...z, hole: r.to } } }; mapped[z.hole] = r.to; continue }
    zero = { ...zero }
    delete zero[side]
    notes.push(`The work zero of side ${side} was set on hole ${z.hole}, which was not found on the new model. It is back at the part axis: set it again.`)
  }

  const coveredTargets = new Set(Object.values(mapped))
  const uncovered = target.filter(t => !coveredTargets.has(t.id)).map(t => `${t.id}: ${describe(t)}`)
  return { payload: { ...payload, operations, zero }, report: { mapped, unmapped, uncovered, notes } }
}

/** A lathe list names its steps by the turned shape (diameter keys), not by picked features: it is copied as it is and
 *  the report says so, because the same key on another profile may mean another cut. */
export function mapLatheList<T>(payload: T): { payload: T; report: MapReport } {
  return { payload, report: { mapped: {}, unmapped: [], uncovered: [], notes: ['A lathe list is copied as it is: its steps are named by the turned shape, not matched. Open the result in Lathe by hand and check every step, speed and tool against the new profile.'] } }
}
