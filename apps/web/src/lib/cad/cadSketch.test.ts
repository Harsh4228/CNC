import { describe, expect, test } from 'bun:test'
import { type SketchDef, type SkConstraint, type SkConstraintBody, solveSketch, sketchLoops, sketchProblems } from './cadSketch'

const P = (id: string, x: number, y: number, fixed = false) => ({ id, x, y, ...(fixed && { fixed: true }) })
const L = (id: string, a: string, b: string) => ({ id, t: 'LINE' as const, a, b })
const k = (id: string, rest: SkConstraintBody) => ({ id, ...rest }) as SkConstraint
const at = (def: SketchDef, id: string) => { const p = def.points.find(q => q.id === id)!; return [p.x, p.y] }

/** A rough 4-sided shape the person drew roughly: the solver has to square it up to 40 x 20 */
const rough = (): SketchDef => ({
  points: [P('a', 0, 0, true), P('b', 38, 2), P('c', 41, 23), P('d', -2, 19)],
  entities: [L('l1', 'a', 'b'), L('l2', 'b', 'c'), L('l3', 'c', 'd'), L('l4', 'd', 'a')],
  constraints: [
    k('h1', { t: 'HORIZONTAL', e: 'l1' }), k('v1', { t: 'VERTICAL', e: 'l2' }), k('h2', { t: 'HORIZONTAL', e: 'l3' }), k('v2', { t: 'VERTICAL', e: 'l4' }),
    k('w', { t: 'DISTANCE', p: 'a', q: 'b', value: 40 }), k('h', { t: 'DISTANCE', p: 'b', q: 'c', value: 20 }),
  ],
})

describe('solver', () => {
  test('squares up a rough rectangle and is fully constrained', () => {
    const s = solveSketch(rough())
    expect(s.status).toBe('FULL')
    expect(s.dof).toBe(0)
    expect(s.problems).toEqual([])
    const [bx, by] = at(s.def, 'b'), [cx, cy] = at(s.def, 'c'), [dx, dy] = at(s.def, 'd')
    expect(bx).toBeCloseTo(40, 6); expect(by).toBeCloseTo(0, 6)
    expect(cx).toBeCloseTo(40, 6); expect(cy).toBeCloseTo(20, 6)
    expect(dx).toBeCloseTo(0, 6); expect(dy).toBeCloseTo(20, 6)
  })
  test('solving again changes nothing (so a saved sketch does not look edited)', () => {
    const once = solveSketch(rough())
    const twice = solveSketch(once.def)
    expect(twice.def).toEqual(once.def)
    expect(twice.status).toBe('FULL')
  })
  test('a missing dimension leaves a degree of freedom', () => {
    const d = rough()
    d.constraints = d.constraints.filter(c => c.id !== 'h')
    const s = solveSketch(d)
    expect(s.status).toBe('UNDER')
    expect(s.dof).toBe(1)
  })
  test('no constraints at all: every free coordinate is free', () => {
    const d = rough()
    d.constraints = []
    const s = solveSketch(d)
    expect(s.status).toBe('UNDER')
    expect(s.dof).toBe(6)
  })
  test('constraints that cannot both hold are reported by name', () => {
    const d = rough()
    d.constraints.push(k('w2', { t: 'DISTANCE', p: 'a', q: 'b', value: 55 }))
    const s = solveSketch(d)
    expect(s.status).toBe('CONFLICT')
    expect(s.bad.sort()).toEqual(expect.arrayContaining(['w', 'w2']))
    expect(s.problems[0]).toContain('cannot all be true')
    expect(s.def).toBe(d)
  })
  test('a redundant but consistent constraint is fine', () => {
    const d = rough()
    d.constraints.push(k('par', { t: 'PARALLEL', e: 'l1', f: 'l3' }), k('perp', { t: 'PERPENDICULAR', e: 'l1', f: 'l2' }))
    const s = solveSketch(d)
    expect(s.status).toBe('FULL')
    expect(s.dof).toBe(0)
  })
  test('parallel, perpendicular, equal and angle', () => {
    const d: SketchDef = {
      points: [P('a', 0, 0, true), P('b', 30, 4), P('c', 28, 22), P('e', 5, 40)],
      entities: [L('l1', 'a', 'b'), L('l2', 'a', 'c'), L('l3', 'b', 'e')],
      constraints: [
        k('x', { t: 'HORIZONTAL', e: 'l1' }), k('len', { t: 'DISTANCE', p: 'a', q: 'b', value: 30 }),
        k('ang', { t: 'ANGLE', e: 'l1', f: 'l2', value: 60 }), k('eq', { t: 'EQUAL', e: 'l1', f: 'l2' }),
        k('par', { t: 'PARALLEL', e: 'l3', f: 'l2' }), k('l3len', { t: 'DISTANCE', p: 'b', q: 'e', value: 30 }),
      ],
    }
    const s = solveSketch(d)
    expect(s.status).toBe('FULL')
    const [cx, cy] = at(s.def, 'c')
    expect(Math.hypot(cx, cy)).toBeCloseTo(30, 5)
    expect(Math.atan2(cy, cx) * 180 / Math.PI).toBeCloseTo(60, 5)
    const [ex, ey] = at(s.def, 'e')
    expect(Math.abs((ex - 30) * cy - ey * cx)).toBeLessThan(1e-4)
  })
  test('a circle held by radius and centre, a line tangent to it', () => {
    const d: SketchDef = {
      points: [P('o', 5, 5), P('a', -30, 14), P('b', 30, 16)],
      entities: [{ id: 'c1', t: 'CIRCLE', c: 'o', r: 4 }, L('l', 'a', 'b')],
      constraints: [
        k('ox', { t: 'X', p: 'o', value: 0 }), k('oy', { t: 'Y', p: 'o', value: 0 }), k('rad', { t: 'RADIUS', e: 'c1', value: 12 }),
        k('hz', { t: 'HORIZONTAL', e: 'l' }), k('tan', { t: 'TANGENT', e: 'l', f: 'c1' }),
        k('ax', { t: 'X', p: 'a', value: -30 }), k('bx', { t: 'X', p: 'b', value: 30 }),
      ],
    }
    const s = solveSketch(d)
    expect(s.status).toBe('FULL')
    expect(s.def.entities[0]).toMatchObject({ r: 12 })
    expect(Math.abs(at(s.def, 'a')[1])).toBeCloseTo(12, 5)
  })
  test('point on line, midpoint, point on circle, symmetric', () => {
    const d: SketchDef = {
      points: [P('a', 0, 0, true), P('b', 40, 0, true), P('m', 18, 3), P('p', 10, 8), P('q', 12, -7), P('o', 0, 0, true), P('s', 9, 3)],
      entities: [L('l', 'a', 'b'), { id: 'c', t: 'CIRCLE', c: 'o', r: 10 }],
      constraints: [
        k('mid', { t: 'MIDPOINT', p: 'm', e: 'l' }), k('rr', { t: 'RADIUS', e: 'c', value: 10 }),
        k('sym', { t: 'SYMMETRIC', p: 'p', q: 'q', e: 'l' }), k('px', { t: 'X', p: 'p', value: 6 }), k('pc', { t: 'POINT_ON_CIRCLE', p: 'p', e: 'c' }),
        k('onl', { t: 'POINT_ON_LINE', p: 's', e: 'l' }), k('sx', { t: 'X', p: 's', value: 25 }),
      ],
    }
    const s = solveSketch(d)
    expect(s.status).toBe('FULL')
    expect(at(s.def, 'm')).toEqual([20, 0].map(v => expect.closeTo(v, 6)))
    const [px, py] = at(s.def, 'p'), [qx, qy] = at(s.def, 'q')
    expect(py).toBeGreaterThan(0)
    expect(Math.hypot(px, py)).toBeCloseTo(10, 6)
    expect(qx).toBeCloseTo(px, 6); expect(qy).toBeCloseTo(-py, 6)
    expect(at(s.def, 's')[1]).toBeCloseTo(0, 6)
  })
  test('an arc keeps both ends on its circle', () => {
    const d: SketchDef = {
      points: [P('c', 0, 0, true), P('a', 10, 0, true), P('b', 3, 9)],
      entities: [{ id: 'arc', t: 'ARC', a: 'a', b: 'b', c: 'c' }],
      constraints: [k('ang', { t: 'POINT_ON_LINE', p: 'b', e: 'diag' })],
    }
    d.points.push(P('z', 7, 7, true))
    d.entities.push(L('diag', 'c', 'z'))
    const s = solveSketch(d)
    expect(s.status).toBe('FULL')
    const [bx, by] = at(s.def, 'b')
    expect(Math.hypot(bx, by)).toBeCloseTo(10, 6)
    expect(bx).toBeCloseTo(by, 6)
  })
  test('a sketch of fixed points only', () => {
    const s = solveSketch({ points: [P('a', 0, 0, true), P('b', 5, 0, true)], entities: [L('l', 'a', 'b')], constraints: [] })
    expect(s.status).toBe('FULL')
    expect(s.dof).toBe(0)
  })
})

describe('wiring checks', () => {
  test('names that are not there, bad kinds, duplicates', () => {
    const d = rough()
    d.constraints.push(k('bad1', { t: 'HORIZONTAL', e: 'nope' }), k('bad2', { t: 'DISTANCE', p: 'a', q: 'zz', value: 3 }))
    expect(sketchProblems(d)).toEqual(expect.arrayContaining(['bad1 uses the shape nope, which is not there', 'bad2 uses the point zz, which is not there']))
    const e = rough()
    e.constraints.push(k('t', { t: 'TANGENT', e: 'l1', f: 'l2' }))
    expect(sketchProblems(e)).toContain('t: l2 must be a circle or an arc')
    const f = rough()
    f.points.push(P('a', 1, 1))
    expect(sketchProblems(f)).toContain('Two points have the same name')
    const g = rough()
    g.constraints.push(k('neg', { t: 'DISTANCE', p: 'a', q: 'b', value: -3 }), k('r0', { t: 'RADIUS', e: 'l1', value: 3 }))
    expect(sketchProblems(g)).toEqual(expect.arrayContaining(['neg: a distance cannot be negative', 'r0: l1 must be a circle or an arc']))
  })
  test('equal needs the same kind of shape', () => {
    const d: SketchDef = { points: [P('a', 0, 0), P('b', 5, 0), P('c', 0, 5)], entities: [L('l', 'a', 'b'), { id: 'c1', t: 'CIRCLE', c: 'c', r: 2 }], constraints: [k('e', { t: 'EQUAL', e: 'l', f: 'c1' })] }
    expect(solveSketch(d).status).toBe('INVALID')
  })
  test('an invalid sketch returns the input untouched', () => {
    const d = rough()
    d.constraints.push(k('x', { t: 'HORIZONTAL', e: 'ghost' }))
    const s = solveSketch(d)
    expect(s.status).toBe('INVALID')
    expect(s.def).toBe(d)
  })
})

describe('outline and holes', () => {
  test('a solved rectangle is one closed path', () => {
    const r = sketchLoops(solveSketch(rough()))
    if ('error' in r) throw new Error(r.error)
    expect(r.outer.kind).toBe('PATH')
    expect(r.inner).toEqual([])
    const o = r.outer as { start: number[]; segs: { t: string; to: number[] }[] }
    expect(o.start).toEqual([0, 0])
    // the closing line is left to the path: three segments for four sides
    expect(o.segs.map(s => s.t)).toEqual(['L', 'L', 'L'])
    expect(o.segs[0].to[0]).toBeCloseTo(40, 6)
  })
  test('a circle inside it is a hole; the biggest outline is the outer one', () => {
    const d = rough()
    d.points.push(P('o', 20, 10, true))
    d.entities.push({ id: 'hole', t: 'CIRCLE', c: 'o', r: 4 })
    const r = sketchLoops(solveSketch(d))
    if ('error' in r) throw new Error(r.error)
    expect(r.outer.kind).toBe('PATH')
    expect(r.inner).toEqual([{ kind: 'CIRCLE', cx: 20, cy: 10, r: 4 }])
  })
  test('lines joined by "points together" form one outline', () => {
    const d: SketchDef = {
      points: [P('a', 0, 0, true), P('b', 30, 0), P('c', 30, 10), P('b2', 30, 0), P('c2', 30, 10), P('e', 0, 10)],
      entities: [L('l1', 'a', 'b'), L('l2', 'b2', 'c'), L('l3', 'c2', 'e'), L('l4', 'e', 'a')],
      constraints: [k('j1', { t: 'COINCIDENT', p: 'b', q: 'b2' }), k('j2', { t: 'COINCIDENT', p: 'c', q: 'c2' })],
    }
    const r = sketchLoops(solveSketch(d))
    expect('error' in r).toBe(false)
  })
  test('an open outline says where', () => {
    const d: SketchDef = { points: [P('a', 0, 0), P('b', 10, 0), P('c', 10, 10)], entities: [L('l1', 'a', 'b'), L('l2', 'b', 'c')], constraints: [] }
    const r = sketchLoops(solveSketch(d))
    expect('error' in r && r.error).toContain('The outline is open near 10, 10')
  })
  test('two separate outlines are refused', () => {
    const d = rough()
    d.points.push(P('o', 200, 200, true))
    d.entities.push({ id: 'far', t: 'CIRCLE', c: 'o', r: 3 })
    const r = sketchLoops(solveSketch(d))
    expect('error' in r && r.error).toContain('two separate outlines')
  })
  test('nothing drawn', () => {
    const r = sketchLoops(solveSketch({ points: [], entities: [], constraints: [] }))
    expect('error' in r && r.error).toContain('Draw a closed outline')
  })
  test('a D shape: a line and an arc, the arc closing the outline', () => {
    const d: SketchDef = {
      points: [P('a', 0, -10, true), P('b', 0, 10, true), P('c', 0, 0, true)],
      entities: [L('l', 'a', 'b'), { id: 'arc', t: 'ARC', a: 'b', b: 'a', c: 'c', ccw: false }],
      constraints: [],
    }
    const r = sketchLoops(solveSketch(d))
    if ('error' in r) throw new Error(r.error)
    const o = r.outer as { segs: { t: string; via?: number[]; to: number[] }[] }
    expect(o.segs.map(s => s.t)).toEqual(['L', 'A'])
    // clockwise from b (top) round to a (bottom): the middle is on the +X side
    expect(o.segs[1].via![0]).toBeCloseTo(10, 6)
    expect(o.segs[1].via![1]).toBeCloseTo(0, 6)
  })
})
