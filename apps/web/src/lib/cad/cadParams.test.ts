import { describe, expect, test } from 'bun:test'
import { type CadDoc, type Feature, builtCount, docProblems, holeDia } from './cadDoc'
import { dropExprUnder, evalExpr, evalParams, nextParamName, resolveDoc, setExprAt } from './cadParams'
import { THREADS, tapDrillOf, threadOf } from './cadThreads'

const val = (src: string, names: Record<string, number> = {}) => {
  const r = evalExpr(src, names)
  if ('error' in r) throw new Error(r.error)
  return r.value
}
const err = (src: string, names: Record<string, number> = {}) => {
  const r = evalExpr(src, names)
  return 'error' in r ? r.error : `value ${r.value}`
}

describe('expressions', () => {
  test('arithmetic and precedence', () => {
    expect(val('2 + 3 * 4')).toBe(14)
    expect(val('(2 + 3) * 4')).toBe(20)
    expect(val('10 / 4')).toBe(2.5)
    expect(val('7 - 2 - 1')).toBe(4)
    expect(val('2 ^ 3 ^ 2')).toBe(512)
    expect(val('-2 ^ 2')).toBe(-4)
    expect(val('2 ^ -1')).toBe(0.5)
    expect(val('--3')).toBe(3)
    expect(val('1.5e2')).toBe(150)
    expect(val('.5 + .25')).toBe(0.75)
  })
  test('names and constants', () => {
    expect(val('width / 2 + 3', { width: 40 })).toBe(23)
    expect(val('pi * 2')).toBeCloseTo(6.2832, 4)
  })
  test('functions, angles in degrees', () => {
    expect(val('sqrt(16)')).toBe(4)
    expect(val('max(3, 9, 5)')).toBe(9)
    expect(val('min(3, 9, 5)')).toBe(3)
    expect(val('sin(30)')).toBeCloseTo(0.5, 10)
    expect(val('cos(60)')).toBeCloseTo(0.5, 10)
    expect(val('atan2(1, 1)')).toBeCloseTo(45, 10)
    expect(val('hypot(3, 4)')).toBe(5)
    expect(val('round(2.6) + floor(2.6) + ceil(2.1)')).toBe(8)
  })
  test('plain-words errors', () => {
    expect(err('wdth * 2', { width: 1 })).toBe('Unknown name "wdth"')
    expect(err('5 / 0')).toBe('Cannot divide by 0')
    expect(err('5 / (2 - 2)')).toBe('Cannot divide by 0')
    expect(err('(2 + 3')).toBe('Missing ")"')
    expect(err('2 +')).toBe('The expression ends too early')
    expect(err('2 $ 3')).toBe('Unexpected "$"')
    expect(err('2 3')).toBe('Unexpected "3"')
    expect(err('')).toBe('Write a number or an expression')
    expect(err('foo(1)')).toBe('Unknown function "foo"')
    expect(err('sqrt(1, 2)')).toBe('sqrt() takes 1 value')
    expect(err('atan2(1)')).toBe('atan2() takes 2 values')
    expect(err('sqrt(-1)')).toBe('The result is not a number')
    expect(err('9' + '9'.repeat(400))).toContain('Too long')
    expect(err('('.repeat(60) + '1' + ')'.repeat(60))).toBe('Too many brackets inside each other')
  })
  test('it never runs code', () => {
    expect(err('process.exit()')).toBe('Unexpected "."')
    expect(err('constructor')).toBe('Unknown name "constructor"')
    expect(err('__proto__')).toBe('Unknown name "__proto__"')
    expect(err('toString(1)')).toBe('Unknown function "toString"')
  })
})

describe('parameters', () => {
  test('each uses the ones above it', () => {
    const r = evalParams([{ name: 'w', expr: '40' }, { name: 'half', expr: 'w / 2' }, { name: 'both', expr: 'half + w' }])
    expect(r.values).toEqual({ w: 40, half: 20, both: 60 })
    expect(r.errors).toEqual({})
  })
  test('a parameter that uses one below it, or a bad one, is reported and unknown after', () => {
    const r = evalParams([{ name: 'a', expr: 'b + 1' }, { name: 'b', expr: '2' }, { name: 'c', expr: 'a' }])
    expect(r.errors.a).toBe('Unknown name "b"')
    expect(r.errors.c).toBe('Unknown name "a"')
    expect(r.values).toEqual({ b: 2 })
  })
  test('bad names', () => {
    const r = evalParams([{ name: '2x', expr: '1' }, { name: 'sin', expr: '1' }, { name: 'a', expr: '1' }, { name: 'a', expr: '2' }, { name: 'pi', expr: '3' }])
    expect(r.errors['2x']).toContain('letters')
    expect(r.errors.sin).toContain('already a function')
    expect(r.errors.a).toBe('Two parameters have this name')
    expect(r.errors.pi).toContain('already a function or constant')
    expect(r.values).toEqual({ a: 1 })
  })
})

const box = (id: string, extra: Partial<Extract<Feature, { type: 'BOX' }>> = {}): Feature => ({ id, type: 'BOX', cx: 0, cy: 0, cz: 0, w: 10, l: 10, h: 10, mode: 'ADD', ...extra })
const extrude = (id: string): Feature => ({ id, type: 'EXTRUDE', profile: { plane: 'XY', offset: 0, outer: { kind: 'RECT', cx: 0, cy: 0, w: 10, h: 10 } }, depth: 5, mode: 'ADD' })

describe('resolving a document', () => {
  test('nothing to do: the same document comes back', () => {
    const d: CadDoc = { version: 1, features: [box('a')] }
    expect(resolveDoc(d).doc).toBe(d)
  })
  test('expression numbers are written into the features', () => {
    const d: CadDoc = { version: 1, params: [{ name: 'w', expr: '40' }], features: [box('a', { expr: { w: 'w', l: 'w / 2', h: 'w / 4 + 1' } })] }
    const r = resolveDoc(d)
    expect(r.problems).toEqual([])
    expect(r.doc.features[0]).toMatchObject({ w: 40, l: 20, h: 11 })
  })
  test('changing a parameter moves every number that uses it', () => {
    let d: CadDoc = { version: 1, params: [{ name: 'w', expr: '40' }], features: [box('a', { expr: { w: 'w' } }), box('b', { expr: { w: 'w * 2' } })] }
    d = resolveDoc(d).doc
    expect(d.features.map(f => (f as { w: number }).w)).toEqual([40, 80])
    d = resolveDoc({ ...d, params: [{ name: 'w', expr: '25' }] }).doc
    expect(d.features.map(f => (f as { w: number }).w)).toEqual([25, 50])
  })
  test('nested paths (a sketch loop) and optional numbers', () => {
    const d: CadDoc = { version: 1, params: [{ name: 'd', expr: '12' }], features: [{ ...extrude('e'), expr: { depth: 'd / 2', 'profile.outer.w': 'd * 3' } }] }
    const f = resolveDoc(d).doc.features[0] as Extract<Feature, { type: 'EXTRUDE' }>
    expect(f.depth).toBe(6)
    expect((f.profile.outer as { w: number }).w).toBe(36)
  })
  test('a failing expression keeps the old number and is reported on its feature', () => {
    const d: CadDoc = { version: 1, features: [box('a', { expr: { w: 'nope * 2' } })] }
    const r = resolveDoc(d)
    expect(r.problems).toEqual([{ id: 'a', message: '"nope * 2": Unknown name "nope"' }])
    expect((r.doc.features[0] as { w: number }).w).toBe(10)
  })
  test('setExprAt adds and removes an expression', () => {
    const f = box('a')
    const withExpr = setExprAt(f, 'w', 'a + 1')
    expect(withExpr.expr).toEqual({ w: 'a + 1' })
    expect(setExprAt(withExpr, 'w', undefined).expr).toBeUndefined()
    expect(f.expr).toBeUndefined()
  })
})

describe('replacing a sketch', () => {
  test('expressions at and under its path go, the others stay', () => {
    const f: Feature = { ...extrude('e'), expr: { depth: 'd', 'profile.outer.w': 'w', 'profile.outer.h': 'h', 'profile.inner.0.r': 'r', 'profile.offset': 'o' } }
    expect(dropExprUnder(f, 'profile.outer').expr).toEqual({ depth: 'd', 'profile.inner.0.r': 'r', 'profile.offset': 'o' })
    expect(dropExprUnder(f, 'profile.inner').expr).toEqual({ depth: 'd', 'profile.outer.w': 'w', 'profile.outer.h': 'h', 'profile.offset': 'o' })
    expect(dropExprUnder(f, 'profile').expr).toEqual({ depth: 'd' })
  })
  test('a path that only starts with the same letters is not under it', () => {
    const f: Feature = { ...extrude('e'), expr: { 'profile.outer2.w': 'w', 'profile.outer.w': 'w' } }
    expect(dropExprUnder(f, 'profile.outer').expr).toEqual({ 'profile.outer2.w': 'w' })
  })
  test('no expressions left: the key is removed', () => {
    const f: Feature = { ...extrude('e'), expr: { 'profile.outer.w': 'w' } }
    expect(dropExprUnder(f, 'profile.outer').expr).toBeUndefined()
    expect(dropExprUnder(extrude('x'), 'profile')).toEqual(extrude('x'))
  })
})

test('a new parameter gets a free name', () => {
  expect(nextParamName([])).toBe('p1')
  expect(nextParamName([{ name: 'p1', expr: '1' }, { name: 'p3', expr: '1' }])).toBe('p2')
})

describe('rollback marker', () => {
  const d: CadDoc = { version: 1, features: [box('a'), box('b'), box('c')] }
  test('everything is built without a marker', () => expect(builtCount(d)).toBe(3))
  test('up to and including the marked feature', () => expect(builtCount({ ...d, rollbackTo: 'b' })).toBe(2))
  test('a marker that no longer exists builds everything', () => expect(builtCount({ ...d, rollbackTo: 'gone' })).toBe(3))
})

describe('threads', () => {
  test('standard coarse tap drills', () => {
    const drills: Record<string, number> = { M3: 2.5, M4: 3.3, M5: 4.2, M6: 5, M8: 6.8, M10: 8.5, M12: 10.2, M16: 14, M20: 17.5, M24: 21 }
    for (const [name, drill] of Object.entries(drills)) expect(tapDrillOf(name)).toBe(drill)
  })
  test('fine pitches are the major diameter minus the pitch', () => {
    expect(tapDrillOf('M8x1')).toBe(7)
    expect(tapDrillOf('M10x1.25')).toBe(8.8)
    expect(tapDrillOf('M12x1.5')).toBe(10.5)
  })
  test('every size has a drill smaller than its thread, and names are unique', () => {
    expect(new Set(THREADS.map(t => t.name)).size).toBe(THREADS.length)
    for (const t of THREADS) { expect(t.tapDrill).toBeLessThan(t.major); expect(t.tapDrill).toBeGreaterThan(t.major - t.pitch * 1.3 - 0.01) }
  })
  test('unknown sizes', () => {
    expect(threadOf('M7')).toBeNull()
    expect(tapDrillOf(undefined)).toBeNull()
  })
  test('a tapped hole uses the drill size; an unknown size is a problem', () => {
    const hole = (thread?: string): Feature => ({ id: 'h', type: 'HOLE', x: 0, y: 0, dia: 5, depth: null, face: 'TOP', thread })
    expect(holeDia(hole('M8') as Extract<Feature, { type: 'HOLE' }>)).toBe(6.8)
    expect(holeDia(hole() as Extract<Feature, { type: 'HOLE' }>)).toBe(5)
    expect(docProblems({ version: 1, features: [box('a'), hole('M7')] })).toEqual([{ id: 'h', message: 'Unknown thread size "M7"' }])
    expect(docProblems({ version: 1, features: [box('a'), hole('M8')] })).toEqual([])
  })
})
