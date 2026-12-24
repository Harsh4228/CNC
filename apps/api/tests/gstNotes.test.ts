// Run: bun test tests/gstNotes.test.ts   (from apps/api) — credit / debit note money and limits (no database)
import { test, expect } from 'bun:test'
import { noteTotals, creditLineProblem, isGoodsReason } from '../src/modules/dispatch/gstNoteMaths'
import { invoiceStatusFor } from '../src/modules/finance/billMoney'

test('12 pcs back at ₹245.50, 18 % GST inside the state: CGST 265.14 + SGST 265.14', () => {
  const t = noteTotals([{ qty: 12, unitPrice: 245.5, taxPct: 18 }], false)
  expect(t).toEqual({ subtotal: 2946, taxAmount: 530.28, cgst: 265.14, sgst: 265.14, igst: 0, totalAmount: 3476.28 })
})

test('across states the whole tax is IGST; odd paisa goes to SGST inside the state', () => {
  expect(noteTotals([{ qty: 1, unitPrice: 100, taxPct: 18 }], true)).toMatchObject({ igst: 18, cgst: 0, sgst: 0, totalAmount: 118 })
  const odd = noteTotals([{ qty: 1, unitPrice: 0.05, taxPct: 18 }, { qty: 1, unitPrice: 0.12, taxPct: 12 }], false)
  expect(odd.cgst + odd.sgst).toBeCloseTo(odd.taxAmount, 10)
})

test('mixed rates: each line keeps its own rate', () => {
  const t = noteTotals([{ qty: 10, unitPrice: 50, taxPct: 18 }, { qty: 4, unitPrice: 25, taxPct: 12 }], true)
  expect(t.subtotal).toBe(600)
  expect(t.igst).toBe(102) // 90 + 12
})

const room = { qty: 100, amount: 24550, creditedQty: 30, creditedAmount: 7365 }

test('goods back: no more than invoiced minus already credited', () => {
  expect(creditLineProblem({ qty: 70, unitPrice: 245.5, taxPct: 18 }, room, true, 'Flange')).toBeNull()
  expect(creditLineProblem({ qty: 71, unitPrice: 245.5, taxPct: 18 }, room, true, 'Flange')).toContain('only 70 more')
})

test('rate difference: quantity may repeat, but the money cannot pass the line amount', () => {
  // ₹5 less on all 100 pcs = ₹500, well within the ₹17 185 still open
  expect(creditLineProblem({ qty: 100, unitPrice: 5, taxPct: 18 }, room, false, 'Flange')).toBeNull()
  expect(creditLineProblem({ qty: 100, unitPrice: 200, taxPct: 18 }, room, false, 'Flange')).toContain('still open')
})

test('zero quantity or rate is refused', () => {
  expect(creditLineProblem({ qty: 0, unitPrice: 5, taxPct: 18 }, room, false, 'X')).toContain('quantity')
  expect(creditLineProblem({ qty: 1, unitPrice: 0, taxPct: 18 }, room, false, 'X')).toContain('credit per piece')
})

test('invoice status after credit: covered → PAID, part paid → PARTIALLY_PAID, credit removed → SENT again', () => {
  expect(invoiceStatusFor('PARTIALLY_PAID', { total: 1000, paid: 600, notes: 400, adjusted: 0 })).toBe('PAID')
  expect(invoiceStatusFor('PARTIALLY_PAID', { total: 1000, paid: 600, notes: 100, adjusted: 0 })).toBe('PARTIALLY_PAID')
  expect(invoiceStatusFor('PAID', { total: 1000, paid: 0, notes: 0, adjusted: 0 })).toBe('SENT')
  expect(invoiceStatusFor('OVERDUE', { total: 1000, paid: 0, notes: 200, adjusted: 0 })).toBe('OVERDUE')
  expect(invoiceStatusFor('CANCELLED', { total: 1000, paid: 0, notes: 1000, adjusted: 0 })).toBe('CANCELLED')
})

test('goods reasons', () => {
  expect(isGoodsReason('GOODS_RETURNED')).toBe(true)
  expect(isGoodsReason('RATE_DIFFERENCE')).toBe(false)
})
