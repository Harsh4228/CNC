// Kernel tests for the second slice of the modeller: intersect, tapped holes, expressions driving geometry, rollback.
import { test, expect, beforeAll } from 'bun:test'
import opencascade from 'replicad-opencascadejs'
import { initKernel, buildDoc } from './cadBuild'
import type { CadDoc, Feature } from './cadDoc'

beforeAll(async () => { await initKernel(opencascade as never) }, 60000)

const doc = (features: Feature[], extra: Partial<CadDoc> = {}): CadDoc => ({ version: 1, features, ...extra })
const block = (id = 'a', extra: Record<string, unknown> = {}): Feature =>
  ({ id, type: 'EXTRUDE', profile: { plane: 'XY', offset: 0, outer: { kind: 'RECT', cx: 0, cy: 0, w: 40, h: 20 } }, depth: 10, mode: 'ADD', ...extra }) as Feature
const near = (a: number, b: number, tol = 0.01) => expect(Math.abs(a - b) / b).toBeLessThan(tol)

test('intersect keeps only the overlap of the solid and the shape', () => {
  const r = buildDoc(doc([block(), { id: 'c', type: 'CYLINDER', cx: 0, cy: 0, cz: 0, r: 8, h: 10, axis: 'Z', mode: 'INTERSECT' }]))
  expect(r.features.every(f => f.ok)).toBe(true)
  near(r.volume, Math.PI * 64 * 10)
})

test('intersect of two partly overlapping blocks', () => {
  // 40 x 20 x 10 block (x -20..20) and a 20 x 20 x 10 block centred at x 15 (x 5..25): they share x 5..20 = 15 x 20 x 10
  const r = buildDoc(doc([block(), { id: 'b', type: 'BOX', cx: 15, cy: 0, cz: 0, w: 20, l: 20, h: 10, mode: 'INTERSECT' }]))
  expect(r.features.every(f => f.ok)).toBe(true)
  near(r.volume, 15 * 20 * 10)
})

test('intersect with a shape far away says nothing would be left, and keeps the solid', () => {
  const r = buildDoc(doc([block(), { id: 'b', type: 'BOX', cx: 100, cy: 0, cz: 0, w: 20, l: 20, h: 10, mode: 'INTERSECT' }, { id: 'c', type: 'BOX', cx: 0, cy: 0, cz: 10, w: 5, l: 5, h: 5, mode: 'ADD' }]))
  expect(r.features[1]).toMatchObject({ ok: false, message: 'The shape and the solid do not overlap, so nothing would be left' })
  expect(r.features[2].ok).toBe(true)
  near(r.volume, 8000 + 125)
})

test('intersect with nothing to intersect says so', () => {
  const r = buildDoc(doc([{ id: 'b', type: 'BOX', cx: 0, cy: 0, cz: 0, w: 5, l: 5, h: 5, mode: 'INTERSECT' }]))
  expect(r.features[0].ok).toBe(false)
  expect(r.features[0].message).toBe('Add a solid before you intersect')
})

test('a tapped hole is drilled at the tap-drill diameter', () => {
  const r = buildDoc(doc([block(), { id: 'h', type: 'HOLE', x: 0, y: 0, dia: 3, depth: null, face: 'TOP', thread: 'M8' }]))
  expect(r.features.every(f => f.ok)).toBe(true)
  near(r.volume, 8000 - Math.PI * 3.4 * 3.4 * 10)
})

test('a fine-pitch tapped hole, blind, from the bottom', () => {
  const r = buildDoc(doc([block(), { id: 'h', type: 'HOLE', x: 0, y: 0, dia: 3, depth: 6, face: 'BOTTOM', thread: 'M10x1.25' }]))
  expect(r.features.every(f => f.ok)).toBe(true)
  near(r.volume, 8000 - Math.PI * 4.4 * 4.4 * 6)
})

test('a tapped hole with a counterbore measured from the drill size', () => {
  const plain = buildDoc(doc([block(), { id: 'h', type: 'HOLE', x: 0, y: 0, dia: 3, depth: null, face: 'TOP', thread: 'M6' }])).volume
  const cb = buildDoc(doc([block(), { id: 'h', type: 'HOLE', x: 0, y: 0, dia: 3, depth: null, face: 'TOP', thread: 'M6', cbore: { dia: 10, depth: 3 } }])).volume
  near(plain - cb, Math.PI * (25 - 6.25) * 3, 0.02)
})

test('an unknown thread size is refused and the block stays whole', () => {
  const r = buildDoc(doc([block(), { id: 'h', type: 'HOLE', x: 0, y: 0, dia: 6, depth: null, face: 'TOP', thread: 'M7' }]))
  expect(r.features[1]).toMatchObject({ ok: false, message: 'Unknown thread size "M7"' })
  near(r.volume, 8000)
})

test('parameters drive the geometry, and changing one rebuilds it', () => {
  const features: Feature[] = [{ id: 'b', type: 'BOX', cx: 0, cy: 0, cz: 0, w: 1, l: 1, h: 1, mode: 'ADD', expr: { w: 'a * 2', l: 'a', h: 'a / 2' } }]
  const small = buildDoc(doc(features, { params: [{ name: 'a', expr: '10' }] }))
  near(small.volume, 20 * 10 * 5)
  const big = buildDoc(doc(features, { params: [{ name: 'a', expr: '20' }] }))
  near(big.volume, 40 * 20 * 10)
})

test('a parameter can depend on another, and a sketch number can be an expression', () => {
  const r = buildDoc(doc(
    [block('a', { expr: { 'profile.outer.w': 'width', 'profile.outer.h': 'width / 2', depth: 'thick' } })],
    { params: [{ name: 'width', expr: '60' }, { name: 'thick', expr: 'width / 6' }] },
  ))
  expect(r.features[0].ok).toBe(true)
  near(r.volume, 60 * 30 * 10)
})

test('an expression that cannot be read stops only its own feature', () => {
  const r = buildDoc(doc([block(), { id: 'h', type: 'HOLE', x: 0, y: 0, dia: 6, depth: null, face: 'TOP', expr: { dia: 'missing + 1' } }, { id: 'b', type: 'BOX', cx: 0, cy: 0, cz: 10, w: 5, l: 5, h: 5, mode: 'ADD' }]))
  expect(r.features[0].ok).toBe(true)
  expect(r.features[1]).toMatchObject({ ok: false, message: '"missing + 1": Unknown name "missing"' })
  expect(r.features[2].ok).toBe(true)
  near(r.volume, 8000 + 125)
})

test('the rollback marker builds only up to its feature', () => {
  const features: Feature[] = [block('a'), { id: 'h', type: 'HOLE', x: 0, y: 0, dia: 8, depth: null, face: 'TOP' }, { id: 'b', type: 'BOX', cx: 0, cy: 0, cz: 10, w: 5, l: 5, h: 5, mode: 'ADD' }]
  const all = buildDoc(doc(features))
  near(all.volume, 8000 - Math.PI * 16 * 10 + 125)
  const early = buildDoc(doc(features, { rollbackTo: 'a' }))
  near(early.volume, 8000)
  expect(early.features[0].ok).toBe(true)
  expect(early.features[1]).toMatchObject({ ok: true, message: 'After the stop marker — not built' })
  const mid = buildDoc(doc(features, { rollbackTo: 'h' }))
  near(mid.volume, 8000 - Math.PI * 16 * 10)
})

test('a broken feature after the marker is not an error while it waits', () => {
  const r = buildDoc(doc([block('a'), { id: 'h', type: 'HOLE', x: 0, y: 0, dia: -1, depth: null, face: 'TOP' }], { rollbackTo: 'a' }))
  expect(r.features.every(f => f.ok)).toBe(true)
})
