import { describe, expect, test } from 'bun:test'
import { cadDocSchema, cadModelSchema } from '../src/modules/cam/cadModel.validation'

const block = { id: 'a', type: 'EXTRUDE', profile: { plane: 'XY', offset: 0, outer: { kind: 'RECT', cx: 0, cy: 0, w: 40, h: 20 } }, depth: 10, mode: 'ADD' }
const hole = { id: 'h', type: 'HOLE', x: 0, y: 0, dia: 8, depth: null, face: 'TOP' }

describe('CAD model document', () => {
  test('accepts a block with a hole and a pattern', () => {
    const doc = { version: 1, features: [block, hole, { id: 'p', type: 'PATTERN_LINEAR', of: 'h', count: 3, dx: 10, dy: 0, dz: 0 }] }
    expect(cadDocSchema.safeParse(doc).success).toBe(true)
  })
  test('accepts every feature type', () => {
    const doc = {
      version: 1, features: [
        block,
        { id: 'r', type: 'REVOLVE', profile: block.profile, angle: 360, axis: 'Z', mode: 'ADD' },
        { id: 's', type: 'SWEEP', profile: block.profile, path: { kind: 'PATH', start: [0, 0], segs: [{ t: 'L', to: [0, 30] }, { t: 'A', via: [5, 35], to: [10, 30] }, { t: 'S', through: [[15, 30]] }] }, mode: 'ADD' },
        { id: 'l', type: 'LOFT', sections: [block.profile, block.profile], mode: 'ADD' },
        { id: 'b', type: 'BOX', cx: 0, cy: 0, cz: 0, w: 1, l: 1, h: 1, mode: 'ADD' },
        { id: 'c', type: 'CYLINDER', cx: 0, cy: 0, cz: 0, r: 1, h: 1, axis: 'Z', mode: 'CUT' },
        { id: 'sp', type: 'SPHERE', cx: 0, cy: 0, cz: 0, r: 1, mode: 'ADD' },
        { id: 'f', type: 'FILLET', radius: 1, edges: 'ALL' }, { id: 'ch', type: 'CHAMFER', distance: 1, edges: 'TOP' },
        { id: 'sh', type: 'SHELL', thickness: 1, open: 'TOP' },
        { id: 'pc', type: 'PATTERN_CIRCULAR', of: 'h', count: 4, axis: 'Z', angle: 360 },
        { id: 'm', type: 'MIRROR', of: 'h', plane: 'YZ' }, { id: 't', type: 'TRANSLATE', dx: 1, dy: 0, dz: 0 },
        { id: 'ro', type: 'ROTATE', angle: 90, axis: 'X' }, { id: 'sc', type: 'SCALE', factor: 2 },
      ],
    }
    const r = cadDocSchema.safeParse(doc)
    expect(r.success).toBe(true)
  })
  test('rejects what the kernel cannot take', () => {
    const bad = (f: object) => cadDocSchema.safeParse({ version: 1, features: [f] }).success
    expect(bad({ ...block, depth: 0 })).toBe(false)
    expect(bad({ ...block, depth: Number.NaN })).toBe(false)
    expect(bad({ ...block, depth: 1e9 })).toBe(false)
    expect(bad({ ...block, type: 'DROP_TABLE' })).toBe(false)
    expect(bad({ ...hole, dia: -1 })).toBe(false)
    expect(bad({ ...block, profile: { ...block.profile, plane: 'AB' } })).toBe(false)
    expect(bad({ id: 'l', type: 'LOFT', sections: [block.profile], mode: 'ADD' })).toBe(false)
    expect(bad({ ...block, id: 'bad id!' })).toBe(false)
  })
  test('rejects duplicate ids and too many features', () => {
    expect(cadDocSchema.safeParse({ version: 1, features: [block, block] }).success).toBe(false)
    const many = Array.from({ length: 301 }, (_, i) => ({ ...hole, id: `h${i}` }))
    expect(cadDocSchema.safeParse({ version: 1, features: many }).success).toBe(false)
  })
  test('accepts parameters, expressions, intersect, a tapped hole and a stop marker', () => {
    const doc = {
      version: 1,
      params: [{ name: 'width', expr: '40' }, { name: 'half', expr: 'width / 2' }],
      rollbackTo: 'h',
      features: [{ ...block, expr: { depth: 'half / 2', 'profile.outer.w': 'width' } }, { ...hole, thread: 'M8' }, { ...hole, id: 'h2', thread: 'M10x1.25' },
        { id: 'c', type: 'CYLINDER', cx: 0, cy: 0, cz: 0, r: 8, h: 10, axis: 'Z', mode: 'INTERSECT' }],
    }
    expect(cadDocSchema.safeParse(doc).success).toBe(true)
  })
  test('rejects bad parameters, expressions, thread sizes and a stop marker that points nowhere', () => {
    const ok = { version: 1, features: [block] }
    expect(cadDocSchema.safeParse({ ...ok, params: [{ name: '2x', expr: '1' }] }).success).toBe(false)
    expect(cadDocSchema.safeParse({ ...ok, params: [{ name: 'a b', expr: '1' }] }).success).toBe(false)
    expect(cadDocSchema.safeParse({ ...ok, params: [{ name: 'a', expr: '1' }, { name: 'a', expr: '2' }] }).success).toBe(false)
    expect(cadDocSchema.safeParse({ ...ok, params: [{ name: 'a', expr: 'x'.repeat(201) }] }).success).toBe(false)
    expect(cadDocSchema.safeParse({ ...ok, params: Array.from({ length: 101 }, (_, i) => ({ name: `p${i}`, expr: '1' })) }).success).toBe(false)
    expect(cadDocSchema.safeParse({ ...ok, features: [{ ...block, expr: { 'depth; drop': '1' } }] }).success).toBe(false)
    expect(cadDocSchema.safeParse({ ...ok, features: [{ ...block, expr: { depth: '' } }] }).success).toBe(false)
    expect(cadDocSchema.safeParse({ ...ok, features: [{ ...hole, thread: 'M8; DROP' }] }).success).toBe(false)
    expect(cadDocSchema.safeParse({ ...ok, features: [{ ...hole, thread: 'UNC1/4' }] }).success).toBe(false)
    expect(cadDocSchema.safeParse({ ...ok, rollbackTo: 'gone' }).success).toBe(false)
    expect(cadDocSchema.safeParse({ ...ok, features: [{ ...block, mode: 'XOR' }] }).success).toBe(false)
  })
  const sketch = {
    points: [{ id: 'a', x: 0, y: 0, fixed: true }, { id: 'b', x: 40, y: 0 }, { id: 'c', x: 40, y: 20 }, { id: 'd', x: 0, y: 20 }, { id: 'o', x: 20, y: 10 }],
    entities: [
      { id: 'l1', t: 'LINE', a: 'a', b: 'b' }, { id: 'l2', t: 'LINE', a: 'b', b: 'c' }, { id: 'l3', t: 'LINE', a: 'c', b: 'd' }, { id: 'l4', t: 'LINE', a: 'd', b: 'a' },
      { id: 'arc', t: 'ARC', a: 'b', b: 'c', c: 'o', ccw: false }, { id: 'hole', t: 'CIRCLE', c: 'o', r: 4 },
    ],
    constraints: [
      { id: 'k1', t: 'HORIZONTAL', e: 'l1' }, { id: 'k2', t: 'VERTICAL', e: 'l2' }, { id: 'k3', t: 'DISTANCE', p: 'a', q: 'b', value: 40 },
      { id: 'k4', t: 'COINCIDENT', p: 'b', q: 'c' }, { id: 'k5', t: 'X', p: 'a', value: 0 }, { id: 'k6', t: 'Y', p: 'a', value: 0 },
      { id: 'k7', t: 'PARALLEL', e: 'l1', f: 'l3' }, { id: 'k8', t: 'PERPENDICULAR', e: 'l1', f: 'l2' }, { id: 'k9', t: 'EQUAL', e: 'l1', f: 'l3' },
      { id: 'k10', t: 'ANGLE', e: 'l1', f: 'l2', value: 90 }, { id: 'k11', t: 'RADIUS', e: 'hole', value: 4 }, { id: 'k12', t: 'TANGENT', e: 'l1', f: 'hole' },
      { id: 'k13', t: 'POINT_ON_LINE', p: 'o', e: 'l1' }, { id: 'k14', t: 'POINT_ON_CIRCLE', p: 'b', e: 'arc' }, { id: 'k15', t: 'MIDPOINT', p: 'o', e: 'l1' },
      { id: 'k16', t: 'SYMMETRIC', p: 'b', q: 'c', e: 'l1' }, { id: 'k17', t: 'VERTICAL', e: 'l4' },
    ],
  }
  const withSketch = (sk: unknown) => ({ version: 1, features: [{ ...block, profile: { ...block.profile, sketch: sk } }] })
  test('accepts a constrained sketch with every kind of constraint', () => {
    expect(cadDocSchema.safeParse(withSketch(sketch)).success).toBe(true)
    expect(cadDocSchema.safeParse({ version: 1, features: [{ id: 'l', type: 'LOFT', sections: [{ ...block.profile, sketch }, block.profile], mode: 'ADD' }] }).success).toBe(true)
  })
  test('rejects a sketch the solver could not read', () => {
    const bad = (patch: (s: typeof sketch) => unknown) => cadDocSchema.safeParse(withSketch(patch(structuredClone(sketch)))).success
    expect(bad(s => ({ ...s, constraints: [{ id: 'k', t: 'MAGIC', e: 'l1' }] }))).toBe(false)
    expect(bad(s => ({ ...s, points: [{ id: 'bad id', x: 0, y: 0 }] }))).toBe(false)
    expect(bad(s => ({ ...s, points: [{ id: 'a', x: Number.NaN, y: 0 }] }))).toBe(false)
    expect(bad(s => ({ ...s, points: [{ id: 'a', x: 1e9, y: 0 }] }))).toBe(false)
    expect(bad(s => ({ ...s, entities: [{ id: 'c', t: 'CIRCLE', c: 'o', r: -1 }] }))).toBe(false)
    expect(bad(s => ({ ...s, constraints: [{ id: 'k', t: 'DISTANCE', p: 'a', q: 'b', value: -3 }] }))).toBe(false)
    expect(bad(s => ({ ...s, constraints: [{ id: 'k', t: 'RADIUS', e: 'hole', value: 0 }] }))).toBe(false)
    expect(bad(s => ({ ...s, constraints: [{ id: 'k', t: 'ANGLE', e: 'l1', f: 'l2', value: 900 }] }))).toBe(false)
    expect(bad(s => ({ ...s, points: Array.from({ length: 201 }, (_, i) => ({ id: `p${i}`, x: 0, y: 0 })) }))).toBe(false)
    expect(bad(s => ({ ...s, constraints: Array.from({ length: 401 }, (_, i) => ({ id: `k${i}`, t: 'HORIZONTAL', e: 'l1' })) }))).toBe(false)
  })
  test('keeps picked edges and faces, datum planes, drafts and sketches on a face', () => {
    const edge = { kind: 'LINE', at: [20, 10, 5], u: [1, 1, 0.5], dir: [0, 0, 1], len: 10 }
    const face = { kind: 'PLANE', at: [0, 0, 10], u: [0.5, 0.5, 1], normal: [0, 0, 1] }
    const doc = {
      version: 1, features: [
        block,
        { id: 'd', type: 'DATUM', base: 'XY', offset: 20, angle: 15, about: 'Y' },
        { id: 'd2', type: 'DATUM', base: 'FACE', face, offset: 0 },
        { id: 'e', type: 'EXTRUDE', profile: { ...block.profile, datum: 'd' }, depth: 5, mode: 'ADD', reverse: true },
        { id: 'e2', type: 'EXTRUDE', profile: { ...block.profile, face }, depth: 2, mode: 'CUT' },
        { id: 'f', type: 'FILLET', radius: 1, edges: 'PICKED', picked: [edge] },
        { id: 'ch', type: 'CHAMFER', distance: 1, edges: 'PICKED', picked: [edge, { kind: 'CIRCLE', at: [0, 0, 10], u: [0.5, 0.5, 1], dir: [0, 0, -1], len: 25.1 }] },
        { id: 'sh', type: 'SHELL', thickness: 1, open: 'PICKED', faces: [face] },
        { id: 'dr', type: 'DRAFT', angle: 3, faces: [face], plane: 'XY', offset: 0 },
        { id: 'ho', type: 'HOLE', x: 2, y: 3, dia: 5, depth: 4, face: 'PICKED', on: face },
      ],
    }
    const r = cadDocSchema.safeParse(doc)
    expect(r.success).toBe(true)
    // nothing picked is dropped on the way in
    expect(JSON.stringify(r.success && r.data)).toBe(JSON.stringify(doc))
    const with_ = (f: object) => cadDocSchema.safeParse({ version: 1, features: [block, f] }).success
    expect(with_({ id: 'f', type: 'FILLET', radius: 1, edges: 'PICKED', picked: [{ ...edge, kind: 'ARC' }] })).toBe(false)
    expect(with_({ id: 'f', type: 'FILLET', radius: 1, edges: 'PICKED', picked: [{ ...edge, dir: [0, 0, 5] }] })).toBe(false)
    expect(with_({ id: 'f', type: 'FILLET', radius: 1, edges: 'PICKED', picked: Array.from({ length: 201 }, () => edge) })).toBe(false)
    expect(with_({ id: 'dr', type: 'DRAFT', angle: 50, faces: [face], plane: 'XY', offset: 0 })).toBe(false)
    expect(with_({ id: 'd', type: 'DATUM', base: 'XY', offset: 0, angle: 400 })).toBe(false)
    expect(with_({ id: 'd', type: 'DATUM', base: 'TOP', offset: 0 })).toBe(false)
    expect(with_({ id: 'e', type: 'EXTRUDE', profile: { ...block.profile, face: { ...face, at: [0, 0] } }, depth: 1, mode: 'ADD' })).toBe(false)
  })
  test('a saved model needs a name', () => {
    expect(cadModelSchema.safeParse({ name: '', doc: { version: 1, features: [] } }).success).toBe(false)
    expect(cadModelSchema.safeParse({ name: 'Bracket', doc: { version: 1, features: [] } }).success).toBe(true)
  })
})
