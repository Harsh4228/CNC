// Run: bun test tests/chatQuotesBilling.test.ts — chat quotations step 7 (docs/chat-quotes.md): a quote's bill
// (its AI + the quotation fee), the fee setting, the month, and the super admin's total without double counting.
import { describe, test, expect } from 'bun:test'
import {
  DEFAULT_QUOTE_FEE_INR, MAX_QUOTE_FEE_INR, companyMonthBill, feeIsDue, monthSummary, parseQuoteFee, pendingFee, quoteBill, quoteRef, roundInr,
} from '../src/modules/chatQuotes/billing'

describe('rounding to paise', () => {
  test('half up, without the float error of ×100', () => {
    expect(roundInr(1.005)).toBe(1.01)
    expect(roundInr(110.404)).toBe(110.4)
    expect(roundInr(110.405)).toBe(110.41)
    expect(roundInr(0.1 + 0.2)).toBe(0.3)
  })
  test('not a number is ₹0', () => {
    expect(roundInr(Number.NaN)).toBe(0)
    expect(roundInr(Number.POSITIVE_INFINITY)).toBe(0)
  })
})

describe("a quote's bill", () => {
  test('AI ₹110.40 + fee ₹99 = ₹209.40', () => {
    const b = quoteBill([
      { task: 'drawing extraction', kind: 'chat-quote-read', calls: 2, inr: '80.1234' },
      { task: 'routing', kind: 'chat-quote-plan', calls: 1, inr: '30.2766' },
    ], '99.00')
    expect(b.aiCalls).toBe(3)
    expect(b.aiInr).toBe(110.4)
    expect(b.feeInr).toBe(99)
    expect(b.totalInr).toBe(209.4)
  })
  test('lines are by task, rounded, biggest first', () => {
    const b = quoteBill([
      { task: 'routing', calls: 1, inr: 30.2766 },
      { task: 'drawing extraction', calls: 2, inr: 80.1234 },
    ], 0)
    expect(b.lines).toEqual([
      { task: 'drawing extraction', kind: null, calls: 2, inr: 80.12 },
      { task: 'routing', kind: null, calls: 1, inr: 30.28 },
    ])
  })
  test('the AI is summed at 4 decimals first, then rounded once (no paise lost line by line)', () => {
    // three calls of ₹0.0049 = ₹0.0147 → ₹0.01 (rounding each would give ₹0.00)
    const b = quoteBill([{ task: 'verification', calls: 3, inr: 0.0147 }], 0)
    expect(b.aiInr).toBe(0.01)
    const many = quoteBill([{ task: 'a', calls: 1, inr: 0.004 }, { task: 'b', calls: 1, inr: 0.004 }], 0)
    expect(many.aiInr).toBe(0.01)
  })
  test('the parts always add up to the total', () => {
    const b = quoteBill([{ task: 'x', calls: 1, inr: 12.345 }], 149.5)
    expect(b.aiInr).toBe(12.35)
    expect(roundInr(b.aiInr + b.feeInr)).toBe(b.totalInr)
    expect(b.totalInr).toBe(161.85)
  })
  test('no AI and no fee: ₹0', () => {
    expect(quoteBill([], null)).toEqual({ aiCalls: 0, aiInr: 0, feeInr: 0, totalInr: 0, lines: [] })
  })
  test('the ref the AI calls of a quote carry', () => {
    expect(quoteRef('7d3c9c4e-0b7a-4c55-9e43-2a1d9f0e0c11')).toBe('chat_quote:7d3c9c4e-0b7a-4c55-9e43-2a1d9f0e0c11')
    expect(quoteRef('7d3c9c4e-0b7a-4c55-9e43-2a1d9f0e0c11').length).toBeLessThanOrEqual(80)   // ai_usage.ref is varchar(80)
  })
})

describe('the fee setting', () => {
  test('nothing stored: the default ₹99', () => {
    expect(DEFAULT_QUOTE_FEE_INR).toBe(99)
    expect(parseQuoteFee(undefined)).toBe(99)
    expect(parseQuoteFee(null)).toBe(99)
    expect(parseQuoteFee({})).toBe(99)
  })
  test('what the super admin saved ({ inr }), or a bare number', () => {
    expect(parseQuoteFee({ inr: 149 })).toBe(149)
    expect(parseQuoteFee({ inr: '199.50' })).toBe(199.5)
    expect(parseQuoteFee(250)).toBe(250)
    expect(parseQuoteFee({ inr: 99.999 })).toBe(100)
  })
  test('0 is a real setting (quotations free), not "missing"', () => {
    expect(parseQuoteFee({ inr: 0 })).toBe(0)
  })
  test('nonsense falls back to the default', () => {
    expect(parseQuoteFee({ inr: -5 })).toBe(99)
    expect(parseQuoteFee({ inr: MAX_QUOTE_FEE_INR + 1 })).toBe(99)
    expect(parseQuoteFee({ inr: 'abc' })).toBe(99)
    expect(parseQuoteFee({ inr: '' })).toBe(99)
    expect(parseQuoteFee({ rate: 149 })).toBe(99)
    expect(parseQuoteFee('free')).toBe(99)
  })
  test('only the first quotation (Rev 0) is charged, and only a fee above 0', () => {
    expect(feeIsDue(0, 99)).toBe(true)
    expect(feeIsDue(1, 99)).toBe(false)
    expect(feeIsDue(5, 99)).toBe(false)
    expect(feeIsDue(0, 0)).toBe(false)
  })
  test('still to be charged: only while open and nothing was sent or charged', () => {
    expect(pendingFee({ charged: false, quoteRevision: -1, status: 'RECEIVED' }, 99)).toBe(99)
    expect(pendingFee({ charged: false, quoteRevision: -1, status: 'NEED_INFO' }, 149.5)).toBe(149.5)
    expect(pendingFee({ charged: true, quoteRevision: 0, status: 'QUOTED' }, 99)).toBe(0)
    // sent before billing existed (or while free): revisions stay free
    expect(pendingFee({ charged: false, quoteRevision: 0, status: 'QUOTED' }, 99)).toBe(0)
    expect(pendingFee({ charged: false, quoteRevision: -1, status: 'CANCELLED' }, 99)).toBe(0)
    expect(pendingFee({ charged: false, quoteRevision: -1, status: 'RECEIVED' }, 0)).toBe(0)
  })
})

describe('the month', () => {
  test("the company's month: counts, fees, chat-quote AI, total = fees + AI", () => {
    const m = monthSummary({ requests: '14', quotationsSent: 15, quotesCharged: 12, feesInr: '1188.00', aiCalls: 40, aiInr: '1324.8012' })
    expect(m).toEqual({ requests: 14, quotationsSent: 15, quotesCharged: 12, feesInr: 1188, aiCalls: 40, aiInr: 1324.8, totalInr: 2512.8 })
  })
  test('a fee changed mid-month: each charge keeps its own amount', () => {
    // 3 × ₹99 before the change + 2 × ₹149 after = ₹595
    const m = monthSummary({ requests: 5, quotationsSent: 5, quotesCharged: 5, feesInr: 3 * 99 + 2 * 149, aiCalls: 0, aiInr: 0 })
    expect(m.feesInr).toBe(595)
    expect(m.totalInr).toBe(595)
  })
  test('an empty month is all zeros', () => {
    expect(monthSummary({ requests: 0, quotationsSent: 0, quotesCharged: 0, feesInr: 0, aiCalls: 0, aiInr: 0 }).totalInr).toBe(0)
  })
})

describe("the super admin's total to bill", () => {
  test('chat-quote AI is inside the AI billed: never added twice', () => {
    // AI billed ₹1,500.25 of which ₹110.40 on chat quotes; fees ₹99 → bill ₹1,599.25 (not ₹1,709.65)
    const b = companyMonthBill({ aiBilledInr: '1500.2500', chatAiInr: 110.4, feesInr: '99.00' })
    expect(b.totalToBillInr).toBe(1599.25)
    expect(b.otherAiInr).toBe(1389.85)
    expect(roundInr(b.chatAiInr + b.otherAiInr)).toBe(b.aiBilledInr)
  })
  test('a company without chat quotations: total = its AI', () => {
    expect(companyMonthBill({ aiBilledInr: 820.456 }).totalToBillInr).toBe(820.46)
  })
  test('only fees (no AI used): total = the fees', () => {
    expect(companyMonthBill({ aiBilledInr: 0, chatAiInr: 0, feesInr: 198 }).totalToBillInr).toBe(198)
  })
})
