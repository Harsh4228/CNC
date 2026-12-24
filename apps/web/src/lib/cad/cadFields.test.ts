import { test, expect } from 'bun:test'
import { FIELDS, defaultLoop, getAt, newFeature, setAt, LOOP_KINDS } from './cadFields'
import { docProblems, emptyDoc, type CadDoc, type FeatureType } from './cadDoc'

test('every feature type has fields and a valid starting value', () => {
  for (const type of Object.keys(FIELDS) as FeatureType[]) {
    const doc: CadDoc = { version: 1, features: [newFeature('BOX', emptyDoc(), 'base'), newFeature('HOLE', emptyDoc(), 'h0')] }
    const f = newFeature(type, doc, 'new')
    expect(f.type).toBe(type)
    expect(FIELDS[type].length).toBeGreaterThan(0)
    const problems = docProblems({ version: 1, features: [...doc.features, f] }).filter(p => p.id === 'new').map(p => p.message)
    // a draft works on faces clicked in the view: a new one waits for those clicks, and says so
    if (type === 'DRAFT') expect(problems).toEqual(['Click the faces to draft in the view'])
    else expect(problems).toEqual([])
  }
})

test('every loop kind has a valid starting loop', () => {
  for (const k of LOOP_KINDS) {
    const doc: CadDoc = { version: 1, features: [{ id: 'a', type: 'EXTRUDE', profile: { plane: 'XY', offset: 0, outer: defaultLoop(k.value) }, depth: 5, mode: 'ADD' }] }
    expect(docProblems(doc)).toEqual([])
  }
})

test('a pattern starts on the last shape-making feature', () => {
  const doc: CadDoc = { version: 1, features: [newFeature('BOX', emptyDoc(), 'base'), newFeature('HOLE', emptyDoc(), 'h1'), newFeature('FILLET', emptyDoc(), 'f1')] }
  const p = newFeature('PATTERN_LINEAR', doc, 'p')
  expect(p.type === 'PATTERN_LINEAR' && p.of).toBe('h1')
})

test('the first block adds, later ones cut', () => {
  expect((newFeature('BOX', emptyDoc(), 'a') as { mode: string }).mode).toBe('ADD')
  const doc: CadDoc = { version: 1, features: [newFeature('BOX', emptyDoc(), 'a')] }
  expect((newFeature('BOX', doc, 'b') as { mode: string }).mode).toBe('CUT')
})

test('getAt and setAt follow dotted paths without changing the original', () => {
  const o = { profile: { outer: { w: 5 } }, sections: [{ a: 1 }, { a: 2 }] }
  expect(getAt(o, 'profile.outer.w')).toBe(5)
  expect(getAt(o, 'sections.1.a')).toBe(2)
  expect(getAt(o, 'nope.deep')).toBeUndefined()
  const n = setAt(o, 'profile.outer.w', 9)
  expect(getAt(n, 'profile.outer.w')).toBe(9)
  expect(o.profile.outer.w).toBe(5)
  const m = setAt(o, 'sections.1.a', 7)
  expect(getAt(m, 'sections.1.a')).toBe(7)
  expect(Array.isArray((m as typeof o).sections)).toBe(true)
  expect(getAt(setAt(o, 'profile.outer.w', undefined), 'profile.outer')).toEqual({})
})

import { pathToText, pointsToText, textToPath, textToPoints } from './cadFields'

test('points and paths go to text and back', () => {
  const pts: [number, number][] = [[0, 0], [10.5, -2], [3, 4]]
  expect(textToPoints(pointsToText(pts))).toEqual(pts)
  const segs = [{ t: 'L' as const, to: [0, 30] as [number, number] }, { t: 'A' as const, via: [5, 35] as [number, number], to: [10, 30] as [number, number] }, { t: 'S' as const, through: [[15, 30], [20, 25]] as [number, number][] }]
  expect(textToPath(pathToText(segs))).toEqual(segs)
})

test('bad text says which line is wrong', () => {
  expect(textToPoints('1 2\n3')).toBe('Line 2: write two numbers, X then Y')
  expect(textToPoints('1 x')).toContain('Line 1')
  expect(textToPath('L 1 2\nQ 3 4')).toContain('Line 2')
  expect(textToPath('A 1 2 3')).toContain('Line 1')
  expect(textToPath('S 1 2 3')).toContain('Line 1')
})
