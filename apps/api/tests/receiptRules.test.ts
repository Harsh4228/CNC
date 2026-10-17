// Run: bun test   (from apps/api) — rules of the receipt on a vendor challan with no PO, and whole-piece quantities
import { test, expect } from 'bun:test'
import { receiveDirectSchema } from '../src/modules/procurement/procurement.validation'
import { assertWholeQty, isPieceUnit } from '../src/utils/units'

const MAT_A = '3f1c2a64-6e4b-4c0e-9d52-1a7f2b3c4d5e'
const MAT_B = '8b2d9e10-1c3f-4a5b-8e6d-7c9a0b1d2e3f'
const VENDOR = 'c4a1e7d2-5b8f-4e3a-9c6d-2f1b0a9e8d7c'
const base = { vendorId: VENDOR, challanNo: 'SGST/25-26/1187', challanDate: '2026-10-17', items: [{ materialId: MAT_A, qtyReceived: 20 }] }

test('a direct receipt needs a challan number and date', () => {
  expect(receiveDirectSchema.safeParse(base).success).toBe(true)
  expect(receiveDirectSchema.safeParse({ ...base, challanNo: '   ' }).success).toBe(false)
  expect(receiveDirectSchema.safeParse({ ...base, challanDate: '' }).success).toBe(false)
})

test('accepted defaults to received minus rejected, and the split must add up', () => {
  const ok = receiveDirectSchema.parse({ ...base, items: [{ materialId: MAT_A, qtyReceived: 500, qtyRejected: 20 }] })
  expect(ok.items[0].qtyAccepted).toBe(480)
  // 500 received but only 400 + 20 accounted for → rejected
  expect(receiveDirectSchema.safeParse({ ...base, items: [{ materialId: MAT_A, qtyReceived: 500, qtyAccepted: 400, qtyRejected: 20 }] }).success).toBe(false)
  // more than received
  expect(receiveDirectSchema.safeParse({ ...base, items: [{ materialId: MAT_A, qtyReceived: 10, qtyAccepted: 10, qtyRejected: 5 }] }).success).toBe(false)
})

test('every line needs a quantity and each material may appear once', () => {
  expect(receiveDirectSchema.safeParse({ ...base, items: [] }).success).toBe(false)
  expect(receiveDirectSchema.safeParse({ ...base, items: [{ materialId: MAT_A, qtyReceived: 0 }] }).success).toBe(false)
  expect(receiveDirectSchema.safeParse({ ...base, items: [{ materialId: MAT_A, qtyReceived: 5 }, { materialId: MAT_A, qtyReceived: 7 }] }).success).toBe(false)
  expect(receiveDirectSchema.safeParse({ ...base, items: [{ materialId: MAT_A, qtyReceived: 5 }, { materialId: MAT_B, qtyReceived: 7 }] }).success).toBe(true)
})

test('piece units must be whole numbers, weight units keep decimals', () => {
  expect(isPieceUnit('pcs')).toBe(true)
  expect(isPieceUnit(' NOS ')).toBe(true)
  expect(isPieceUnit('KG')).toBe(false)
  expect(() => assertWholeQty('PCS', 20)).not.toThrow()
  expect(() => assertWholeQty('PCS', 20.5)).toThrow()
  expect(() => assertWholeQty('pcs', '19.999')).toThrow()
  expect(() => assertWholeQty('KG', 125.5)).not.toThrow()
  expect(() => assertWholeQty(null, 1.5)).not.toThrow()
})
