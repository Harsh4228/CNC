// Kernel tests for constrained sketches: the solved outline is extruded by the real kernel.
import { test, expect, beforeAll } from 'bun:test'
import opencascade from 'replicad-opencascadejs'
import { initKernel, buildDoc } from './cadBuild'
import type { CadDoc, Feature, Profile } from './cadDoc'
import { resolveDoc } from './cadParams'
import type { SketchDef, SkConstraint, SkConstraintBody } from './cadSketch'

beforeAll(async () => { await initKernel(opencascade as never) }, 60000)

const near = (a: number, b: number, tol = 0.01) => expect(Math.abs(a - b) / b).toBeLessThan(tol)
const P = (id: string, x: number, y: number, fixed = false) => ({ id, x, y, ...(fixed && { fixed: true }) })
const L = (id: string, a: string, b: string) => ({ id, t: 'LINE' as const, a, b })
const k = (id: string, rest: SkConstraintBody) => ({ id, ...rest }) as SkConstraint

const rectSketch = (w = 40, h = 20): SketchDef => ({
  points: [P('a', 0, 0, true), P('b', w - 2, 1), P('c', w + 1, h + 2), P('d', -1, h - 1)],
  entities: [L('l1', 'a', 'b'), L('l2', 'b', 'c'), L('l3', 'c', 'd'), L('l4', 'd', 'a')],
  constraints: [
    k('h1', { t: 'HORIZONTAL', e: 'l1' }), k('v1', { t: 'VERTICAL', e: 'l2' }), k('h2', { t: 'HORIZONTAL', e: 'l3' }), k('v2', { t: 'VERTICAL', e: 'l4' }),
    k('w', { t: 'DISTANCE', p: 'a', q: 'b', value: w }), k('h', { t: 'DISTANCE', p: 'b', q: 'c', value: h }),
  ],
})

const profile = (sketch: SketchDef): Profile => ({ plane: 'XY', offset: 0, outer: { kind: 'RECT', cx: 0, cy: 0, w: 1, h: 1 }, sketch })
const extrude = (id: string, sketch: SketchDef, extra: Partial<Feature> = {}): Feature => ({ id, type: 'EXTRUDE', profile: profile(sketch), depth: 10, mode: 'ADD', ...extra }) as Feature
const doc = (features: Feature[], extra: Partial<CadDoc> = {}): CadDoc => ({ version: 1, features, ...extra })

test('a constrained rectangle extrudes to the right volume', () => {
  const r = buildDoc(doc([extrude('e', rectSketch())]))
  expect(r.features[0].ok).toBe(true)
  near(r.volume, 40 * 20 * 10)
  expect(r.bounds!.max[0]).toBeCloseTo(40, 4)
  expect(r.bounds!.max[1]).toBeCloseTo(20, 4)
})

test('a circle in the sketch is a hole', () => {
  const s = rectSketch()
  s.points.push(P('o', 20, 10, true))
  s.entities.push({ id: 'hole', t: 'CIRCLE', c: 'o', r: 4 })
  s.constraints.push(k('r', { t: 'RADIUS', e: 'hole', value: 4 }))
  const r = buildDoc(doc([extrude('e', s)]))
  expect(r.features[0].ok).toBe(true)
  near(r.volume, (800 - Math.PI * 16) * 10)
})

test('an outline closed by an arc (a D shape) builds', () => {
  const s: SketchDef = {
    points: [P('a', 0, -10, true), P('b', 0, 10, true), P('c', 0, 0, true)],
    entities: [L('l', 'a', 'b'), { id: 'arc', t: 'ARC', a: 'b', b: 'a', c: 'c', ccw: false }],
    constraints: [],
  }
  const r = buildDoc(doc([extrude('e', s)]))
  expect(r.features[0].message).toBeUndefined()
  expect(r.features[0].ok).toBe(true)
  near(r.volume, Math.PI * 100 / 2 * 10, 0.02)
})

test('a slot made of two arcs and two tangent lines', () => {
  // Stadium: centres (0,0) and (30,0), radius 8; lines on top and bottom
  const s: SketchDef = {
    points: [P('c1', 0, 0, true), P('c2', 30, 0, true), P('t1', 0, 8), P('t2', 30, 8), P('b2', 30, -8), P('b1', 0, -8)],
    entities: [
      L('top', 't1', 't2'), { id: 'right', t: 'ARC', a: 't2', b: 'b2', c: 'c2', ccw: false },
      L('bot', 'b2', 'b1'), { id: 'left', t: 'ARC', a: 'b1', b: 't1', c: 'c1', ccw: false },
    ],
    constraints: [
      k('rad', { t: 'RADIUS', e: 'left', value: 8 }), k('eq', { t: 'EQUAL', e: 'left', f: 'right' }),
      k('hz', { t: 'HORIZONTAL', e: 'top' }), k('hz2', { t: 'HORIZONTAL', e: 'bot' }),
    ],
  }
  const r = buildDoc(doc([extrude('e', s)]))
  expect(r.features[0].message).toBeUndefined()
  near(r.volume, (30 * 16 + Math.PI * 64) * 10, 0.02)
})

test('a dimension driven by a parameter: change the parameter, the part follows', () => {
  const features = (): Feature[] => [extrude('e', rectSketch(), { expr: { 'profile.sketch.constraints.4.value': 'width', 'profile.sketch.constraints.5.value': 'width / 2' } })]
  const a = buildDoc(doc(features(), { params: [{ name: 'width', expr: '40' }] }))
  near(a.volume, 40 * 20 * 10)
  const b = buildDoc(doc(features(), { params: [{ name: 'width', expr: '60' }] }))
  near(b.volume, 60 * 30 * 10)
  expect(b.bounds!.max[0]).toBeCloseTo(60, 4)
})

test('resolving writes the solved outline and points into the saved tree, and is stable', () => {
  const once = resolveDoc(doc([extrude('e', rectSketch())])).doc
  const f = once.features[0] as Extract<Feature, { type: 'EXTRUDE' }>
  expect(f.profile.outer.kind).toBe('PATH')
  expect(f.profile.sketch!.points.find(p => p.id === 'c')).toMatchObject({ x: 40, y: 20 })
  const twice = resolveDoc(once).doc
  expect(JSON.stringify(twice)).toBe(JSON.stringify(once))
})

test('a sketch with conflicting constraints stops only its own feature', () => {
  const bad = rectSketch()
  bad.constraints.push(k('w2', { t: 'DISTANCE', p: 'a', q: 'b', value: 99 }))
  const r = buildDoc(doc([extrude('e1', rectSketch()), extrude('e2', bad), { id: 'b', type: 'BOX', cx: 0, cy: 0, cz: 20, w: 5, l: 5, h: 5, mode: 'ADD' }]))
  expect(r.features[0].ok).toBe(true)
  expect(r.features[1].ok).toBe(false)
  expect(r.features[1].message).toContain('Sketch: These cannot all be true together')
  expect(r.features[2].ok).toBe(true)
})

test('an open outline is reported on the feature', () => {
  const open: SketchDef = { points: [P('a', 0, 0), P('b', 10, 0), P('c', 10, 10)], entities: [L('l1', 'a', 'b'), L('l2', 'b', 'c')], constraints: [] }
  const r = buildDoc(doc([extrude('e', open)]))
  expect(r.features[0].ok).toBe(false)
  expect(r.features[0].message).toContain('Sketch: The outline is open near 10, 10')
})

test('a sketch that is not fully constrained still builds from where its points are', () => {
  const s = rectSketch()
  s.constraints = s.constraints.filter(c => c.id !== 'h')
  const r = buildDoc(doc([extrude('e', s)]))
  expect(r.features[0].ok).toBe(true)
  expect(r.volume).toBeGreaterThan(0)
})

test('a sketch revolves too', () => {
  // A 10 x 30 rectangle sketched on XZ with its left side on the axis: revolve about Z makes a cylinder of radius 10
  const s: SketchDef = {
    points: [P('a', 0, 0, true), P('b', 10, 0), P('c', 10, 30), P('d', 0, 30)],
    entities: [L('l1', 'a', 'b'), L('l2', 'b', 'c'), L('l3', 'c', 'd'), L('l4', 'd', 'a')],
    constraints: [k('h1', { t: 'HORIZONTAL', e: 'l1' }), k('v1', { t: 'VERTICAL', e: 'l2' }), k('h2', { t: 'HORIZONTAL', e: 'l3' }), k('v2', { t: 'VERTICAL', e: 'l4' }),
      k('w', { t: 'DISTANCE', p: 'a', q: 'b', value: 10 }), k('h', { t: 'DISTANCE', p: 'b', q: 'c', value: 30 })],
  }
  const r = buildDoc(doc([{ id: 'r', type: 'REVOLVE', profile: { ...profile(s), plane: 'XZ' }, angle: 360, axis: 'Z', mode: 'ADD' }]))
  expect(r.features[0].message).toBeUndefined()
  near(r.volume, Math.PI * 100 * 30, 0.02)
})
