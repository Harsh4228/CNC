import { describe, expect, test } from 'bun:test'
import { massProps, meshMoments, principalValues, shapeProps, MATERIALS } from './cadProps'

/** A closed box mesh from (x0,y0,z0) to (x1,y1,z1), outward facing */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
  const vertices = [x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1]
  const triangles = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]
  return { vertices, triangles }
}

describe('mesh moments', () => {
  test('a box has its exact volume and centre', () => {
    const m = meshMoments(box(10, 20, 30, 50, 40, 40))
    expect(m.volume).toBeCloseTo(40 * 20 * 10, 6)
    expect(m.centroid[0]).toBeCloseTo(30, 9); expect(m.centroid[1]).toBeCloseTo(30, 9); expect(m.centroid[2]).toBeCloseTo(35, 9)
  })
  test('the second moments of a box are the closed-form ones', () => {
    // ∫x² dV about the centre = V·a²/12 for an edge a
    const m = meshMoments(box(0, 0, 0, 40, 20, 10))
    const V = 8000
    expect(m.cov[0]).toBeCloseTo(V * 40 * 40 / 12, 3)
    expect(m.cov[1]).toBeCloseTo(V * 20 * 20 / 12, 3)
    expect(m.cov[2]).toBeCloseTo(V * 10 * 10 / 12, 3)
    expect(Math.abs(m.cov[3])).toBeLessThan(1e-6)
  })
  test('far from the origin it keeps its accuracy', () => {
    const m = meshMoments(box(1e5, 1e5, 1e5, 1e5 + 40, 1e5 + 20, 1e5 + 10))
    expect(m.cov[0]).toBeCloseTo(8000 * 40 * 40 / 12, 0)
  })
  test('an empty mesh gives nothing', () => {
    expect(meshMoments({ vertices: [], triangles: [] }).volume).toBe(0)
  })
})

describe('mass and inertia', () => {
  const m = meshMoments(box(0, 0, 0, 40, 20, 10))
  const shape = shapeProps({ volume: 8000, area: 2 * (800 + 400 + 200), centre: m.centroid }, box(0, 0, 0, 40, 20, 10))
  test('mass is volume times density: 8 cm³ of steel is 62.8 g', () => {
    const p = massProps(shape, 7.85)
    expect(p.mass).toBeCloseTo(0.0628, 6)
  })
  test('the inertia of a box is m/12 (b² + c²)', () => {
    const p = massProps(shape, 7.85)
    expect(p.inertia[0]).toBeCloseTo(p.mass / 12 * (20 * 20 + 10 * 10), 6)   // about x
    expect(p.inertia[1]).toBeCloseTo(p.mass / 12 * (40 * 40 + 10 * 10), 6)   // about y
    expect(p.inertia[2]).toBeCloseTo(p.mass / 12 * (40 * 40 + 20 * 20), 6)   // about z
  })
  test('principal moments are sorted and match the diagonal for a box', () => {
    const p = massProps(shape, 2.7)
    expect(p.principal[0]).toBeLessThanOrEqual(p.principal[1])
    expect(p.principal[1]).toBeLessThanOrEqual(p.principal[2])
    expect(p.principal[0]).toBeCloseTo(p.inertia[0], 8)
    expect(p.principal[2]).toBeCloseTo(p.inertia[2], 8)
  })
  test('radius of gyration about the x axis: sqrt((b² + c²)/12)', () => {
    const p = massProps(shape, 7.85)
    expect(p.gyration[0]).toBeCloseTo(Math.sqrt((400 + 100) / 12), 6)
  })
  test('the kernel volume wins: the second moments follow it', () => {
    const half = shapeProps({ volume: 4000, area: 1, centre: [0, 0, 0] }, box(0, 0, 0, 40, 20, 10))
    expect(half.cov[0]).toBeCloseTo(meshMoments(box(0, 0, 0, 40, 20, 10)).cov[0] / 2, 3)
  })
})

describe('principal values', () => {
  test('a rotated body: eigenvalues of a tensor with products', () => {
    // [[2,1,0],[1,2,0],[0,0,5]] has eigenvalues 1, 3, 5
    const e = principalValues([2, 2, 5, 1, 0, 0])
    expect(e[0]).toBeCloseTo(1, 9); expect(e[1]).toBeCloseTo(3, 9); expect(e[2]).toBeCloseTo(5, 9)
  })
  test('a diagonal tensor comes back sorted', () => {
    expect(principalValues([9, 1, 4, 0, 0, 0])).toEqual([1, 4, 9])
  })
})

test('the material list has sane densities', () => {
  for (const x of MATERIALS) expect(x.density).toBeGreaterThan(0.5)
  expect(MATERIALS.find(x => x.name.startsWith('Aluminium 6061'))?.density).toBe(2.7)
})

import { fmtQty } from './cadProps'
describe('numbers for the screen', () => {
  test('digits follow the size', () => {
    expect(fmtQty(0)).toBe('0'); expect(fmtQty(12.345)).toBe('12.35'); expect(fmtQty(123.456)).toBe('123.5')
    expect(fmtQty(0.0628)).toBe('0.0628'); expect(fmtQty(0.05)).toBe('0.05'); expect(fmtQty(2.5e-5)).toBe('2.50e-5')
    expect(fmtQty(Number.NaN)).toBe('—'); expect(fmtQty(-7.5)).toBe('-7.50')
  })
  test('big numbers are grouped the Indian way', () => {
    expect(fmtQty(12345)).toBe('12,345'); expect(fmtQty(1234567)).toBe('1.235 × 10^6')
  })
})
