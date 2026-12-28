// Run (from apps/api, with the CI settings of CONSTITUTION 13.1): bun test tests/stockCount.test.ts
// Physical stock count, reorder levels and the validation of their requests (no database).
import { describe, expect, test } from 'bun:test'
import { varianceOf, countedProblem, postingSummary } from '../src/modules/stores/stockCount'
import { belowReorder, reorderSuggestion } from '../src/modules/stores/stockOverview'
import { createCountBody, saveCountBody, reorderBody } from '../src/modules/stores/stockCount.validation'

const ID = '33333333-3333-4333-8333-333333333333'

describe('count differences', () => {
  test('counted minus what the sheet said; not counted = no difference yet', () => {
    expect(varianceOf(100, 96.5)).toBe(-3.5)
    expect(varianceOf(100, 100)).toBe(0)
    expect(varianceOf(12, 14)).toBe(2)
    expect(varianceOf(100, null)).toBeNull()
    // thousandths do not drift
    expect(varianceOf(0.3, 0.1)).toBe(-0.2)
  })

  test('a count is never negative, and whole for pieces', () => {
    expect(countedProblem('kg', 12.345)).toBeNull()
    expect(countedProblem('pcs', 12)).toBeNull()
    expect(countedProblem('NOS', 12.5)).toContain('whole')
    expect(countedProblem('kg', -1)).toContain('negative')
    expect(countedProblem('kg', Number.NaN)).toContain('negative')
  })

  test('what posting would do, from the sheet alone', () => {
    const s = postingSummary([
      { systemQty: 10, countedQty: 10 },
      { systemQty: 10, countedQty: 8 },
      { systemQty: 10, countedQty: 12 },
      { systemQty: 10, countedQty: null },
    ])
    expect(s).toEqual({ lines: 4, counted: 3, notCounted: 1, adjusted: 2, over: 1, under: 1 })
  })
})

describe('reorder levels', () => {
  test('below the level only when one is set and stock is under it', () => {
    expect(belowReorder(5, 10)).toBe(true)
    expect(belowReorder(10, 10)).toBe(false) // at the level is not below
    expect(belowReorder(50, 10)).toBe(false)
    expect(belowReorder(0, null)).toBe(false) // no level set
    expect(belowReorder(0, 0)).toBe(false) // level 0 means "do not track"
  })

  test('how much to order: the set quantity, else what brings stock up to the level', () => {
    expect(reorderSuggestion(4, 10, 25)).toBe(25)
    expect(reorderSuggestion(4, 10, null)).toBe(6)
    expect(reorderSuggestion(4, 10, 0)).toBe(6)
    expect(reorderSuggestion(12, 10, 25)).toBe(0) // not below: nothing to order
  })
})

describe('requests', () => {
  test('a sheet: a scope, optional notes', () => {
    expect(createCountBody.safeParse({ scope: 'ALL' }).success).toBe(true)
    expect(createCountBody.safeParse({ scope: 'SCRAP', notes: 'month end' }).success).toBe(true)
    expect(createCountBody.safeParse({ scope: 'EVERYTHING' }).success).toBe(false)
  })

  test('counted quantities: blank = not counted, 0 is a real count, negative is refused', () => {
    const r = saveCountBody.parse({ lines: [{ id: ID, countedQty: '' }, { id: ID, countedQty: '0' }, { id: ID, countedQty: '12.5' }] })
    expect(r.lines.map((l) => l.countedQty)).toEqual([null, 0, 12.5])
    expect(saveCountBody.safeParse({ lines: [{ id: ID, countedQty: -1 }] }).success).toBe(false)
    expect(saveCountBody.safeParse({ lines: [] }).success).toBe(false)
  })

  test('reorder level and quantity may be cleared', () => {
    expect(reorderBody.parse({ kind: 'ITEM', id: ID, reorderLevel: '20', reorderQty: '' })).toMatchObject({ reorderLevel: 20, reorderQty: null })
    expect(reorderBody.safeParse({ kind: 'TOOL', id: ID }).success).toBe(false)
  })
})
