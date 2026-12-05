// Run: bun test tests/einvoice.test.ts   (from apps/api) — e-invoice (NIC schema 1.1) and e-way bill JSON (no database)
import { test, expect } from 'bun:test'
import {
  buildEinvoice, buildEwayBill, einvoiceProblems, ewayBillProblems, parseIrpResponse, pricedLines, uqcOf, nicDate, type GstDoc,
} from '../src/modules/dispatch/einvoice'

const seller = { gstin: '24AAACG1234F1Z5', legalName: 'Globe Precision Pvt Ltd', address: 'Plot 12, GIDC Phase 2\nVatva', city: 'Ahmedabad', pincode: '382445', phone: '+91 98250 11111', email: 'accounts@globe.example' }
const buyerIn = { gstin: '24AABCT5678K1Z2', legalName: 'Tirth Pumps LLP', address: 'Survey 44, Kathwada Road', city: 'Ahmedabad', pincode: '382430', stateName: 'Gujarat' }
const buyerOut = { ...buyerIn, gstin: '27AAACM9999R1ZQ', city: 'Pune', pincode: '411019', stateName: 'Maharashtra' }

// 500 flanges @ ₹245.50 + 200 bushes @ ₹62.75, ₹1 000 discount, 18 % GST
const doc = (over: Partial<GstDoc> = {}): GstDoc => ({
  kind: 'INV', no: 'INV-26-00042', date: '2026-11-23', seller, buyer: buyerIn, interState: false,
  lines: [
    { description: 'FL-101 Flange 6 bolt', hsn: '84879000', qty: 500, unit: 'pcs', unitPrice: 245.5, amount: 122750, taxPct: 18 },
    { description: 'BU-22 Bush', hsn: '84849000', qty: 200, unit: 'pcs', unitPrice: 62.75, amount: 12550, taxPct: 18 },
  ],
  discount: 1000,
  // Invoice maths of the app: tax = (subtotal − discount) × 18 % = 134 300 × 0.18
  totals: { subtotal: 135300, taxAmount: 24174, cgst: 12087, sgst: 12087, igst: 0, total: 158474 },
  transport: { transporterId: null, transporterName: 'Shree Logistics', distanceKm: 18, vehicleNo: 'GJ-01-AB-1234', lrNo: 'LR4471', lrDate: '2026-11-23' },
  ...over,
})

test('discount is spread over the lines and adds up exactly', () => {
  const lines = pricedLines(doc())
  expect(lines.map(l => l.discount)).toEqual([907.24, 92.76])
  expect(lines.reduce((s, l) => s + l.assessable, 0)).toBeCloseTo(134300, 6)
})

test('intra-state e-invoice: CGST + SGST, totals match the invoice, round-off within paisa', () => {
  const j = buildEinvoice(doc())
  expect(j.Version).toBe('1.1')
  expect(j.DocDtls).toEqual({ Typ: 'INV', No: 'INV-26-00042', Dt: '23/11/2026' })
  expect(j.SellerDtls).toMatchObject({ Gstin: '24AAACG1234F1Z5', Addr1: 'Plot 12', Addr2: 'GIDC Phase 2, Vatva', Loc: 'Ahmedabad', Pin: 382445, Stcd: '24', Ph: '919825011111' })
  expect(j.BuyerDtls).toMatchObject({ Gstin: '24AABCT5678K1Z2', Pos: '24', Stcd: '24', Pin: 382430 })
  expect(j.ItemList[0]).toMatchObject({ SlNo: '1', HsnCd: '84879000', Qty: 500, Unit: 'PCS', UnitPrice: 245.5, TotAmt: 122750, AssAmt: 121842.76, GstRt: 18, IgstAmt: 0 })
  expect(j.ValDtls.AssVal).toBe(134300)
  expect(j.ValDtls.CgstVal + j.ValDtls.SgstVal).toBeCloseTo(24174, 1)
  expect(Math.abs(j.ValDtls.RndOffAmt)).toBeLessThanOrEqual(0.05)
  expect(j.ValDtls.AssVal + j.ValDtls.CgstVal + j.ValDtls.SgstVal + j.ValDtls.RndOffAmt).toBeCloseTo(158474, 2)
  expect(einvoiceProblems(doc())).toEqual([])
})

test('inter-state: all IGST, place of supply is the buyer state', () => {
  const j = buildEinvoice(doc({ buyer: buyerOut, interState: true, totals: { subtotal: 135300, taxAmount: 24174, cgst: 0, sgst: 0, igst: 24174, total: 158474 } }))
  expect(j.BuyerDtls.Pos).toBe('27')
  expect(j.ValDtls.IgstVal).toBeCloseTo(24174, 1)
  expect(j.ValDtls.CgstVal).toBe(0)
})

test('credit note: type CRN with the original invoice in RefDtls', () => {
  const j = buildEinvoice(doc({ kind: 'CRN', no: 'CN-26-00003', discount: 0, refInvoice: { no: 'INV-26-00042', date: '2026-11-23' },
    lines: [{ description: 'FL-101 Flange', hsn: '84879000', qty: 12, unit: 'pcs', unitPrice: 245.5, amount: 2946, taxPct: 18 }],
    totals: { subtotal: 2946, taxAmount: 530.28, cgst: 265.14, sgst: 265.14, igst: 0, total: 3476.28 } }))
  expect(j.DocDtls.Typ).toBe('CRN')
  expect(j.RefDtls).toEqual({ PrecDocDtls: [{ InvNo: 'INV-26-00042', InvDt: '23/11/2026' }] })
  expect(j.ValDtls.RndOffAmt).toBe(0)
})

test('missing master data is listed in plain words', () => {
  const p = einvoiceProblems(doc({ seller: { ...seller, pincode: null }, buyer: { ...buyerIn, gstin: null },
    lines: [{ description: 'FL-101', hsn: null, qty: 1, unit: 'pcs', unitPrice: 10, amount: 10, taxPct: 18 }],
    discount: 0, totals: { subtotal: 10, taxAmount: 1.8, cgst: 0.9, sgst: 0.9, igst: 0, total: 11.8 } }))
  expect(p).toContain('Your company (Admin → Settings) has no 6-digit PIN code')
  expect(p).toContain('The customer has no GSTIN')
  expect(p.some(x => x.includes('has no HSN code'))).toBe(true)
})

test('e-way bill: unregistered buyer as URP, vehicle cleaned, distance and state codes', () => {
  const urp = { ...buyerOut, gstin: null }
  const d = doc({ buyer: urp, interState: true, totals: { subtotal: 135300, taxAmount: 24174, cgst: 0, sgst: 0, igst: 24174, total: 158474 } })
  expect(ewayBillProblems(d)).toEqual([])
  const b = buildEwayBill(d).billLists[0]
  expect(b).toMatchObject({ toGstin: 'URP', toStateCode: 27, fromStateCode: 24, vehicleNo: 'GJ01AB1234', transDistance: '18', docDate: '23/11/2026', supplyType: 'O' })
  expect(b.itemList[0]).toMatchObject({ hsnCode: 84879000, qtyUnit: 'PCS', igstRate: 18, cgstRate: 0 })
  expect(ewayBillProblems(doc({ transport: { transporterId: null, transporterName: null, distanceKm: null, vehicleNo: null, lrNo: null, lrDate: null } })))
    .toContain('Enter the vehicle number or the transporter ID on the dispatch note (or the challan the goods went on)')
})

test('portal answers are read whether plain, wrapped or with the e-way bill', () => {
  const irn = 'a'.repeat(32) + 'B'.repeat(32)
  const plain = parseIrpResponse({ AckNo: 112010000000123, AckDt: '2026-11-23 10:12:00', Irn: irn, SignedQRCode: 'eyJhbGciOi', EwbNo: 141000000123, EwbDt: '2026-11-23 10:12:00', EwbValidTill: '2026-11-24 23:59:00' })
  expect(plain).toMatchObject({ irn: irn.toLowerCase(), ackNo: '112010000000123', signedQrCode: 'eyJhbGciOi', ewbNo: '141000000123' })
  expect(plain?.ackDate?.toISOString()).toBe('2026-11-23T04:42:00.000Z')
  const wrapped = parseIrpResponse(JSON.stringify({ Status: 1, Data: JSON.stringify({ Irn: irn, AckNo: 1, AckDt: '23/11/2026 03:05:00 PM' }) }))
  expect(wrapped?.ackDate?.toISOString()).toBe('2026-11-23T09:35:00.000Z')
  expect(parseIrpResponse([{ Irn: irn }])?.irn).toBe(irn.toLowerCase())
  expect(parseIrpResponse('not json')).toBeNull()
  expect(parseIrpResponse({ Irn: 'short' })).toBeNull()
})

test('units and dates', () => {
  expect(uqcOf('pcs')).toBe('PCS')
  expect(uqcOf('Kg')).toBe('KGS')
  expect(uqcOf(null)).toBe('NOS')
  expect(nicDate('2026-04-01')).toBe('01/04/2026')
})
