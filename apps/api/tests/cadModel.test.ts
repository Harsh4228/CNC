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
  test('a saved model needs a name', () => {
    expect(cadModelSchema.safeParse({ name: '', doc: { version: 1, features: [] } }).success).toBe(false)
    expect(cadModelSchema.safeParse({ name: 'Bracket', doc: { version: 1, features: [] } }).success).toBe(true)
  })
})
