import { describe, expect, test } from 'bun:test'
import { between, buildEdges, circumcircle, describeEdge, fitCircle, inFrame, nearOnSegment2D, snapAt, type Project } from './camSnap'

type V = [number, number, number]
const circle = (r: number, z: number, n = 36, cx = 0, cy = 0): V[] => Array.from({ length: n }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n), z])
const rect = (w: number, h: number, z = 0): V[] => [[0, 0, z], [w, 0, z], [w, h, z], [0, h, z]]
// Top view: model x,y straight to pixels, 1 mm = 10 px
const top: Project = p => [p[0] * 10, p[1] * 10]
const frame = { o: [10, 0, 0] as V, u: [1, 0, 0] as V, v: [0, 1, 0] as V, d: [0, 0, 1] as V }

describe('edges', () => {
  test('a circle loop becomes one circle with its centre and radius', () => {
    const c = fitCircle(circle(5, 2, 36, 7, 3))!
    expect(c.radius).toBeCloseTo(5, 6)
    expect(c.centre[0]).toBeCloseTo(7, 6); expect(c.centre[1]).toBeCloseTo(3, 6); expect(c.centre[2]).toBeCloseTo(2, 6)
  })
  test('three points in a line are not a circle', () => { expect(circumcircle([0, 0, 0], [1, 0, 0], [2, 0, 0])).toBeNull() })
  test('an oval is not a circle', () => { expect(fitCircle(circle(5, 0).map(p => [p[0] * 1.5, p[1], p[2]] as V))).toBeNull() })
  test('a rectangle gives four straight edges; a shared edge is kept once', () => {
    const e = buildEdges([[rect(20, 10)], [rect(20, 10).reverse()]])
    expect(e.filter(x => x.kind === 'LINE').length).toBe(4)
    expect(e.length).toBe(4)
    expect(e.map(x => Math.round(x.length)).sort()).toEqual([10, 10, 20, 20])
  })
  test('collinear sample points on a side do not split it', () => {
    const sq: V[] = [[0, 0, 0], [5, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]]
    const e = buildEdges([[sq]])
    expect(e.length).toBe(4)
    expect(e.some(x => Math.abs(x.length - 10) < 1e-9 && x.pts.length === 2)).toBe(true)
  })
  test('describing', () => {
    expect(describeEdge(buildEdges([[circle(5, 0)]])[0])).toContain('radius 5')
  })
})

describe('snapping in screen space', () => {
  const edges = buildEdges([[rect(20, 10)], [circle(2, 0, 36, 10, 5)]])
  test('near a corner snaps to the corner', () => {
    const s = snapAt(edges, [3, 4], top)!
    expect(s.kind).toBe('VERTEX'); expect(s.point).toEqual([0, 0, 0])
  })
  test('near the centre of a hole snaps to the centre, though no edge is there', () => {
    const s = snapAt(edges, [101, 52], top)!
    expect(s.kind).toBe('CENTRE')
    expect(s.point[0]).toBeCloseTo(10, 6)
  })
  test('near the middle of a side snaps to the midpoint', () => {
    const s = snapAt(edges, [100, 3], top)!
    expect(s.kind).toBe('MIDPOINT'); expect(s.point).toEqual([10, 0, 0])
  })
  test('elsewhere on a side it lands on the edge at the nearest point', () => {
    const s = snapAt(edges, [60, 5], top)!
    expect(s.kind).toBe('EDGE'); expect(s.point[0]).toBeCloseTo(6, 6); expect(s.point[1]).toBeCloseTo(0, 6)
  })
  test('too far away finds nothing', () => { expect(snapAt(edges, [150, 50], top, 12)).toBeNull() })
  test('behind the camera is ignored', () => { expect(snapAt(edges, [0, 0], () => null)).toBeNull() })
  test('the pixel distance counts, not the model distance (zoomed out, a bigger model gap still snaps)', () => {
    const far: Project = p => [p[0] * 0.5, p[1] * 0.5]
    expect(snapAt(edges, [0.5, 0.5], far, 6)!.kind).toBe('VERTEX')
  })
})

describe('segment maths and measuring', () => {
  test('nearest on a segment is clamped to its ends', () => {
    expect(nearOnSegment2D([-5, 0], [0, 0], [10, 0])).toEqual({ t: 0, d: 5 })
    expect(nearOnSegment2D([5, 3], [0, 0], [10, 0])).toEqual({ t: 0.5, d: 3 })
  })
  test('coordinates are in the machining frame', () => { expect(inFrame([13, 4, 6], frame)).toEqual([3, 4, 6]) })
  test('point to point', () => {
    const r = between([10, 0, 0], [13, 4, 0], frame)
    expect(r).toEqual({ distance: 5, dx: 3, dy: 4, dz: 0 })
  })
})
