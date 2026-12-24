// Vendor bills and debit notes against them: line limits, bill totals with round off, and Tally purchase / payment
// vouchers. Real numbers from a shop's purchase of EN8 bar.
import { test, expect } from 'bun:test'
import { billLineProblem, billTotals, debitBillProblem, debitGrLineProblem } from '../src/modules/finance/vendorBillMaths'
import { balancePaise, toPaise, vendorBillStatusFor } from '../src/modules/finance/billMoney'
import { buildTallyXml, gstVoucherLines, paymentLines, DEFAULT_LEDGERS, type GstVoucher } from '../src/modules/finance/tallyXml'

const L = DEFAULT_LEDGERS
const sum = (lines: { paise: number }[]) => lines.reduce((s, l) => s + l.paise, 0)

test('a goods receipt line is billed only up to what was received', () => {
  // 250.5 kg received, 200 kg already on an earlier bill
  expect(billLineProblem(50.5, { qtyReceived: 250.5, billedQty: 200 }, 'EN8 32 dia')).toBeNull()
  expect(billLineProblem(50.6, { qtyReceived: 250.5, billedQty: 200 }, 'EN8 32 dia'))
    .toBe('EN8 32 dia: only 50.5 more can be billed (received 250.5, already on bills 200)')
  expect(billLineProblem(1, { qtyReceived: 250.5, billedQty: 250.5 }, 'EN8 32 dia')).toContain('only 0 more')
})

test('bill totals: CGST + SGST inside the state, the vendor rounds the total', () => {
  // 250.5 kg × ₹78.40 = ₹19,639.20; GST 18% = ₹3,535.06 → ₹23,174.26, vendor rounds to ₹23,174
  const t = billTotals([{ qty: 250.5, unitPrice: 78.4, taxPct: 18 }], false, -0.26)
  expect(t.subtotal).toBe(19639.2)
  expect(t.cgst + t.sgst).toBeCloseTo(3535.06, 2)
  expect(t.igst).toBe(0)
  expect(t.totalAmount).toBe(23174)
  // Across states it is IGST
  const i = billTotals([{ qty: 250.5, unitPrice: 78.4, taxPct: 18 }], true, 0)
  expect(i.igst).toBe(3535.06)
  expect(i.cgst + i.sgst).toBe(0)
})

test('debit notes on a goods receipt line: goods up to what was received, money up to its PO value', () => {
  const room = { qtyReceived: 100, poPrice: 78.4, debitedQty: 30, debitedAmount: 2352 }
  // 30 kg already returned; 70 kg more can go back
  expect(debitGrLineProblem({ qty: 70, amount: 5488 }, room, true, 'EN8')).toBeNull()
  expect(debitGrLineProblem({ qty: 71, amount: 5566.4 }, room, true, 'EN8')).toBe('EN8: only 70 more can be debited (received 100, already on debit notes 30)')
  // A rate difference is not goods: quantity is not limited, but the money is (₹7,840 − ₹2,352 = ₹5,488 left)
  expect(debitGrLineProblem({ qty: 100, amount: 400 }, room, false, 'EN8')).toBeNull()
  expect(debitGrLineProblem({ qty: 100, amount: 5500 }, room, false, 'EN8')).toContain('more than the ₹5488.00')
  // No PO price (receipt without a PO): only the quantity limit
  expect(debitGrLineProblem({ qty: 70, amount: 99999 }, { ...room, poPrice: null }, true, 'EN8')).toBeNull()
})

test('debit notes on one bill cannot add up to more than the bill', () => {
  expect(debitBillProblem(3000, { billTotal: 23174, onOtherNotes: 20174, vendorBillNo: '4471' })).toBeNull()
  expect(debitBillProblem(3000.01, { billTotal: 23174, onOtherNotes: 20174, vendorBillNo: '4471' }))
    .toBe('Debit notes on bill 4471 cannot pass its total: ₹3000.00 is left (bill ₹23174.00, other notes ₹20174.00)')
})

test('a debit note issued after the bill was paid leaves the vendor owing us', () => {
  // Bill ₹23,174 paid in full, then 20 kg rejected: debit note ₹1,850.24 (20 × 78.40 + 18%)
  const paidBill = { total: '23174.00', paid: '23174.00', notes: '0', adjusted: '0' }
  expect(vendorBillStatusFor('PAID', paidBill)).toBe('PAID')
  const afterNote = { ...paidBill, notes: '1850.24' }
  expect(balancePaise(afterNote)).toBe(-185024)
  expect(vendorBillStatusFor('PAID', afterNote)).toBe('PAID')
  // The vendor pays it back (adjusted − ₹1,850.24): the bill is square again
  expect(balancePaise({ ...afterNote, adjusted: '-1850.24' })).toBe(0)
  // A note on an open bill lowers what we still owe
  const open = { total: '23174.00', paid: '10000.00', notes: '1850.24', adjusted: '0' }
  expect(balancePaise(open)).toBe(toPaise('11323.76'))
  expect(vendorBillStatusFor('OPEN', open)).toBe('PARTIALLY_PAID')
})

test('Tally purchase voucher: purchase and input tax debited, the vendor credited, round off balances it', () => {
  const t = billTotals([{ qty: 250.5, unitPrice: 78.4, taxPct: 18 }], false, -0.26)
  const v: GstVoucher = { kind: 'PURCHASE', no: 'VB-00001', date: '2026-12-20', party: 'Shree Steel', taxable: t.subtotal, cgst: t.cgst, sgst: t.sgst, igst: 0, roundOff: t.roundOff, total: t.totalAmount }
  const lines = gstVoucherLines(v, L)
  expect(sum(lines)).toBe(0)
  expect(lines.find(l => l.ledger === 'Shree Steel')?.paise).toBe(2317400)
  expect(lines.find(l => l.ledger === L.purchase)?.paise).toBe(-1963920)
  expect(lines.find(l => l.ledger === L.roundOff)?.paise).toBe(26)
  // No round off: no round-off line
  expect(gstVoucherLines({ ...v, roundOff: 0, total: 23174.26 }, L).some(l => l.ledger === L.roundOff)).toBe(false)
})

test('Tally payment voucher: the vendor debited, the bank credited; the file carries it', () => {
  const p = { id: '6f1c2a90-1111-4c4c-9a9a-123456789abc', date: '2026-12-24', party: 'Shree Steel', amount: 23174, mode: 'NEFT' as const, reference: 'UTR123', against: 'bill 4471' }
  const lines = paymentLines(p, L)
  expect(lines).toEqual([{ ledger: 'Shree Steel', paise: -2317400 }, { ledger: 'Bank', paise: 2317400 }])
  expect(paymentLines({ ...p, mode: 'CASH' }, L)[1].ledger).toBe('Cash')
  const xml = buildTallyXml({ company: 'Test Co', ledgers: L, parties: [], gst: [], receipts: [], payments: [p] })
  expect(xml).toContain('<VOUCHERTYPENAME>Payment</VOUCHERTYPENAME>')
  expect(xml).toContain('<VOUCHERNUMBER>PMT-6F1C2A9011</VOUCHERNUMBER>')
  expect(xml).toContain('Against bill 4471 · NEFT · UTR123')
})
