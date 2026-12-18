import { describe, expect, test } from 'bun:test'
import type { CamFace } from '@/lib/api/cam'
import { balloonMatches, checkDrawing, describeFace, measure, meshFace } from './camMesh'

type V = [number, number, number]
const circle = (cx: number, cy: number, z: number, r: number, from = 0, to = 2 * Math.PI, steps = 72): V[] =>
  Array.from({ length: steps }, (_, i) => { const a = from + (to - from) * i / steps; return [cx + r * Math.cos(a), cy + r * Math.sin(a), z] as V })
const face = (part: Partial<CamFace> & Pick<CamFace, 'kind' | 'loops'>): CamFace => ({ o: [0, 0, 0], d: [0, 0, 1], R: 0, r2: 0, semi: 0, same: true, ...part })

function area(positions: number[]) {
  let sum = 0
  for (let i = 0; i < positions.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = positions.slice(i, i + 9)
    const u = [bx - ax, by - ay, bz - az], v = [cx - ax, cy - ay, cz - az]
    sum += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2
  }
  return sum
}
const near = (got: number, want: number) => expect(Math.abs(got - want) / want).toBeLessThan(0.01)

const tube = face({ kind: 'CYL', R: 10, loops: [circle(0, 0, 0, 10), circle(0, 0, 30, 10)] })
const ring = face({ kind: 'PLANE', o: [0, 0, 30], loops: [circle(0, 0, 30, 10), circle(0, 0, 30, 4)] })

describe('3D model faces', () => {
  test('a full cylinder given by its two end circles', () => near(area(meshFace(tube, 0).positions), 2 * Math.PI * 10 * 30))

  test('a cylinder whose end circles run opposite ways', () =>
    near(area(meshFace(face({ kind: 'CYL', R: 10, loops: [circle(0, 0, 0, 10), [...circle(0, 0, 30, 10)].reverse()] }), 0).positions), 2 * Math.PI * 10 * 30))

  test('a half cylinder as one loop with its two straight sides', () => {
    const half = [...circle(0, 0, 0, 10, 0, Math.PI, 36), [-10, 0, 0] as V, ...circle(0, 0, 30, 10, Math.PI, 0, 36), [10, 0, 30] as V]
    near(area(meshFace(face({ kind: 'CYL', R: 10, loops: [half] }), 0).positions), Math.PI * 10 * 30)
  })

  test('a cylinder with a cross hole keeps the hole open', () => {
    const hole = Array.from({ length: 36 }, (_, i) => { const t = i * Math.PI / 18, a = 3 * Math.cos(t) / 10; return [10 * Math.cos(a), 10 * Math.sin(a), 15 + 3 * Math.sin(t)] as V })
    near(area(meshFace(face({ kind: 'CYL', R: 10, loops: [...tube.loops, hole] }), 0).positions), 2 * Math.PI * 10 * 30 - Math.PI * 9)
  })

  test('a flat ring', () => near(area(meshFace(ring, 0).positions), Math.PI * (100 - 16)))

  test('a drill point: a cone closed by its tip', () => {
    const semi = Math.atan(5 / 3)
    const tip = face({ kind: 'CONE', R: 5, semi, loops: [circle(0, 0, 0, 5)] })
    near(area(meshFace(tip, 0).positions), Math.PI * 5 * Math.hypot(5, 3))
  })

  test('a quarter round fillet between two circles', () => {
    const fillet = face({ kind: 'TORUS', o: [0, 0, 28], R: 22, r2: 2, loops: [circle(0, 0, 28, 20), circle(0, 0, 30, 22)] })
    // Inner quarter of a torus: 2π r (R π/2 − r)
    near(area(meshFace(fillet, 0).positions), 2 * Math.PI * 2 * (22 * Math.PI / 2 - 2))
  })
})

describe('picking and measuring', () => {
  test('says what a face is', () => {
    expect(describeFace(tube).rows).toEqual([['Diameter', 'Ø20'], ['Radius', 'R10'], ['Length', '30']])
    expect(describeFace({ ...tube, same: false }).title).toBe('Hole / bore')
    expect(describeFace(ring).rows).toEqual([['Diameter', 'Ø20'], ['Hole in the middle', 'Ø8'], ['Openings', '1']])
  })

  test('measures the way an inspector would', () => {
    const bottom = face({ kind: 'PLANE', loops: [circle(0, 0, 0, 10)] })
    expect(measure(bottom, ring, [[0, 0, 0], [0, 0, 30]])).toEqual({ label: 'Between the two faces', value: 30, unit: 'mm' })
    const other = face({ kind: 'CYL', o: [40, 0, 0], R: 5, same: false, loops: [] })
    expect(measure(tube, other, [[0, 0, 0], [0, 0, 0]]).value).toBe(40)
    expect(measure(tube, { ...tube, R: 4 }, [[0, 0, 0], [0, 0, 0]]).value).toBe(6)
  })

  const dim = (nominal: string, upper: string, lower: string, type = 'DIAMETER') => ({ balloonNo: '1', name: 'Dia', type, nominal, upper, lower })

  test('checks the model against the drawing limits', () => {
    expect(balloonMatches(describeFace(tube).sizes, [dim('20', '20.05', '19.95')])[0].inside).toBe(true)
    expect(balloonMatches(describeFace(tube).sizes, [dim('20', '19.98', '19.96')])[0].inside).toBe(false)
    expect(checkDrawing([tube], [dim('55', '55.1', '54.9')])[0]).toMatchObject({ face: null, model: null, inside: false })
    expect(checkDrawing([tube], [dim('20.2', '20.3', '20.1')])[0]).toMatchObject({ face: 0, model: 20, inside: false })
  })
})

describe('free-form faces', () => {
  const tris = [0, 0, 5, 10, 0, 5, 10, 10, 5, 0, 0, 5, 10, 10, 5, 0, 10, 5]
  const patch = face({ kind: 'NURBS', loops: [], tris })

  test('the triangles the server cut are drawn as they are, with flat normals facing the way the triangle runs', () => {
    const m = meshFace(patch, 3)
    expect(m.face).toBe(3)
    expect(m.positions).toEqual(tris)
    near(area(m.positions), 100)
    for (let i = 2; i < m.normals.length; i += 3) expect(m.normals[i]).toBeCloseTo(1, 9)
  })

  test('a face that could not be trimmed has no triangles and says why', () => {
    const refused = face({ kind: 'NURBS', loops: [], refused: 'wraps round' })
    expect(meshFace(refused, 0).positions).toEqual([])
    expect(describeFace(refused).rows.find(r => r[0] === 'Not drawn')?.[1]).toBe('wraps round')
  })

  test('picking one says what it is, and takes no part in drawing checks', () => {
    expect(describeFace(patch).title).toBe('Free-form surface')
    expect(describeFace(patch).sizes).toEqual([])
  })
})
