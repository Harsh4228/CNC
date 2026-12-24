// Finding picked edges and faces again, and the frames sketches sit on — pure, no kernel.
import { describe, expect, test } from 'bun:test'
import {
  type Box3, type EdgeDesc, type FaceDesc, boxU, edgeRef, faceAtTriangle, faceFrame, faceRef, matchEdge, matchEdges, matchFace,
  moveFrame, planeFrame, raySegmentParam, segDist, toWorld, toggleEdge, toggleFace, yOf,
} from './cadPick'

/** Without -0, which toEqual tells apart from 0 */
const z = (v: number[]) => v.map(x => x + 0)
const box = (w: number, l: number, h: number): Box3 => ({ min: [-w / 2, -l / 2, 0], max: [w / 2, l / 2, h] })
/** The 4 upright edges of a w × l × h block standing on z = 0 */
const uprights = (w: number, l: number, h: number): EdgeDesc[] =>
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => ({ kind: 'LINE', at: [sx * w / 2, sy * l / 2, h / 2], dir: [0, 0, 1], len: h }))
const across = (w: number, l: number, h: number): EdgeDesc[] =>
  [0, h].flatMap(z => [{ kind: 'LINE' as const, at: [0, -l / 2, z] as [number, number, number], dir: [1, 0, 0] as [number, number, number], len: w }])
const faces = (w: number, l: number, h: number): FaceDesc[] => [
  { kind: 'PLANE', at: [0, 0, h], normal: [0, 0, 1] }, { kind: 'PLANE', at: [0, 0, 0], normal: [0, 0, -1] },
  { kind: 'PLANE', at: [w / 2, 0, h / 2], normal: [1, 0, 0] }, { kind: 'PLANE', at: [-w / 2, 0, h / 2], normal: [-1, 0, 0] },
  { kind: 'PLANE', at: [0, l / 2, h / 2], normal: [0, 1, 0] }, { kind: 'PLANE', at: [0, -l / 2, h / 2], normal: [0, -1, 0] },
]

describe('a picked edge is found again', () => {
  test('keeps where it was, rounded, with its place in the box', () => {
    const r = edgeRef({ kind: 'LINE', at: [20.000001, 10, 5], dir: [0, 0, 2], len: 10 }, box(40, 20, 10))
    expect(r).toEqual({ kind: 'LINE', at: [20, 10, 5], u: [1, 1, 0.5], dir: [0, 0, 1], len: 10 })
    expect(Object.is(edgeRef({ kind: 'OTHER', at: [-0.00001, 0, 0], len: 1 }, box(1, 1, 1)).at[0], -0)).toBe(false)
  })
  test('the same edge on the same part', () => {
    const b = box(40, 20, 10), list = uprights(40, 20, 10)
    expect(matchEdge(edgeRef(list[2], b), list, b)).toBe(2)
  })
  test('the right-back edge stays picked when the part gets wider and longer', () => {
    const ref = edgeRef(uprights(40, 20, 10)[2], box(40, 20, 10))
    expect(matchEdge(ref, uprights(70, 35, 10), box(70, 35, 10))).toBe(2)
  })
  test('an edge running another way is never taken for it', () => {
    const b = box(40, 20, 10)
    const ref = edgeRef(uprights(40, 20, 10)[0], b)
    expect(matchEdge(ref, across(40, 20, 10), b)).toBe(-1)
    expect(matchEdge({ ...ref, kind: 'CIRCLE' }, uprights(40, 20, 10), b)).toBe(-1)
  })
  test('nothing near enough counts as gone', () => {
    const b = box(40, 20, 10)
    const far = edgeRef({ kind: 'LINE', at: [500, 500, 5], dir: [0, 0, 1], len: 10 }, { min: [0, 0, 0], max: [1000, 1000, 10] })
    expect(matchEdge({ ...far, u: [9, 9, 9] }, uprights(40, 20, 10), b)).toBe(-1)
  })
  test('several refs: each edge once, and how many are missing', () => {
    const b = box(40, 20, 10), list = uprights(40, 20, 10)
    const r = edgeRef(list[1], b)
    const gone = { ...edgeRef(list[0], b), kind: 'CIRCLE' as const }
    expect(matchEdges([r, r, gone], list, b)).toEqual({ found: [1], missing: 1 })
  })
  test('a click adds an edge, a second click on it takes it away', () => {
    const b = box(40, 20, 10), list = uprights(40, 20, 10)
    const one = toggleEdge([], list, 3, b)
    expect(one).toHaveLength(1)
    const two = toggleEdge(one, list, 0, b)
    expect(matchEdges(two, list, b).found.sort()).toEqual([0, 3])
    expect(toggleEdge(two, list, 3, b)).toEqual([two[1]])
  })
})

describe('a picked face is found again', () => {
  test('the top face is not the bottom face, though both are in the middle', () => {
    const b = box(40, 20, 10), list = faces(40, 20, 10)
    expect(matchFace(faceRef(list[0], b), list, b)).toBe(0)
    expect(matchFace(faceRef(list[1], b), list, b)).toBe(1)
    // the right side stays the right side on a wider part
    expect(matchFace(faceRef(list[2], b), faces(80, 20, 10), box(80, 20, 10))).toBe(2)
  })
  test('toggle', () => {
    const b = box(40, 20, 10), list = faces(40, 20, 10)
    const t = toggleFace(toggleFace([], list, 0, b), list, 4, b)
    expect(t).toHaveLength(2)
    expect(toggleFace(t, list, 0, b)).toHaveLength(1)
  })
})

describe('frames', () => {
  test('the named planes face the way the kernel has them', () => {
    expect(planeFrame('XY', 5)).toEqual({ o: [0, 0, 5], x: [1, 0, 0], n: [0, 0, 1] })
    expect(z(planeFrame('XZ', 5).o)).toEqual([0, -5, 0])
    expect(z(yOf(planeFrame('XZ')))).toEqual([0, 0, 1])
    expect(z(yOf(planeFrame('YZ')))).toEqual([0, 0, 1])
  })
  test('on the front face X runs right and Y up; on the top face as on XY', () => {
    const front = faceFrame({ kind: 'PLANE', at: [0, -10, 5], normal: [0, -1, 0] })!
    expect(z(front.x)).toEqual([1, 0, 0])
    expect(z(yOf(front))).toEqual([0, 0, 1])
    expect(z(toWorld(front, 3, 2, 1))).toEqual([3, -11, 7])
    const top = faceFrame({ kind: 'PLANE', at: [0, 0, 10], normal: [0, 0, 1] })!
    expect(z(yOf(top))).toEqual([0, 1, 0])
    expect(faceFrame({ kind: 'CYLINDER', at: [0, 0, 0] })).toBeNull()
  })
  test('a datum moved and tilted', () => {
    const f = moveFrame(planeFrame('XY'), 20, 90, 'X')
    expect(f.o).toEqual([0, 0, 20])
    expect(f.n.map(v => Math.round(v * 1e9) / 1e9 + 0)).toEqual([0, -1, 0])
    const g = moveFrame(planeFrame('XY'), 0, 30, 'Y')
    expect(g.n[0]).toBeCloseTo(Math.sin(Math.PI / 6), 9)
    expect(g.n[2]).toBeCloseTo(Math.cos(Math.PI / 6), 9)
  })
  test('box place', () => {
    expect(boxU([0, 0, 5], box(40, 20, 10))).toEqual([0.5, 0.5, 0.5])
    expect(boxU([3, 0, 0], { min: [0, 0, 0], max: [10, 0, 0] })[1]).toBe(0.5)
  })
})

describe('view hit tests', () => {
  test('distance to a screen segment', () => {
    expect(segDist([5, 3], [0, 0], [10, 0])).toEqual({ d: 3, t: 0.5 })
    expect(segDist([-4, 3], [0, 0], [10, 0])).toEqual({ d: 5, t: 0 })
    expect(segDist([1, 1], [0, 0], [0, 0]).d).toBeCloseTo(Math.SQRT2, 12)
  })
  test('where along an edge the mouse ray passes nearest', () => {
    // a ray straight down through x = 3 meets the edge from x 0 to 10 at 30%
    expect(raySegmentParam([3, 0, 50], [0, 0, -1], [0, 0, 0], [10, 0, 0])).toBeCloseTo(0.3, 12)
    // a slanted ray: nearest where it crosses the edge's line, not at its screen fraction
    expect(raySegmentParam([0, -10, 10], [0.5, 1, -1], [0, 0, 0], [10, 0, 0])).toBeCloseTo(0.5, 9)
    // past the end: clamped
    expect(raySegmentParam([20, 0, 5], [0, 0, -1], [0, 0, 0], [10, 0, 0])).toBe(1)
    // parallel to the edge
    expect(raySegmentParam([4, 1, 0], [1, 0, 0], [0, 0, 0], [10, 0, 0])).toBeCloseTo(0.4, 12)
  })
  test('which face a triangle belongs to', () => {
    const fs = [{ start: 0, count: 6 }, { start: 6, count: 12 }]
    expect(faceAtTriangle(fs, 0)).toBe(0)
    expect(faceAtTriangle(fs, 1)).toBe(0)
    expect(faceAtTriangle(fs, 2)).toBe(1)
    expect(faceAtTriangle(fs, 6)).toBe(-1)
  })
})
