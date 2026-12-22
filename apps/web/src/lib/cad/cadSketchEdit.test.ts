import { describe, expect, test } from 'bun:test'
import { solveSketch } from './cadSketch'
import { addPoint, addShape, changeKind, defaultConstraint, newId, rectTemplate, removeConstraint, removeEntity, removePoint, shapesFor, withTarget } from './cadSketchEdit'

const must = <T>(v: T | string): T => { if (typeof v === 'string') throw new Error(v); return v }

describe('starting sketch', () => {
  test('the rectangle template is fully constrained', () => {
    const s = solveSketch(rectTemplate())
    expect(s.status).toBe('FULL')
    expect(s.dof).toBe(0)
  })
})

describe('adding', () => {
  test('ids are the next free one', () => {
    expect(newId('p', ['p1', 'p2', 'p4'])).toBe('p3')
    expect(newId('l', [])).toBe('l1')
  })
  test('a point, then a line between points', () => {
    let d = must(addPoint(rectTemplate(), 5, 5))
    expect(d.points.at(-1)).toEqual({ id: 'p5', x: 5, y: 5 })
    d = must(addShape(d, { t: 'LINE', a: 'p5', b: 'p1' }))
    expect(d.entities.at(-1)).toMatchObject({ id: 'l5', t: 'LINE', a: 'p5', b: 'p1' })
  })
  test('shapes are checked', () => {
    const d = rectTemplate()
    expect(addShape(d, { t: 'LINE', a: 'p1', b: 'p1' })).toBe('A line needs two different points')
    expect(addShape(d, { t: 'LINE', a: 'p1', b: 'nope' })).toBe('Choose the points first')
    expect(addShape(d, { t: 'ARC', a: 'p1', b: 'p2', c: 'p2' })).toContain('three different points')
    expect(addShape(d, { t: 'CIRCLE', c: 'p1', r: 0 })).toBe('A circle needs a radius above 0')
    expect(typeof addShape(d, { t: 'CIRCLE', c: 'p1', r: 3 })).toBe('object')
  })
})

describe('removing', () => {
  test('a shape takes its constraints with it', () => {
    const d = removeEntity(rectTemplate(), 'l1')
    expect(d.entities.map(e => e.id)).toEqual(['l2', 'l3', 'l4'])
    expect(d.constraints.map(c => c.id)).toEqual(['k2', 'k3', 'k4', 'k5', 'k6'])
  })
  test('a point takes the shapes drawn through it and their constraints', () => {
    const d = removePoint(rectTemplate(), 'p2')
    expect(d.points.map(p => p.id)).toEqual(['p1', 'p3', 'p4'])
    expect(d.entities.map(e => e.id)).toEqual(['l3', 'l4'])
    // k1 (on l1), k2 (on l2), k5 and k6 (use p2) are gone; k3 and k4 stay
    expect(d.constraints.map(c => c.id)).toEqual(['k3', 'k4'])
  })
  test('a constraint alone', () => {
    expect(removeConstraint(rectTemplate(), 'k5').constraints.length).toBe(5)
  })
  test('what is left of a pruned sketch still solves', () => {
    expect(solveSketch(removePoint(rectTemplate(), 'p4')).status).not.toBe('INVALID')
  })
})

describe('new constraints', () => {
  test('a dimension starts at the measured value, so adding it moves nothing', () => {
    let d = rectTemplate()
    d = { ...d, constraints: d.constraints.filter(c => c.id !== 'k5') }
    const c = must(defaultConstraint(d, 'DISTANCE'))
    expect(c).toMatchObject({ t: 'DISTANCE', p: 'p1', q: 'p2', value: 40 })
    const before = solveSketch(d).def
    const after = solveSketch({ ...d, constraints: [...d.constraints, c] }).def
    expect(after.points).toEqual(before.points)
  })
  test('radius and angle are measured too', () => {
    const d = must(addShape(must(addPoint(rectTemplate(), 10, 10)), { t: 'CIRCLE', c: 'p5', r: 7 }))
    expect(must(defaultConstraint(d, 'RADIUS'))).toMatchObject({ t: 'RADIUS', e: 'c1', value: 7 })
    expect(must(defaultConstraint(rectTemplate(), 'ANGLE'))).toMatchObject({ t: 'ANGLE', e: 'l1', f: 'l2', value: 90 })
  })
  test('it says what is missing', () => {
    const empty = { points: [], entities: [], constraints: [] }
    expect(defaultConstraint(empty, 'HORIZONTAL')).toBe('Add (or use) lines first')
    expect(defaultConstraint(empty, 'COINCIDENT')).toBe('Add more points first')
    expect(defaultConstraint(rectTemplate(), 'RADIUS')).toBe('Add a circle or an arc first')
    expect(defaultConstraint(rectTemplate(), 'TANGENT')).toBe('Add a circle or an arc first')
  })
  test('two-shape constraints pick two different shapes', () => {
    expect(must(defaultConstraint(rectTemplate(), 'PARALLEL'))).toMatchObject({ e: 'l1', f: 'l2' })
    const oneLine = { points: rectTemplate().points.slice(0, 2), entities: [rectTemplate().entities[0]], constraints: [] }
    expect(defaultConstraint(oneLine, 'PARALLEL')).toBe('Add (or use) lines first')
  })
  test('ids of new constraints are unique', () => {
    const d = rectTemplate()
    const c = must(defaultConstraint(d, 'COINCIDENT'))
    expect(d.constraints.some(x => x.id === c.id)).toBe(false)
  })
  test('shapesFor filters by kind', () => {
    const d = must(addShape(must(addPoint(rectTemplate(), 10, 10)), { t: 'CIRCLE', c: 'p5', r: 7 }))
    expect(shapesFor(d, 'line').length).toBe(4)
    expect(shapesFor(d, 'round').map(e => e.id)).toEqual(['c1'])
    expect(shapesFor(d, 'any').length).toBe(5)
  })
})

describe('editing a constraint', () => {
  test('retarget one side', () => {
    const c = must(defaultConstraint(rectTemplate(), 'PARALLEL'))
    expect(withTarget(c, 'f', 'l3')).toMatchObject({ e: 'l1', f: 'l3' })
  })
  test('change of kind keeps the id and fitting targets', () => {
    const d = rectTemplate()
    const c = must(defaultConstraint(d, 'PARALLEL'))
    const next = must(changeKind(d, withTarget(c, 'f', 'l3'), 'PERPENDICULAR'))
    expect(next).toMatchObject({ id: c.id, t: 'PERPENDICULAR', e: 'l1', f: 'l3' })
  })
  test('change to a kind that has nothing to aim at is refused with a reason', () => {
    const d = rectTemplate()
    expect(changeKind(d, d.constraints[0], 'RADIUS')).toBe('Add a circle or an arc first')
  })
})
