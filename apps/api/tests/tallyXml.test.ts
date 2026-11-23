// Run: bun test tests/tallyXml.test.ts   (from apps/api) — Tally import file (no database)
import { test, expect } from 'bun:test'
import { buildTallyXml, gstVoucherLines, receiptLines, DEFAULT_LEDGERS, xmlEscape, type GstVoucher } from '../src/modules/finance/tallyXml'

const L = DEFAULT_LEDGERS
const sum = (lines: { paise: number }[]) => lines.reduce((s, l) => s + l.paise, 0)

const sale: GstVoucher = { kind: 'SALES', no: 'INV-26-00042', date: '2026-11-23', party: 'Tirth Pumps LLP', taxable: 134300, cgst: 12087, sgst: 12087, igst: 0, total: 158474 }

test('sales: customer debited the total, sales and output GST credited; balances to zero', () => {
  const lines = gstVoucherLines(sale, L)
  expect(lines).toEqual([
    { ledger: 'Tirth Pumps LLP', paise: -15847400 },
    { ledger: 'Sales', paise: 13430000 },
    { ledger: 'Output CGST', paise: 1208700 },
    { ledger: 'Output SGST', paise: 1208700 },
  ])
  expect(sum(lines)).toBe(0)
})

test('credit note reverses a sale; inter-state uses IGST only', () => {
  const cn = gstVoucherLines({ ...sale, kind: 'CREDIT_NOTE', no: 'CN-26-00003', taxable: 2946, cgst: 0, sgst: 0, igst: 530.28, total: 3476.28 }, L)
  expect(cn).toEqual([
    { ledger: 'Sales', paise: -294600 },
    { ledger: 'Output IGST', paise: -53028 },
    { ledger: 'Tirth Pumps LLP', paise: 347628 },
  ])
  expect(sum(cn)).toBe(0)
})

test('debit note to a vendor: vendor debited, purchase and input GST credited', () => {
  const dn = gstVoucherLines({ kind: 'DEBIT_NOTE', no: 'DBN-26-00001', date: '2026-11-20', party: 'Shree Castings', taxable: 5000, cgst: 450, sgst: 450, igst: 0, total: 5900 }, L)
  expect(dn[0]).toEqual({ ledger: 'Shree Castings', paise: -590000 })
  expect(dn.map(l => l.ledger)).toEqual(['Shree Castings', 'Purchase', 'Input CGST', 'Input SGST'])
  expect(sum(dn)).toBe(0)
})

test('odd paisa between stored taxable and total never unbalances the voucher', () => {
  const lines = gstVoucherLines({ ...sale, taxable: 100.004, cgst: 9, sgst: 9, total: 118.01 }, L)
  expect(sum(lines)).toBe(0)
})

test('receipts go to Bank, or Cash when paid in cash', () => {
  const base = { id: 'p1', date: '2026-11-25', party: 'Tirth Pumps LLP', amount: 50000, reference: 'UTR123', invoiceNo: 'INV-26-00042' }
  expect(receiptLines({ ...base, mode: 'NEFT' }, L)[0]).toEqual({ ledger: 'Bank', paise: -5000000 })
  expect(receiptLines({ ...base, mode: 'CASH' }, L)[0].ledger).toBe('Cash')
})

test('file: escaped names, debit marked deemed positive, party ledger and dates', () => {
  const xml = buildTallyXml({
    company: 'Globe & Sons', ledgers: { ...L, sales: 'Sales @ 18%' },
    parties: [{ name: 'Tirth Pumps LLP', group: 'Sundry Debtors', gstin: '24AABCT5678K1Z2', state: 'Gujarat', address: 'Survey 44\nKathwada' }],
    gst: [{ ...sale, party: 'Tirth Pumps LLP' }],
    receipts: [{ id: '3f6c1a2b-0000-4000-8000-000000000001', date: '2026-11-25', party: 'Tirth Pumps LLP', amount: 1000, mode: 'UPI', reference: null, invoiceNo: 'INV-26-00042' }],
  })
  expect(xml).toContain('<SVCURRENTCOMPANY>Globe &amp; Sons</SVCURRENTCOMPANY>')
  expect(xml).toContain('<LEDGERNAME>Sales @ 18%</LEDGERNAME>')
  expect(xml).toContain('<PARTYGSTIN>24AABCT5678K1Z2</PARTYGSTIN>')
  expect(xml).toContain('<DATE>20261123</DATE>')
  expect(xml).toMatch(/<LEDGERNAME>Tirth Pumps LLP<\/LEDGERNAME>\s*<ISDEEMEDPOSITIVE>Yes<\/ISDEEMEDPOSITIVE>\s*<ISPARTYLEDGER>Yes<\/ISPARTYLEDGER>\s*<AMOUNT>-158474.00<\/AMOUNT>/)
  expect(xml).toContain('<VOUCHERNUMBER>RCPT-3F6C1A2B00</VOUCHERNUMBER>')
  expect(xmlEscape(`<"'>`)).toBe('&lt;&quot;&apos;&gt;')
})
