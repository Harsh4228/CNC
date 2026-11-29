// Run: bun test tests/toolingReject.test.ts   (from apps/api)
// Tools / inserts rejected on the job screen: one movement per tool, ledger reason names the lot and step.
import { test, expect, describe } from 'bun:test'
import { mergeLines, rejectReasonText } from '../src/modules/shopfloor/toolingReject'
import { nextBalance } from '../src/modules/toolroom/toolingStock'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'

describe('tooling reject', () => {
  test('the same insert twice is one line with the total', () => {
    const lines = mergeLines([{ kind: 'insert', id: B, qty: 2 }, { kind: 'tool', id: A, qty: 1 }, { kind: 'insert', id: B, qty: 3 }])
    expect(lines).toEqual([{ kind: 'insert', id: B, qty: 5 }, { kind: 'tool', id: A, qty: 1 }])
  })
  test('a tool and an insert with the same id stay apart', () => {
    expect(mergeLines([{ kind: 'tool', id: A, qty: 1 }, { kind: 'insert', id: A, qty: 1 }])).toHaveLength(2)
  })
  test('reason names the lot, the step and why', () => {
    const ctx = { lotNo: 'L-0012', sequence: 20, operationName: 'Turning' }
    expect(rejectReasonText(ctx, 'Broken')).toBe('Rejected on Lot L-0012 · Op 20 Turning · Broken')
    expect(rejectReasonText(ctx, 'Other', '  hit the chuck ')).toBe('Rejected on Lot L-0012 · Op 20 Turning · Other · hit the chuck')
  })
  test('cannot reject more than is in stock', () => {
    expect(nextBalance(5, -3, 'CNMG')).toBe(2)
    expect(() => nextBalance(2, -3, 'CNMG')).toThrow('Only 2 of CNMG in stock')
  })
})
