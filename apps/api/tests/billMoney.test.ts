// Run: bun test tests/billMoney.test.ts   (from apps/api) — what is owed on a bill, its status, and credit (no database)
import { test, expect } from 'bun:test'
import {
  balancePaise, creditPaise, duePaise, invoiceStatusFor, vendorBillStatusFor, paymentProblem, takeCredit, ageingBucket,
  toPaise, paiseText, isOpenInvoice, isBilledInvoice, creditNoteIssueProblem, invoiceCancelProblem,
} from '../src/modules/finance/billMoney'

test('paise maths is exact: ₹0.10 + ₹0.20 paid on a ₹0.30 bill leaves nothing', () => {
  expect(balancePaise({ total: '0.30', paid: 0.1 + 0.2, notes: 0, adjusted: 0 })).toBe(0)
  expect(paiseText(toPaise('1234.5') + toPaise(0.05))).toBe('1234.55')
})

test('invoice ₹1,18,000, paid ₹50,000, credit note ₹11,800 → ₹56,200 still owed', () => {
  const inv = { total: '118000.00', paid: '50000.00', notes: '11800.00', adjusted: '0' }
  expect(balancePaise(inv)).toBe(5_620_000)
  expect(duePaise(inv)).toBe(5_620_000)
  expect(creditPaise(inv)).toBe(0)
  expect(invoiceStatusFor('PARTIALLY_PAID', inv)).toBe('PARTIALLY_PAID')
})

test('credit note after full payment: ₹10,000 paid, ₹2,000 credited → the customer has ₹2,000 credit, invoice PAID', () => {
  const inv = { total: 10000, paid: 10000, notes: 2000, adjusted: 0 }
  expect(balancePaise(inv)).toBe(-200_000)
  expect(creditPaise(inv)).toBe(200_000)
  expect(duePaise(inv)).toBe(0)
  expect(invoiceStatusFor('PAID', inv)).toBe('PAID')
})

test('using that credit on the next invoice (₹5,900): old invoice back to 0, new one owes ₹3,900 and is part paid', () => {
  const old = { total: 10000, paid: 10000, notes: 2000, adjusted: -2000 }
  const next = { total: 5900, paid: 0, notes: 0, adjusted: 2000 }
  expect(balancePaise(old)).toBe(0)
  expect(creditPaise(old)).toBe(0)
  expect(balancePaise(next)).toBe(390_000)
  expect(invoiceStatusFor('SENT', next)).toBe('PARTIALLY_PAID')
  // undoing the move puts both back
  expect(creditPaise({ ...old, adjusted: 0 })).toBe(200_000)
  expect(invoiceStatusFor('PARTIALLY_PAID', { ...next, adjusted: 0 })).toBe('SENT')
})

test('refunding the credit closes it: adjusted −₹2,000 on the old invoice', () => {
  expect(balancePaise({ total: 10000, paid: 10000, notes: 2000, adjusted: -2000 })).toBe(0)
})

test('cancelling the credit note after its credit was used: the customer owes it again', () => {
  // credit note gone (notes 0) but the ₹2,000 already went to the next invoice
  const old = { total: 10000, paid: 10000, notes: 0, adjusted: -2000 }
  expect(balancePaise(old)).toBe(200_000)
  expect(invoiceStatusFor('PAID', old)).toBe('PARTIALLY_PAID')
})

test('status rules: drafts and cancelled ones never change; overdue stays overdue until something is received', () => {
  expect(invoiceStatusFor('DRAFT', { total: 100, paid: 100, notes: 0, adjusted: 0 })).toBe('DRAFT')
  expect(invoiceStatusFor('CANCELLED', { total: 100, paid: 0, notes: 0, adjusted: 0 })).toBe('CANCELLED')
  expect(invoiceStatusFor('OVERDUE', { total: 100, paid: 0, notes: 20, adjusted: 0 })).toBe('OVERDUE')
  expect(invoiceStatusFor('OVERDUE', { total: 100, paid: 10, notes: 0, adjusted: 0 })).toBe('PARTIALLY_PAID')
  expect(invoiceStatusFor('OVERDUE', { total: 100, paid: 0, notes: 0, adjusted: 100 })).toBe('PAID')
})

test('open and billed invoices: a draft is neither, cancelled is not billed, paid is billed but not open', () => {
  expect(isOpenInvoice('DRAFT')).toBe(false)
  expect(isBilledInvoice('DRAFT')).toBe(false)
  expect(isBilledInvoice('CANCELLED')).toBe(false)
  expect(isOpenInvoice('PAID')).toBe(false)
  expect(isBilledInvoice('PAID')).toBe(true)
  for (const s of ['SENT', 'PARTIALLY_PAID', 'OVERDUE']) expect(isOpenInvoice(s)).toBe(true)
})

test('vendor bill: ₹59,000 bill, ₹5,900 debit note, ₹53,100 paid → PAID; debit note after full payment → vendor owes us', () => {
  expect(vendorBillStatusFor('OPEN', { total: 59000, paid: 53100, notes: 5900, adjusted: 0 })).toBe('PAID')
  expect(vendorBillStatusFor('OPEN', { total: 59000, paid: 20000, notes: 0, adjusted: 0 })).toBe('PARTIALLY_PAID')
  expect(vendorBillStatusFor('PAID', { total: 59000, paid: 0, notes: 5900, adjusted: 0 })).toBe('OPEN')
  expect(creditPaise({ total: 59000, paid: 59000, notes: 5900, adjusted: 0 })).toBe(590_000)
  expect(vendorBillStatusFor('CANCELLED', { total: 59000, paid: 0, notes: 0, adjusted: 0 })).toBe('CANCELLED')
})

test('a payment can never be more than what is still owed', () => {
  const inv = { total: 11800, paid: 5000, notes: 1180, adjusted: 0 }   // ₹5,620 left
  expect(paymentProblem(562_000, inv, 'invoice')).toBeNull()
  expect(paymentProblem(562_001, inv, 'invoice')).toContain('more than the ₹5,620.00 still to be paid')
  expect(paymentProblem(0, inv, 'invoice')).toContain('more than 0')
  expect(paymentProblem(100, { total: 100, paid: 100, notes: 0, adjusted: 0 }, 'bill')).toContain('Nothing is left to pay on this bill')
  // credit with us (balance below zero): nothing to pay either
  expect(paymentProblem(100, { total: 100, paid: 100, notes: 50, adjusted: 0 }, 'invoice')).toContain('Nothing is left')
})

test('credit is taken from the oldest invoices first, and never more than there is', () => {
  const sources = [{ id: 'a', creditP: 50_000 }, { id: 'b', creditP: 120_000 }, { id: 'c', creditP: 30_000 }]
  expect(takeCredit(sources, 60_000)).toEqual([{ id: 'a', amountP: 50_000 }, { id: 'b', amountP: 10_000 }])
  expect(takeCredit(sources, 200_000)).toEqual([{ id: 'a', amountP: 50_000 }, { id: 'b', amountP: 120_000 }, { id: 'c', amountP: 30_000 }])
  expect(takeCredit(sources, 200_001)).toBeNull()
  expect(takeCredit(sources, 0)).toBeNull()
  expect(takeCredit([], 1)).toBeNull()
})

test('ageing buckets use the same edges as the receivables report', () => {
  const now = new Date('2026-12-25T12:00:00Z')
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000)
  expect(ageingBucket(null, now)).toBe('NOT_DUE')
  expect(ageingBucket(new Date('2026-12-26T00:00:00Z'), now)).toBe('NOT_DUE')
  expect(ageingBucket(daysAgo(1), now)).toBe('1_30')
  expect(ageingBucket(daysAgo(30), now)).toBe('1_30')
  expect(ageingBucket(daysAgo(30.5), now)).toBe('31_60')
  expect(ageingBucket(daysAgo(60), now)).toBe('31_60')
  expect(ageingBucket(daysAgo(61), now)).toBe('61_90')
  expect(ageingBucket(daysAgo(91), now)).toBe('90_PLUS')
})

// Bug: a draft credit note left on an invoice that was then cancelled could still be issued, and went to Tally
// against a cancelled bill. Now the invoice cannot be cancelled while a draft note points at it, and issuing a note
// on a cancelled (or draft) invoice is refused.
test('INV-00012 (₹1,18,000) cancelled → its draft credit note of ₹11,800 cannot be issued; cancelling an issued one still can', () => {
  const noteP = toPaise('11800.00')
  expect(creditNoteIssueProblem('CANCELLED', noteP)).toContain('cancelled')
  expect(creditNoteIssueProblem('DRAFT', noteP)).toContain('draft')
  for (const s of ['SENT', 'PARTIALLY_PAID', 'PAID', 'OVERDUE']) expect(creditNoteIssueProblem(s, noteP)).toBeNull()
  // Taking an issued note back off is always allowed, so a mistake can be undone
  expect(creditNoteIssueProblem('CANCELLED', -noteP)).toBeNull()
})

test('INV-00012 cannot be cancelled while draft credit note CN-00004 is made against it', () => {
  const clean = { status: 'SENT', paidP: 0, issuedNotes: 0, draftNoteNos: [] as string[], creditMoves: 0, irnOpen: false }
  expect(invoiceCancelProblem(clean)).toBeNull()
  expect(invoiceCancelProblem({ ...clean, draftNoteNos: ['CN-00004'] })).toBe(
    'Draft credit note CN-00004 is made against this invoice: cancel it first (Dispatch → Credit notes)')
  expect(invoiceCancelProblem({ ...clean, draftNoteNos: ['CN-00004', 'CN-00007'] })).toBe(
    'Draft credit notes CN-00004, CN-00007 are made against this invoice: cancel them first (Dispatch → Credit notes)')
  // The other blockers keep working, in this order
  expect(invoiceCancelProblem({ ...clean, status: 'CANCELLED' })).toBe('Invoice is already cancelled')
  expect(invoiceCancelProblem({ ...clean, paidP: toPaise('50000.00') })).toBe('Cannot cancel an invoice with recorded payments')
  expect(invoiceCancelProblem({ ...clean, issuedNotes: 1 })).toContain('issued credit notes')
  expect(invoiceCancelProblem({ ...clean, creditMoves: 1 })).toContain('Customer credit')
  expect(invoiceCancelProblem({ ...clean, irnOpen: true })).toContain('IRN')
  // A draft invoice with nothing on it can still be cancelled
  expect(invoiceCancelProblem({ ...clean, status: 'DRAFT' })).toBeNull()
})
