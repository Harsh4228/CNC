// The three reject cases (docs/billing.md → "Rejected goods: the three cases"): input rules the screens rely on.
import { test, expect } from 'bun:test'
import { keepRejectAsScrapSchema } from '../src/modules/stores/rejectScrap'
import { createCreditNoteSchema } from '../src/modules/dispatch/dispatch.validation'

const uuid = '11111111-1111-4111-8111-111111111111'
const line = { invoiceItemId: uuid, qty: 2, unitPrice: 300 }

test('case 1: keeping rejects as scrap needs quantity, weight, scrap type and who pays', () => {
  const ok = keepRejectAsScrapSchema.safeParse({ kind: 'MATERIAL', lineId: uuid, qty: 2, qtyKg: 3.5, scrapTypeId: uuid, debitVendor: true })
  expect(ok.success).toBe(true)
  expect(keepRejectAsScrapSchema.safeParse({ kind: 'MATERIAL', lineId: uuid, qty: 2, qtyKg: 3.5, scrapTypeId: uuid }).success).toBe(false) // who pays missing
  expect(keepRejectAsScrapSchema.safeParse({ kind: 'ITEM', lineId: uuid, qty: 0, qtyKg: 1, scrapTypeId: uuid, debitVendor: false }).success).toBe(false)
  expect(keepRejectAsScrapSchema.safeParse({ kind: 'ITEM', lineId: uuid, qty: 1, qtyKg: 0, scrapTypeId: uuid, debitVendor: false }).success).toBe(false)
  expect(keepRejectAsScrapSchema.safeParse({ kind: 'BATCH', lineId: uuid, qty: 1, qtyKg: 1, scrapTypeId: uuid, debitVendor: false }).success).toBe(false) // never the customer's batch
})

test('case 3: paying back spoilt customer material always names the batch, and only with that reason', () => {
  expect(createCreditNoteSchema.safeParse({ invoiceId: uuid, reason: 'MATERIAL_LOSS', lossForWoId: uuid, lines: [line] }).success).toBe(true)
  expect(createCreditNoteSchema.safeParse({ invoiceId: uuid, reason: 'MATERIAL_LOSS', lines: [line] }).success).toBe(false)
  expect(createCreditNoteSchema.safeParse({ invoiceId: uuid, reason: 'DISCOUNT', lossForWoId: uuid, lines: [line] }).success).toBe(false)
  expect(createCreditNoteSchema.safeParse({ invoiceId: uuid, reason: 'GOODS_RETURNED', lines: [line] }).success).toBe(true)
})
