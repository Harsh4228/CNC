import { describe, expect, test } from 'bun:test'
import type { CamFeature } from './api'
import { buildPlanarOp, EMPTY_PLANAR, planarSummary, type PlanarForm } from './camPlanar'

const f = (o: Partial<PlanarForm>): PlanarForm => ({ ...EMPTY_PLANAR, ...o })
const features: CamFeature[] = [
  { id: 'E0', kind: 'EDGE', side: 'A', label: 'Part outline, side A (X -50 to 50)', dia: null, faces: [] },
  { id: 'E2', kind: 'EDGE', side: 'A', label: 'Step wall 1.1, 10 high', dia: null, faces: [] },
  { id: 'E3', kind: 'EDGE', side: 'B', label: 'Boss edge 2.1, 5 high', dia: null, faces: [] },
  { id: 'P0', kind: 'POCKET', side: 'A', label: 'Pocket 1', dia: null, faces: [] },
]

describe('planar by-hand operations', () => {
  test('a contour takes edges of one side, with separate wall and floor stock', () => {
    const r = buildPlanarOp('PLAN_CONTOUR', f({ toolDia: '10', wallStock: '0.3', floorStock: '0.5', lead: 'ARC', leadSize: '3', cornerRound: '2', engage: '2' }), ['E2'], features, 4)
    expect(r).toEqual({ op: expect.objectContaining({ kind: 'PLAN_CONTOUR', features: ['E2'], side: 'A', toolNo: 4, toolDia: 10, planar: expect.objectContaining({ wallStock: 0.3, floorStock: 0.5, finishPass: true, lead: 'ARC', leadSize: 3, cornerRound: 2, engage: 2 }) }) })
    expect(buildPlanarOp('PLAN_CONTOUR', f({ toolDia: '10' }), [], features, 4)).toEqual({ error: 'Tick the edges to cut in the list (step wall, boss edge or part outline)' })
    expect(buildPlanarOp('PLAN_CONTOUR', f({ toolDia: '10' }), ['E2', 'E3'], features, 4)).toEqual({ error: 'Choose edges of one side only; make another operation for the other side' })
    expect(buildPlanarOp('PLAN_CONTOUR', f({ toolDia: '10' }), ['P0'], features, 4)).toEqual({ error: 'Tick the edges to cut in the list (step wall, boss edge or part outline)' })
  })
  test('the part outline needs a depth and the blank margin', () => {
    expect(buildPlanarOp('PLAN_CONTOUR', f({ toolDia: '10' }), ['E0'], features, 1)).toEqual({ error: 'The part outline needs the cutting depth and how much bigger the blank is' })
    expect(buildPlanarOp('PLAN_CONTOUR', f({ toolDia: '10', cutDepth: '8', margin: '3' }), ['E0'], features, 1)).toEqual({ op: expect.objectContaining({ planar: expect.objectContaining({ cutDepth: 8, margin: 3 }) }) })
  })
  test('face milling from a typed boundary or one boss edge', () => {
    expect(buildPlanarOp('PLAN_FACE', f({ toolDia: '50', stock: '1' }), [], features, 1)).toEqual({ error: 'Type at least three corners of the boundary as X Y, one pair per line' })
    const typed = buildPlanarOp('PLAN_FACE', f({ toolDia: '50', stock: '1', boundary: '0 0\n40 0\n40 30', pattern: 'OFFSET', side: 'B' }), [], features, 1)
    expect(typed).toEqual({ op: expect.objectContaining({ kind: 'PLAN_FACE', features: [], side: 'B', stock: 1, planar: expect.objectContaining({ pattern: 'OFFSET', overrun: 0, boundary: [[0, 0], [40, 0], [40, 30]] }) }) })
    expect(buildPlanarOp('PLAN_FACE', f({ toolDia: '50', stock: '1', overrun: '-2' }), ['E3'], features, 1)).toEqual({ error: 'Overrun must be 0 or more' })
    expect(buildPlanarOp('PLAN_FACE', f({ toolDia: '50', stock: '1', overrun: '3' }), ['E3'], features, 1)).toEqual({ op: expect.objectContaining({ features: ['E3'], side: 'B' }) })
  })
  test('flat-floor cleanup needs pockets and the floor stock', () => {
    expect(buildPlanarOp('FLOOR_CLEAN', f({ toolDia: '8' }), ['P0'], features, 2)).toEqual({ error: 'Give the floor stock the roughing left (mm)' })
    expect(buildPlanarOp('FLOOR_CLEAN', f({ toolDia: '8', floorStock: '0.5' }), ['E2'], features, 2)).toEqual({ error: 'Click the pockets whose floor is to be cleaned' })
    const r = buildPlanarOp('FLOOR_CLEAN', f({ toolDia: '8', floorStock: '0.5', wallStock: '0.2' }), ['P0'], features, 2)
    expect(r).toEqual({ op: expect.objectContaining({ kind: 'FLOOR_CLEAN', features: ['P0'], planar: expect.objectContaining({ floorStock: 0.5, wallStock: 0.2 }) }) })
    expect('op' in r && planarSummary(r.op)).toBe('floor stock 0.5 · wall stock 0.2')
  })
})
