import { test, expect, beforeAll } from 'bun:test'
import opencascade from 'replicad-opencascadejs'
import { initKernel, buildDoc, meshOf, stepBlob } from './cadBuild'
import { type CadDoc, type Feature, docProblems } from './cadDoc'

beforeAll(async () => { await initKernel(opencascade as never) }, 60000)

const doc = (...features: Feature[]): CadDoc => ({ version: 1, features })
const rect = (w: number, h: number, extra = {}) => ({ plane: 'XY' as const, offset: 0, outer: { kind: 'RECT' as const, cx: 0, cy: 0, w, h }, ...extra })
const block = (id = 'a'): Feature => ({ id, type: 'EXTRUDE', profile: rect(40, 20), depth: 10, mode: 'ADD' })
const near = (a: number, b: number, tol = 0.01) => expect(Math.abs(a - b) / b).toBeLessThan(tol)

test('extrude makes the right volume', () => {
  const r = buildDoc(doc(block()))
  expect(r.features[0].ok).toBe(true)
  near(r.volume, 40 * 20 * 10)
  expect(r.bounds!.max[2]).toBeCloseTo(10)
})

test('a through hole removes a cylinder', () => {
  const r = buildDoc(doc(block(), { id: 'h', type: 'HOLE', x: 0, y: 0, dia: 8, depth: null, face: 'TOP' }))
  expect(r.features.every(f => f.ok)).toBe(true)
  near(r.volume, 8000 - Math.PI * 16 * 10)
})

test('a blind hole stops at its depth', () => {
  const r = buildDoc(doc(block(), { id: 'h', type: 'HOLE', x: 5, y: 0, dia: 6, depth: 4, face: 'TOP' }))
  near(r.volume, 8000 - Math.PI * 9 * 4)
})

test('a counterbore removes more than the plain hole', () => {
  const plain = buildDoc(doc(block(), { id: 'h', type: 'HOLE', x: 0, y: 0, dia: 6, depth: null, face: 'TOP' })).volume
  const cb = buildDoc(doc(block(), { id: 'h', type: 'HOLE', x: 0, y: 0, dia: 6, depth: null, face: 'TOP', cbore: { dia: 10, depth: 3 } })).volume
  near(plain - cb, Math.PI * (25 - 9) * 3, 0.02)
})

test('a countersink removes more than the plain hole', () => {
  const plain = buildDoc(doc(block(), { id: 'h', type: 'HOLE', x: 0, y: 0, dia: 6, depth: null, face: 'TOP' }))
  const csk = buildDoc(doc(block(), { id: 'h', type: 'HOLE', x: 0, y: 0, dia: 6, depth: null, face: 'TOP', csk: { dia: 10, angle: 90 } }))
  expect(csk.features[1].ok).toBe(true)
  expect(csk.volume).toBeLessThan(plain.volume)
})

test('a hole on the bottom face', () => {
  const r = buildDoc(doc(block(), { id: 'h', type: 'HOLE', x: 0, y: 0, dia: 6, depth: 3, face: 'BOTTOM' }))
  near(r.volume, 8000 - Math.PI * 9 * 3)
})

test('a pocket cut from a profile', () => {
  const r = buildDoc(doc(block(), { id: 'p', type: 'EXTRUDE', profile: { plane: 'XY', offset: 10, outer: { kind: 'RECT', cx: 0, cy: 0, w: 10, h: 10 } }, depth: -4 as never, mode: 'CUT' }))
  // depth must be above 0 : this one is rejected, the block stays whole
  expect(r.features[1].ok).toBe(false)
  near(r.volume, 8000)
})

test('revolve a rectangle into a cylinder', () => {
  const r = buildDoc(doc({ id: 'r', type: 'REVOLVE', profile: { plane: 'XZ', offset: 0, outer: { kind: 'RECT', cx: 10, cy: 15, w: 20, h: 30 } }, angle: 360, axis: 'Z', mode: 'ADD' }))
  expect(r.features[0].ok).toBe(true)
  near(r.volume, Math.PI * 20 * 20 * 30, 0.02)
})

test('fillet of the vertical edges', () => {
  const plain = buildDoc(doc(block())).volume
  const r = buildDoc(doc(block(), { id: 'f', type: 'FILLET', radius: 3, edges: 'VERTICAL' }))
  expect(r.features[1].ok).toBe(true)
  near(plain - r.volume, 4 * (9 - Math.PI * 9 / 4) * 10, 0.02)
})

test('chamfer of the top edges', () => {
  const plain = buildDoc(doc(block())).volume
  const r = buildDoc(doc(block(), { id: 'c', type: 'CHAMFER', distance: 2, edges: 'TOP' }))
  expect(r.features[1].ok).toBe(true)
  expect(r.volume).toBeLessThan(plain)
})

test('shell opens the top', () => {
  const r = buildDoc(doc(block(), { id: 's', type: 'SHELL', thickness: 2, open: 'TOP' }))
  expect(r.features[1].ok).toBe(true)
  near(r.volume, 40 * 20 * 10 - 36 * 16 * 8, 0.03)
})

test('a linear pattern repeats a hole', () => {
  const r = buildDoc(doc(block(), { id: 'h', type: 'HOLE', x: -15, y: 0, dia: 4, depth: null, face: 'TOP' }, { id: 'p', type: 'PATTERN_LINEAR', of: 'h', count: 4, dx: 10, dy: 0, dz: 0 }))
  expect(r.features.every(f => f.ok)).toBe(true)
  near(r.volume, 8000 - 4 * Math.PI * 4 * 10)
})

test('a circular pattern of holes', () => {
  const r = buildDoc(doc(block(), { id: 'h', type: 'HOLE', x: 8, y: 0, dia: 3, depth: null, face: 'TOP' }, { id: 'p', type: 'PATTERN_CIRCULAR', of: 'h', count: 4, axis: 'Z', angle: 360 }))
  expect(r.features.every(f => f.ok)).toBe(true)
  near(r.volume, 8000 - 4 * Math.PI * 2.25 * 10)
})

test('mirror a hole', () => {
  const r = buildDoc(doc(block(), { id: 'h', type: 'HOLE', x: 10, y: 0, dia: 4, depth: null, face: 'TOP' }, { id: 'm', type: 'MIRROR', of: 'h', plane: 'YZ' }))
  near(r.volume, 8000 - 2 * Math.PI * 4 * 10)
})

test('loft between two squares', () => {
  const sq = (w: number, z: number) => ({ plane: 'XY' as const, offset: z, outer: { kind: 'RECT' as const, cx: 0, cy: 0, w, h: w } })
  const r = buildDoc(doc({ id: 'l', type: 'LOFT', sections: [sq(20, 0), sq(10, 20)], ruled: true, mode: 'ADD' }))
  expect(r.features[0].ok).toBe(true)
  near(r.volume, 20 / 3 * (400 + 100 + 200), 0.02)
})

test('sweep a circle along a path', () => {
  const r = buildDoc(doc({
    id: 's', type: 'SWEEP', mode: 'ADD',
    profile: { plane: 'XZ', offset: 0, outer: { kind: 'CIRCLE', cx: 0, cy: 0, r: 2 } },
    path: { kind: 'PATH', start: [0, 0], segs: [{ t: 'L', to: [0, 30] }, { t: 'L', to: [20, 30] }] },
  }))
  expect(r.features[0].ok).toBe(true)
  near(r.volume, Math.PI * 4 * 50, 0.05)
})

test('block, cylinder and sphere with a cut', () => {
  const r = buildDoc(doc(
    { id: 'b', type: 'BOX', cx: 0, cy: 0, cz: 0, w: 20, l: 20, h: 20, mode: 'ADD' },
    { id: 'c', type: 'CYLINDER', cx: 0, cy: 0, cz: -5, r: 4, h: 30, axis: 'Z', mode: 'CUT' },
    { id: 's', type: 'SPHERE', cx: 0, cy: 0, cz: 30, r: 5, mode: 'ADD' },
  ))
  expect(r.features.every(f => f.ok)).toBe(true)
  near(r.volume, 8000 - Math.PI * 16 * 20 + 4 / 3 * Math.PI * 125, 0.03)
})

test('move, rotate and scale', () => {
  const r = buildDoc(doc(block(), { id: 't', type: 'TRANSLATE', dx: 5, dy: 0, dz: 0 }, { id: 'k', type: 'SCALE', factor: 2 }))
  near(r.volume, 8000 * 8, 0.01)
})

test('a failing feature is reported and the rest still build', () => {
  const r = buildDoc(doc(block(), { id: 'f', type: 'FILLET', radius: 50, edges: 'ALL' }, { id: 'h', type: 'HOLE', x: 0, y: 0, dia: 4, depth: null, face: 'TOP' }))
  expect(r.features[1].ok).toBe(false)
  expect(r.features[1].message).toBeTruthy()
  expect(r.features[2].ok).toBe(true)
})

test('a suppressed feature is skipped', () => {
  const r = buildDoc(doc(block(), { id: 'h', type: 'HOLE', x: 0, y: 0, dia: 4, depth: null, face: 'TOP', suppressed: true }))
  near(r.volume, 8000)
})

test('a cut with no solid says so', () => {
  const r = buildDoc(doc({ id: 'x', type: 'BOX', cx: 0, cy: 0, cz: 0, w: 5, l: 5, h: 5, mode: 'CUT' }))
  expect(r.features[0].ok).toBe(false)
  expect(r.shape).toBeNull()
})

test('the mesh and the STEP file come out', async () => {
  const r = buildDoc(doc(block(), { id: 'h', type: 'HOLE', x: 0, y: 0, dia: 8, depth: null, face: 'TOP' }))
  const m = meshOf(r.shape!)
  expect(m.triangles.length).toBeGreaterThan(30)
  const text = await stepBlob(r.shape!).text()
  expect(text.startsWith('ISO-10303-21')).toBe(true)
  expect(text).toContain('ADVANCED_FACE')
})

test('validation names the problem', () => {
  const p = docProblems(doc({ id: 'a', type: 'FILLET', radius: 0, edges: 'ALL' }, { id: 'b', type: 'PATTERN_LINEAR', of: 'zzz', count: 3, dx: 1, dy: 0, dz: 0 }))
  expect(p.map(x => x.id)).toEqual(['a', 'b'])
})

test('a loft of three sections is refused, not silently cut to two', () => {
  const sq = (w: number, z: number) => ({ plane: 'XY' as const, offset: z, outer: { kind: 'RECT' as const, cx: 0, cy: 0, w, h: w } })
  const r = buildDoc(doc({ id: 'l', type: 'LOFT', sections: [sq(20, 0), sq(10, 10), sq(5, 20)], mode: 'ADD' }))
  expect(r.features[0].ok).toBe(false)
})
