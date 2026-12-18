import { describe, expect, test } from 'bun:test'
import { sameChoice } from './camAssembly'

describe('assembly choice', () => {
  test('same part and same fixtures in any order is no change', () => {
    expect(sameChoice({ occurrence: 'a', fixtures: ['b', 'c'] }, { occurrence: 'a', fixtures: ['c', 'b'] })).toBe(true)
  })
  test('another part or another fixture is a change', () => {
    expect(sameChoice({ occurrence: 'a', fixtures: [] }, { occurrence: 'b', fixtures: [] })).toBe(false)
    expect(sameChoice({ occurrence: 'a', fixtures: ['b'] }, { occurrence: 'a', fixtures: [] })).toBe(false)
  })
})
