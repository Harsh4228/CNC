// Run (from apps/api, with the CI settings of CONSTITUTION 13.1): bun test tests/scrapInvoice.test.ts
// A scrap sale is a tax invoice: how its lines are priced, how a sale is asked for (new and old screens), the load details.
import { describe, expect, test } from 'bun:test'
import { priceScrapLines, type ScrapTypeTax } from '../src/modules/dispatch/scrapSale'
import { createScrapSaleSchema, scrapLoadSchema, createScrapTypeSchema } from '../src/modules/scrap/scrap.validation'
import { gstColumns } from '../src/modules/dispatch/gst'

const MS = '11111111-1111-4111-8111-111111111111'
const SS = '22222222-2222-4222-8222-222222222222'
const BUYER = '33333333-3333-4333-8333-333333333333'
const types = new Map<string, ScrapTypeTax>([
  [MS, { name: 'MS', hsnCode: '7204', gstRate: 18 }],
  [SS, { name: 'SS', hsnCode: null, gstRate: null }],
])

describe('scrap invoice lines', () => {
  test('the type\'s own HSN and GST rate are used; a type with none takes the company default', () => {
    const { lines, totals } = priceScrapLines(
      [{ scrapTypeId: MS, qtyKg: 100, ratePerKg: 20 }, { scrapTypeId: SS, qtyKg: 50, ratePerKg: 100 }], types, { gstRate: 5, hsn: '9999' })
    expect(lines.map(l => [l.name, l.hsnCode, l.taxPct, l.amount])).toEqual([['MS', '7204', 18, 2000], ['SS', '9999', 5, 5000]])
    // 18 % of 2000 + 5 % of 5000 = 360 + 250
    expect(totals).toEqual({ subtotal: 7000, discountAmount: 0, taxAmount: 610, totalAmount: 7610 })
  })

  test('an amount is rounded to the paisa once, on the line', () => {
    const { lines, totals } = priceScrapLines([{ scrapTypeId: MS, qtyKg: 33.333, ratePerKg: 19.99 }], types, { gstRate: 18, hsn: null })
    expect(lines[0].amount).toBe(666.33)
    expect(totals.subtotal).toBe(666.33)
    expect(totals.totalAmount).toBe(786.27)
  })

  test('a type that is not known stops the sale', () => {
    expect(() => priceScrapLines([{ scrapTypeId: BUYER, qtyKg: 1, ratePerKg: 1 }], types, { gstRate: 18, hsn: null })).toThrow('Scrap type not found')
  })

  test('the tax splits into CGST + SGST inside the seller\'s state and IGST across states, always adding up', () => {
    expect(gstColumns(610, '24ABCDE1234F1Z5', '24AAAAA0000A1Z5')).toEqual({ cgstAmount: '305.00', sgstAmount: '305.00', igstAmount: '0.00' })
    expect(gstColumns(610, '24ABCDE1234F1Z5', '27AAAAA0000A1Z5')).toEqual({ cgstAmount: '0.00', sgstAmount: '0.00', igstAmount: '610.00' })
    const odd = gstColumns(0.01, '24ABCDE1234F1Z5', '24AAAAA0000A1Z5')
    expect(Number(odd.cgstAmount) + Number(odd.sgstAmount)).toBeCloseTo(0.01, 5)
  })
})

describe('asking for a scrap sale', () => {
  const sale = { customerId: BUYER, lines: [{ scrapTypeId: MS, qtyKg: '120.5', ratePerKg: '21' }, { scrapTypeId: SS, qtyKg: 10, ratePerKg: 90 }] }

  test('several types in one sale; text numbers from a form are read', () => {
    const r = createScrapSaleSchema.parse({ ...sale, vehicleNo: 'GJ05AB1234', distanceKm: '35' }) as { lines: { qtyKg: number }[]; distanceKm?: number }
    expect(r.lines.map(l => l.qtyKg)).toEqual([120.5, 10])
    expect(r.distanceKm).toBe(35)
  })

  test('a screen opened before the update (one type, top level) is read as a sale of one line', () => {
    const r = createScrapSaleSchema.parse({ customerId: BUYER, scrapTypeId: MS, qtyKg: 5, ratePerKg: 20 }) as { lines: unknown[] }
    expect(r.lines).toEqual([{ scrapTypeId: MS, qtyKg: 5, ratePerKg: 20 }])
  })

  test('the buyer must be a customer: a name alone no longer makes a sale (it could not be invoiced)', () => {
    const r = createScrapSaleSchema.safeParse({ buyerName: 'Raju', scrapTypeId: MS, qtyKg: 5, ratePerKg: 20 })
    expect(r.success).toBe(false)
    expect(JSON.stringify(r.error?.issues)).toContain('Pick the buyer')
  })

  test('no lines, a type twice, zero or negative weight or price are refused', () => {
    expect(createScrapSaleSchema.safeParse({ customerId: BUYER, lines: [] }).success).toBe(false)
    expect(createScrapSaleSchema.safeParse({ customerId: BUYER, lines: [sale.lines[0], sale.lines[0]] }).success).toBe(false)
    expect(createScrapSaleSchema.safeParse({ customerId: BUYER, lines: [{ scrapTypeId: MS, qtyKg: 0, ratePerKg: 5 }] }).success).toBe(false)
    expect(createScrapSaleSchema.safeParse({ customerId: BUYER, lines: [{ scrapTypeId: MS, qtyKg: 5, ratePerKg: -1 }] }).success).toBe(false)
  })

  test('a price of 0 is allowed (scrap given away still leaves stock and is recorded)', () => {
    expect(createScrapSaleSchema.safeParse({ customerId: BUYER, lines: [{ scrapTypeId: MS, qtyKg: 5, ratePerKg: 0 }] }).success).toBe(true)
  })
})

describe('load details and scrap type tax', () => {
  test('blank boxes mean "no change to this" or empty, a negative distance is refused', () => {
    const r = scrapLoadSchema.parse({ vehicleNo: 'GJ05AB1234', distanceKm: '', ewayBillDate: '' })
    expect(r.vehicleNo).toBe('GJ05AB1234')
    expect(r.distanceKm).toBeNull()
    expect(r.ewayBillDate).toBeNull()
    expect(scrapLoadSchema.safeParse({ distanceKm: -5 }).success).toBe(false)
  })

  test('HSN is 4 to 8 digits and GST is 0 to 40 %; blank takes the company default', () => {
    expect(createScrapTypeSchema.parse({ name: 'MS', hsnCode: '7204', gstRate: '18' })).toMatchObject({ hsnCode: '7204', gstRate: 18 })
    expect(createScrapTypeSchema.parse({ name: 'MS', hsnCode: '', gstRate: '' })).toMatchObject({ hsnCode: null, gstRate: null })
    expect(createScrapTypeSchema.safeParse({ name: 'MS', hsnCode: '72A4' }).success).toBe(false)
    expect(createScrapTypeSchema.safeParse({ name: 'MS', gstRate: 41 }).success).toBe(false)
  })
})
