// Request shapes for the CAD modeller's saved parts. The feature tree is checked in full here (every number finite and
// bounded, every list capped) so a saved tree can always be handed to the geometry kernel.
import { z } from 'zod'
import { emptyQuery } from '../engineering/engineering.validation'
import { optUuid, reqText, uuid } from '@/utils/validation'

const n = (lo = -100000, hi = 100000) => z.number().finite().min(lo).max(hi)
const pos = (hi = 100000) => z.number().finite().gt(0).max(hi)
const pt = z.tuple([n(), n()])
const id = z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9._-]+$/)
const axis = z.enum(['X', 'Y', 'Z'])
const plane = z.enum(['XY', 'XZ', 'YZ'])
const mode = z.enum(['ADD', 'CUT', 'INTERSECT'])

const pathSeg = z.discriminatedUnion('t', [
  z.object({ t: z.literal('L'), to: pt }),
  z.object({ t: z.literal('A'), via: pt, to: pt }),
  z.object({ t: z.literal('S'), through: z.array(pt).min(1).max(200) }),
])

const loop = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('RECT'), cx: n(), cy: n(), w: pos(), h: pos(), r: n(0).optional() }),
  z.object({ kind: z.literal('CIRCLE'), cx: n(), cy: n(), r: pos() }),
  z.object({ kind: z.literal('ELLIPSE'), cx: n(), cy: n(), rx: pos(), ry: pos() }),
  z.object({ kind: z.literal('POLYGON'), points: z.array(pt).min(3).max(500) }),
  z.object({ kind: z.literal('REGULAR'), cx: n(), cy: n(), sides: z.number().int().min(3).max(64), r: pos() }),
  z.object({ kind: z.literal('SLOT'), cx: n(), cy: n(), length: pos(), width: pos(), angle: n(-360, 360).optional() }),
  z.object({ kind: z.literal('PATH'), start: pt, segs: z.array(pathSeg).min(1).max(200) }),
])

// A constrained sketch: points, lines / arcs / circles joined by name, and the rules that hold them (see lib/cad/cadSketch.ts)
const skId = z.string().regex(/^[A-Za-z0-9_]{1,20}$/)
const skPoint = z.object({ id: skId, x: n(), y: n(), fixed: z.boolean().optional() })
const skEntity = z.discriminatedUnion('t', [
  z.object({ id: skId, t: z.literal('LINE'), a: skId, b: skId }),
  z.object({ id: skId, t: z.literal('ARC'), a: skId, b: skId, c: skId, ccw: z.boolean().optional() }),
  z.object({ id: skId, t: z.literal('CIRCLE'), c: skId, r: pos() }),
])
const onLine = (t: string) => z.object({ id: skId, t: z.literal(t as 'HORIZONTAL'), e: skId })
const twoShapes = (t: string) => z.object({ id: skId, t: z.literal(t as 'PARALLEL'), e: skId, f: skId })
const skConstraint = z.discriminatedUnion('t', [
  z.object({ id: skId, t: z.literal('COINCIDENT'), p: skId, q: skId }),
  onLine('HORIZONTAL'), onLine('VERTICAL'),
  z.object({ id: skId, t: z.literal('DISTANCE'), p: skId, q: skId, value: n(0) }),
  z.object({ id: skId, t: z.literal('X'), p: skId, value: n() }),
  z.object({ id: skId, t: z.literal('Y'), p: skId, value: n() }),
  twoShapes('PARALLEL'), twoShapes('PERPENDICULAR'), twoShapes('EQUAL'), twoShapes('TANGENT'),
  z.object({ id: skId, t: z.literal('ANGLE'), e: skId, f: skId, value: n(-360, 360) }),
  z.object({ id: skId, t: z.literal('RADIUS'), e: skId, value: pos() }),
  z.object({ id: skId, t: z.literal('POINT_ON_LINE'), p: skId, e: skId }),
  z.object({ id: skId, t: z.literal('POINT_ON_CIRCLE'), p: skId, e: skId }),
  z.object({ id: skId, t: z.literal('MIDPOINT'), p: skId, e: skId }),
  z.object({ id: skId, t: z.literal('SYMMETRIC'), p: skId, q: skId, e: skId }),
])
const sketch = z.object({ points: z.array(skPoint).max(200), entities: z.array(skEntity).max(300), constraints: z.array(skConstraint).max(400) })

// An edge or face picked in the 3D view, kept as where it was (kind, middle, place in the part's box 0..1, direction)
const v3 = z.tuple([n(), n(), n()])
const unit3 = z.tuple([n(-1.01, 1.01), n(-1.01, 1.01), n(-1.01, 1.01)])
const edgeRef = z.object({ kind: z.enum(['LINE', 'CIRCLE', 'OTHER']), at: v3, u: v3, dir: unit3.optional(), len: n(0) })
const faceRef = z.object({ kind: z.enum(['PLANE', 'CYLINDER', 'OTHER']), at: v3, u: v3, normal: unit3.optional() })
const MAX_PICKED = 200

const profile = z.object({
  plane, offset: n(), outer: loop, inner: z.array(loop).max(100).optional(), sketch: sketch.optional(),
  // on a datum plane (an earlier feature's id) or a picked flat face instead of the named plane
  datum: id.optional(), face: faceRef.optional(),
})
const edges = z.enum(['ALL', 'VERTICAL', 'HORIZONTAL', 'TOP', 'BOTTOM', 'CIRCULAR', 'PICKED'])

// An expression ("width / 2 + 3") for a number of the feature, by the number's dotted path. It is only stored here: the
// modeller reads it and keeps the plain number beside it up to date, so nothing on the server ever evaluates it.
const exprPath = z.string().regex(/^[A-Za-z0-9_.]{1,60}$/)
const exprText = z.string().trim().min(1).max(200)
const expr = z.record(exprPath, exprText).refine(o => Object.keys(o).length <= 30, 'Too many expressions on one feature')

const base = { id, name: z.string().trim().max(100).optional(), suppressed: z.boolean().optional(), expr: expr.optional() }

const param = z.object({ name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,39}$/), expr: exprText })

const feature = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('EXTRUDE'), profile, depth: pos(), symmetric: z.boolean().optional(), mode, draft: n(-45, 45).optional(), twist: n(-3600, 3600).optional(), reverse: z.boolean().optional() }),
  z.object({ ...base, type: z.literal('REVOLVE'), profile, angle: pos(360), axis, mode }),
  z.object({ ...base, type: z.literal('SWEEP'), profile, path: loop, mode }),
  z.object({ ...base, type: z.literal('LOFT'), sections: z.array(profile).length(2), ruled: z.boolean().optional(), mode }),
  z.object({
    ...base, type: z.literal('HOLE'), x: n(), y: n(), dia: pos(), depth: pos().nullable(), face: z.enum(['TOP', 'BOTTOM', 'PICKED']), on: faceRef.optional(),
    thread: z.string().regex(/^M\d{1,2}(\.\d)?(x\d(\.\d{1,2})?)?$/).optional(),
    cbore: z.object({ dia: pos(), depth: pos() }).optional(), csk: z.object({ dia: pos(), angle: z.number().min(10).max(170) }).optional(),
  }),
  z.object({ ...base, type: z.literal('BOX'), cx: n(), cy: n(), cz: n(), w: pos(), l: pos(), h: pos(), mode }),
  z.object({ ...base, type: z.literal('CYLINDER'), cx: n(), cy: n(), cz: n(), r: pos(), h: pos(), axis, mode }),
  z.object({ ...base, type: z.literal('SPHERE'), cx: n(), cy: n(), cz: n(), r: pos(), mode }),
  z.object({ ...base, type: z.literal('FILLET'), radius: pos(), edges, picked: z.array(edgeRef).max(MAX_PICKED).optional() }),
  z.object({ ...base, type: z.literal('CHAMFER'), distance: pos(), edges, picked: z.array(edgeRef).max(MAX_PICKED).optional() }),
  z.object({ ...base, type: z.literal('SHELL'), thickness: pos(), open: z.enum(['TOP', 'BOTTOM', 'PICKED']), faces: z.array(faceRef).max(MAX_PICKED).optional() }),
  z.object({ ...base, type: z.literal('DRAFT'), angle: n(-45, 45), faces: z.array(faceRef).max(MAX_PICKED), plane, offset: n() }),
  z.object({
    ...base, type: z.literal('DATUM'), base: z.enum(['XY', 'XZ', 'YZ', 'FACE']), face: faceRef.optional(), offset: n(),
    angle: n(-180, 180).optional(), about: z.enum(['X', 'Y']).optional(),
  }),
  z.object({ ...base, type: z.literal('PATTERN_LINEAR'), of: id, count: z.number().int().min(2).max(500), dx: n(), dy: n(), dz: n() }),
  z.object({ ...base, type: z.literal('PATTERN_CIRCULAR'), of: id, count: z.number().int().min(2).max(500), axis, angle: pos(360), cx: n().optional(), cy: n().optional() }),
  z.object({ ...base, type: z.literal('MIRROR'), of: id, plane, offset: n().optional() }),
  z.object({ ...base, type: z.literal('TRANSLATE'), dx: n(), dy: n(), dz: n() }),
  z.object({ ...base, type: z.literal('ROTATE'), angle: n(-360, 360), axis }),
  z.object({ ...base, type: z.literal('SCALE'), factor: pos(1000) }),
])

export const MAX_FEATURES = 300
export const MAX_PARAMS = 100

export const cadDocSchema = z.object({
  version: z.literal(1),
  features: z.array(feature).max(MAX_FEATURES),
  params: z.array(param).max(MAX_PARAMS).optional(),
  rollbackTo: id.optional(),
}).refine(d => new Set(d.features.map(f => f.id)).size === d.features.length, 'Two features have the same id')
  .refine(d => new Set((d.params ?? []).map(p => p.name)).size === (d.params ?? []).length, 'Two parameters have the same name')
  .refine(d => d.rollbackTo === undefined || d.features.some(f => f.id === d.rollbackTo), 'The stop marker is on a feature that is not there')
  .refine(d => JSON.stringify(d).length <= 400_000, 'This model is too large to keep')

export const cadModelSchema = z.object({
  name: reqText(200),
  itemId: optUuid,
  doc: cadDocSchema,
})
export type CadModelInput = z.infer<typeof cadModelSchema>

/** "Make STEP" records which drawing revision the file went to */
export const cadStepSchema = z.object({ revisionId: uuid })

export const cadParams = z.object({ id: uuid })
export const cadListQuery = z.object({ itemId: optUuid })
export { emptyQuery as cadQuery }
