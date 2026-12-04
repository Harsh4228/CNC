// Run: bun test tests/toolingAndGst.test.ts   (from apps/api)
// Tool crib stock never goes below zero and says when to reorder; an invoice's tax splits by state.
import { test, expect, describe } from 'bun:test'
import { isLow, nextBalance, reorderQty } from '../src/modules/toolroom/toolingStock'
import { gstStateCode, splitGst } from '../src/modules/dispatch/gst'
import { conditionOfReturn } from '../src/modules/toolroom/toolIssue'
import { issueToolingBody, receiveToolingBody, countToolingBody, toolingSettingsBody } from '../src/modules/toolroom/toolroom.validation'

const UUID = '11111111-1111-4111-8111-111111111111'

describe('tooling balance', () => {
  test('adds and takes', () => {
    expect(nextBalance(10, 5, 'T1')).toBe(15)
    expect(nextBalance(10, -10, 'T1')).toBe(0)
  })
  test('never below zero, and it says how many there are', () => {
    expect(() => nextBalance(3, -4, 'T1')).toThrow('Only 3 of T1 in stock')
    // Below 0 (used before stock was entered): history lines and receipts still go through, taking more out does not
    expect(nextBalance(-2, 0, 'T1')).toBe(-2)
    expect(nextBalance(-5, 2, 'T1')).toBe(-3)
    expect(() => nextBalance(-2, -1, 'T1')).toThrow('Only 0 of T1 in stock')
    expect(nextBalance(-2, -1, 'T1', true)).toBe(-3)
  })
})

describe('reorder', () => {
  test('low at or below the minimum', () => {
    expect(isLow(5, 5)).toBe(true)
    expect(isLow(6, 5)).toBe(false)
  })
  test('a minimum of 0 never warns', () => expect(isLow(0, 0)).toBe(false))
  test('suggests up to the maximum', () => {
    expect(reorderQty(4, 5, 20)).toBe(16)
    expect(reorderQty(6, 5, 20)).toBeNull()
    expect(reorderQty(4, 5, null)).toBeNull()
  })
  test('used before stock was entered: the shelf counts as empty, order the full maximum', () => {
    expect(reorderQty(-3, 5, 20)).toBe(20)
    expect(isLow(-3, 0)).toBe(false)
  })
})

describe('returning a reusable tool', () => {
  test('only a good tool goes back on the shelf', () => {
    expect(conditionOfReturn(undefined)).toEqual({ condition: 'GOOD', backInStock: true })
    expect(conditionOfReturn('GOOD')).toEqual({ condition: 'GOOD', backInStock: true })
    expect(conditionOfReturn('WORN').backInStock).toBe(false)
    expect(conditionOfReturn('BROKEN').backInStock).toBe(false)
    expect(conditionOfReturn('good ').condition).toBe('GOOD')
  })
})

describe('input', () => {
  test('receive needs a quantity of at least 1', () => {
    expect(receiveToolingBody.safeParse({ qty: 0 }).success).toBe(false)
    expect(receiveToolingBody.safeParse({ qty: 5, unitPrice: '12.5' }).success).toBe(true)
  })
  test('an issue names the operator', () => {
    expect(issueToolingBody.safeParse({ qty: 1 }).success).toBe(false)
    expect(issueToolingBody.safeParse({ qty: 1, issuedTo: UUID }).success).toBe(true)
  })
  test('a count needs a reason, and may be zero', () => {
    expect(countToolingBody.safeParse({ countedQty: 0, reason: 'Counted' }).success).toBe(true)
    expect(countToolingBody.safeParse({ countedQty: 3 }).success).toBe(false)
  })
  test('the maximum cannot be below the minimum', () => {
    expect(toolingSettingsBody.safeParse({ minQty: 10, maxQty: 5 }).success).toBe(false)
    expect(toolingSettingsBody.safeParse({ minQty: 5, maxQty: 10, location: 'A-12' }).success).toBe(true)
    expect(toolingSettingsBody.safeParse({ minQty: 5, maxQty: '' }).success).toBe(true)
  })
})

describe('GST split', () => {
  test('same state: half and half', () => {
    expect(splitGst(360, '24AAAAA0000A1Z5', '24BBBBB0000B1Z5')).toEqual({ cgst: 180, sgst: 180, igst: 0 })
  })
  test('another state: IGST', () => {
    expect(splitGst(360, '24AAAAA0000A1Z5', '27BBBBB0000B1Z5')).toEqual({ cgst: 0, sgst: 0, igst: 360 })
  })
  test('the parts always add up, odd paisa included', () => {
    const s = splitGst(100.01, '24AAAAA', '24BBBBB')
    expect(Math.round((s.cgst + s.sgst) * 100) / 100).toBe(100.01)
  })
  test('a buyer without a GSTIN, or a placeholder, stays inside the state', () => {
    expect(splitGst(100, '24AAAAA', null).igst).toBe(0)
    expect(splitGst(100, 'YOUR_GST_NUMBER', '27BBB').igst).toBe(0)
  })
  test('state code', () => {
    expect(gstStateCode('24AAAAA')).toBe('24')
    expect(gstStateCode('YOUR')).toBeNull()
    expect(gstStateCode(null)).toBeNull()
  })
})
