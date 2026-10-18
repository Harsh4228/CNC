// Run: bun test   (from apps/api) — scrap maths and the sale rules (no database)
import { test, expect } from 'bun:test'
import {
  scrapPerPiece, scrapForWorkOrder, expectedForLine, soScrapStatus, remainingKg, saleAmount, scrapValue,
} from '../src/modules/scrap/scrap.rules'
import { createScrapSaleSchema, createScrapTypeSchema, adjustScrapSchema, scrapOrdersQuery } from '../src/modules/scrap/scrap.validation'

const TYPE = '3f1c2a64-6e4b-4c0e-9d52-1a7f2b3c4d5e'

test('scrap per piece is input minus finish; a rejected piece is lost whole', () => {
  expect(scrapPerPiece(14, 10)).toEqual({ machiningKg: 4, rejectionKg: 14 })
  expect(scrapPerPiece(0.62, 0.46)).toEqual({ machiningKg: 0.16, rejectionKg: 0.62 })
})

test('no scrap can be worked out without both weights, or when the part weighs more than its input', () => {
  expect(scrapPerPiece(null, 10)).toBeNull()
  expect(scrapPerPiece(14, null)).toBeNull()
  expect(scrapPerPiece(0, 0)).toBeNull()
  expect(scrapPerPiece(5, 8)).toBeNull()
  // equal weights: nothing machined away, but a rejected piece is still lost
  expect(scrapPerPiece(5, 5)).toEqual({ machiningKg: 0, rejectionKg: 5 })
})

test('a finished work order gives machining scrap for good pieces and the full input for rejected ones', () => {
  const per = scrapPerPiece(14, 10)!
  expect(scrapForWorkOrder(per, 96, 4)).toEqual({ machiningKg: 384, rejectionKg: 56 })
  expect(scrapForWorkOrder(per, 0, 0)).toEqual({ machiningKg: 0, rejectionKg: 0 })
  // never negative, whatever the counts say
  expect(scrapForWorkOrder(per, -3, -1)).toEqual({ machiningKg: 0, rejectionKg: 0 })
})

test('expected scrap of an order line is quantity times scrap per piece, or unknown', () => {
  expect(expectedForLine(100, scrapPerPiece(14, 10))).toBe(400)
  expect(expectedForLine(100, null)).toBeNull()
  expect(expectedForLine(-5, scrapPerPiece(14, 10))).toBe(0)
})

test('order status: not started, in progress, complete, or more than planned', () => {
  expect(soScrapStatus(400, 0)).toBe('NOT_STARTED')
  expect(soScrapStatus(400, 150)).toBe('PARTIAL')
  expect(soScrapStatus(400, 400)).toBe('COMPLETE')
  expect(soScrapStatus(400, 456)).toBe('OVER')
  expect(soScrapStatus(0, 12)).toBe('OVER')
  expect(remainingKg(400, 150)).toBe(250)
  expect(remainingKg(400, 456)).toBe(0)
})

test('a sale is priced to the paisa and the stock value needs a price', () => {
  expect(saleAmount(123.456, 30.5)).toBe(3765.41)
  expect(scrapValue(10, 30)).toBe(300)
  expect(scrapValue(10, null)).toBeNull()
  expect(scrapValue(10, undefined)).toBeNull()
})

test('a sale needs a customer or a buyer name, a positive weight and a price', () => {
  const ok = { scrapTypeId: TYPE, qtyKg: 50, ratePerKg: 30, buyerName: 'Raju Scrap Traders' }
  expect(createScrapSaleSchema.safeParse(ok).success).toBe(true)
  // a customer alone is enough
  expect(createScrapSaleSchema.safeParse({ scrapTypeId: TYPE, qtyKg: 50, ratePerKg: 30, customerId: TYPE }).success).toBe(true)
  // nobody named
  expect(createScrapSaleSchema.safeParse({ ...ok, buyerName: '  ' }).success).toBe(false)
  expect(createScrapSaleSchema.safeParse({ scrapTypeId: TYPE, qtyKg: 50, ratePerKg: 30 }).success).toBe(false)
  expect(createScrapSaleSchema.safeParse({ ...ok, qtyKg: 0 }).success).toBe(false)
  expect(createScrapSaleSchema.safeParse({ ...ok, qtyKg: -2 }).success).toBe(false)
  expect(createScrapSaleSchema.safeParse({ ...ok, ratePerKg: -1 }).success).toBe(false)
  // price 0 is allowed (given away)
  expect(createScrapSaleSchema.safeParse({ ...ok, ratePerKg: 0 }).success).toBe(true)
})

test('a scrap type needs a name; the code is never sent', () => {
  expect(createScrapTypeSchema.safeParse({ name: 'MS scrap', ratePerKg: 28 }).success).toBe(true)
  expect(createScrapTypeSchema.safeParse({ name: '   ' }).success).toBe(false)
  const parsed = createScrapTypeSchema.parse({ name: 'SS scrap', code: 'HACK' }) as Record<string, unknown>
  expect(parsed.code).toBeUndefined()
})

test('an adjustment needs a reason and cannot be zero', () => {
  expect(adjustScrapSchema.safeParse({ scrapTypeId: TYPE, qtyKg: -4, notes: 'heap weighed' }).success).toBe(true)
  expect(adjustScrapSchema.safeParse({ scrapTypeId: TYPE, qtyKg: 0, notes: 'x' }).success).toBe(false)
  expect(adjustScrapSchema.safeParse({ scrapTypeId: TYPE, qtyKg: 5, notes: '' }).success).toBe(false)
})

test('the orders list can be filtered by status only with a known status', () => {
  expect(scrapOrdersQuery.safeParse({ status: 'PARTIAL' }).success).toBe(true)
  expect(scrapOrdersQuery.safeParse({ status: 'DONE' }).success).toBe(false)
})
