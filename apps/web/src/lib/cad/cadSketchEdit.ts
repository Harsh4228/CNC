// The edits the sketch editor makes, as pure functions on a SketchDef (so they are tested without a screen): adding points,
// shapes and constraints with sensible defaults, and removing them together with whatever depended on them.
import { HAS_VALUE, type SkConstraint, type SkConstraintBody, type SkEntity, type SkPoint, type SketchDef, MAX_CONSTRAINTS, MAX_ENTITIES, MAX_POINTS } from './cadSketch'

type CType = SkConstraint['t']

export const newId = (prefix: string, used: string[]): string => {
  const set = new Set(used)
  for (let i = 1; ; i++) if (!set.has(`${prefix}${i}`)) return `${prefix}${i}`
}

const k = (id: string, rest: SkConstraintBody) => ({ id, ...rest }) as SkConstraint
const P = (id: string, x: number, y: number, fixed = false): SkPoint => ({ id, x, y, ...(fixed && { fixed: true }) })

/** A fully constrained rectangle to start from: 40 x 20, corner on the origin */
export function rectTemplate(): SketchDef {
  return {
    points: [P('p1', 0, 0, true), P('p2', 40, 0), P('p3', 40, 20), P('p4', 0, 20)],
    entities: [
      { id: 'l1', t: 'LINE', a: 'p1', b: 'p2' }, { id: 'l2', t: 'LINE', a: 'p2', b: 'p3' },
      { id: 'l3', t: 'LINE', a: 'p3', b: 'p4' }, { id: 'l4', t: 'LINE', a: 'p4', b: 'p1' },
    ],
    constraints: [
      k('k1', { t: 'HORIZONTAL', e: 'l1' }), k('k2', { t: 'VERTICAL', e: 'l2' }), k('k3', { t: 'HORIZONTAL', e: 'l3' }), k('k4', { t: 'VERTICAL', e: 'l4' }),
      k('k5', { t: 'DISTANCE', p: 'p1', q: 'p2', value: 40 }), k('k6', { t: 'DISTANCE', p: 'p2', q: 'p3', value: 20 }),
    ],
  }
}

export function addPoint(def: SketchDef, x = 0, y = 0): SketchDef | string {
  if (def.points.length >= MAX_POINTS) return `A sketch can have up to ${MAX_POINTS} points`
  return { ...def, points: [...def.points, P(newId('p', def.points.map(p => p.id)), x, y)] }
}

export type NewShape =
  | { t: 'LINE'; a: string; b: string }
  | { t: 'ARC'; a: string; b: string; c: string }
  | { t: 'CIRCLE'; c: string; r: number }

export function addShape(def: SketchDef, s: NewShape): SketchDef | string {
  if (def.entities.length >= MAX_ENTITIES) return `A sketch can have up to ${MAX_ENTITIES} shapes`
  const have = new Set(def.points.map(p => p.id))
  const used = s.t === 'LINE' ? [s.a, s.b] : s.t === 'ARC' ? [s.a, s.b, s.c] : [s.c]
  if (used.some(u => !have.has(u))) return 'Choose the points first'
  if (s.t === 'LINE' && s.a === s.b) return 'A line needs two different points'
  if (s.t === 'ARC' && (s.a === s.b || s.a === s.c || s.b === s.c)) return 'An arc needs three different points: start, end and centre'
  if (s.t === 'CIRCLE' && !(s.r > 0)) return 'A circle needs a radius above 0'
  const prefix = s.t === 'LINE' ? 'l' : s.t === 'ARC' ? 'a' : 'c'
  const id = newId(prefix, def.entities.map(e => e.id))
  return { ...def, entities: [...def.entities, { id, ...s } as SkEntity] }
}

/** Drop constraints that mention any of these shape or point names */
const dropConstraintsUsing = (cs: SkConstraint[], names: Set<string>) =>
  cs.filter(c => !(['p', 'q', 'e', 'f'] as const).some(f => { const v = (c as unknown as Record<string, string | undefined>)[f]; return v !== undefined && names.has(v) }))

export function removeEntity(def: SketchDef, id: string): SketchDef {
  return { ...def, entities: def.entities.filter(e => e.id !== id), constraints: dropConstraintsUsing(def.constraints, new Set([id])) }
}

/** A point goes with the shapes drawn through it and the constraints on any of them */
export function removePoint(def: SketchDef, id: string): SketchDef {
  const gone = new Set(def.entities.filter(e => (e.t === 'LINE' ? [e.a, e.b] : e.t === 'ARC' ? [e.a, e.b, e.c] : [e.c]).includes(id)).map(e => e.id))
  return {
    points: def.points.filter(p => p.id !== id),
    entities: def.entities.filter(e => !gone.has(e.id)),
    constraints: dropConstraintsUsing(def.constraints, new Set([id, ...gone])),
  }
}

export const removeConstraint = (def: SketchDef, id: string): SketchDef => ({ ...def, constraints: def.constraints.filter(c => c.id !== id) })

/** What a constraint's targets are: points `p` `q`, shapes `e` `f` (with the kinds of shape each can take) */
export type TargetKind = 'point' | 'line' | 'round' | 'any'
export const TARGETS: Record<CType, { p?: 'point'; q?: 'point'; e?: TargetKind; f?: TargetKind }> = {
  COINCIDENT: { p: 'point', q: 'point' }, HORIZONTAL: { e: 'line' }, VERTICAL: { e: 'line' }, DISTANCE: { p: 'point', q: 'point' },
  X: { p: 'point' }, Y: { p: 'point' }, PARALLEL: { e: 'line', f: 'line' }, PERPENDICULAR: { e: 'line', f: 'line' }, EQUAL: { e: 'any', f: 'any' },
  ANGLE: { e: 'line', f: 'line' }, RADIUS: { e: 'round' }, TANGENT: { e: 'line', f: 'round' }, POINT_ON_LINE: { p: 'point', e: 'line' },
  POINT_ON_CIRCLE: { p: 'point', e: 'round' }, MIDPOINT: { p: 'point', e: 'line' }, SYMMETRIC: { p: 'point', q: 'point', e: 'line' },
}

/** The shapes a target of this kind may be */
export const shapesFor = (def: SketchDef, kind: TargetKind): SkEntity[] =>
  def.entities.filter(e => kind === 'any' || (kind === 'line' ? e.t === 'LINE' : e.t !== 'LINE'))

/** The start value of a dimension, measured from the sketch as it stands (so adding it changes nothing yet) */
function measured(def: SketchDef, c: SkConstraint): number {
  const pt = (id: string) => def.points.find(p => p.id === id)
  const ent = (id: string) => def.entities.find(e => e.id === id)
  const r3 = (n: number) => Math.round(n * 1000) / 1000
  if (c.t === 'DISTANCE') { const a = pt(c.p), b = pt(c.q); return a && b ? r3(Math.hypot(a.x - b.x, a.y - b.y)) : 10 }
  if (c.t === 'X') return r3(pt(c.p)?.x ?? 0)
  if (c.t === 'Y') return r3(pt(c.p)?.y ?? 0)
  if (c.t === 'RADIUS') {
    const e = ent(c.e)
    if (e?.t === 'CIRCLE') return r3(e.r)
    if (e?.t === 'ARC') { const a = pt(e.a), o = pt(e.c); return a && o ? r3(Math.hypot(a.x - o.x, a.y - o.y)) : 10 }
    return 10
  }
  if (c.t === 'ANGLE') {
    const e = ent(c.e), f = ent(c.f)
    if (e?.t === 'LINE' && f?.t === 'LINE') {
      const d = (l: typeof e) => { const a = pt(l.a), b = pt(l.b); return a && b ? Math.atan2(b.y - a.y, b.x - a.x) : 0 }
      let deg = (d(f) - d(e)) * 180 / Math.PI
      deg = ((deg % 180) + 180) % 180
      return r3(deg)
    }
    return 90
  }
  return 0
}

/** A new constraint of a kind, aimed at the first suitable points and shapes; or why it cannot be made yet */
export function defaultConstraint(def: SketchDef, t: CType): SkConstraint | string {
  if (def.constraints.length >= MAX_CONSTRAINTS) return `A sketch can have up to ${MAX_CONSTRAINTS} constraints`
  const spec = TARGETS[t]
  const rec: Record<string, string | number> = { t }
  const taken: string[] = []
  const choose = (field: 'p' | 'q' | 'e' | 'f'): boolean => {
    const kind = spec[field]
    if (!kind) return true
    const pool = kind === 'point' ? def.points.map(p => p.id) : shapesFor(def, kind).map(e => e.id)
    const pick = pool.find(id => !taken.includes(id)) ?? (field === 'f' || field === 'q' ? undefined : pool[0])
    if (pick === undefined) return false
    rec[field] = pick; taken.push(pick)
    return true
  }
  for (const f of ['p', 'q', 'e', 'f'] as const) {
    if (!choose(f)) {
      const kind = spec[f]
      return kind === 'point' ? 'Add more points first' : kind === 'line' ? 'Add (or use) lines first' : kind === 'round' ? 'Add a circle or an arc first' : 'Add more shapes first'
    }
  }
  // a point and a shape (point on a line) may share nothing; two shapes of one constraint must differ
  if (spec.e && spec.f && rec.e === rec.f) return 'This needs two different shapes'
  const c = { id: newId('k', def.constraints.map(x => x.id)), ...rec } as SkConstraint
  if (HAS_VALUE.has(t)) (c as { value: number }).value = measured(def, c)
  return c
}

/** The constraint with one of its targets changed */
export const withTarget = (c: SkConstraint, field: 'p' | 'q' | 'e' | 'f', id: string): SkConstraint => ({ ...c, [field]: id }) as SkConstraint

/** A change of kind keeps the id and the targets that still fit, and picks the rest like a new constraint */
export function changeKind(def: SketchDef, c: SkConstraint, t: CType): SkConstraint | string {
  const base = defaultConstraint({ ...def, constraints: def.constraints.filter(x => x.id !== c.id) }, t)
  if (typeof base === 'string') return base
  const next = { ...base, id: c.id } as SkConstraint
  const spec = TARGETS[t]
  for (const f of ['p', 'q', 'e', 'f'] as const) {
    const old = (c as unknown as Record<string, string | undefined>)[f]
    if (old === undefined || !spec[f]) continue
    const ok = spec[f] === 'point' ? def.points.some(p => p.id === old) : shapesFor(def, spec[f]!).some(e => e.id === old)
    if (ok) (next as unknown as Record<string, string>)[f] = old
  }
  return next
}
