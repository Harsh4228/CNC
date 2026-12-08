// Run: bun test   (from apps/api) — item codes (GJ-…) and the rules that follow from an item's type
import { test, expect } from 'bun:test'
import { formatItemCode, ITEM_FIRST_NUMBER } from '../src/modules/master/itemCode'
import { normaliseHandling } from '../src/modules/master/itemRules'
import { createItemSchema, updateItemSchema, jobWorkNeedsCustomer } from '../src/modules/master/master.validation'
import { computeQuotationLine } from '../src/modules/sales/quotationLine'

const CUSTOMER = 'c4a1e7d2-5b8f-4e3a-9c6d-2f1b0a9e8d7c'

test('job-work items are numbered from GJ-101, own products from GJ-1001', () => {
  expect(formatItemCode(ITEM_FIRST_NUMBER.JOB_WORK)).toBe('GJ-101')
  expect(formatItemCode(ITEM_FIRST_NUMBER.IN_HOUSE)).toBe('GJ-1001')
  expect(formatItemCode(10000)).toBe('GJ-10000')
})

test('a new item must say whether it is in-house or job work; its part code is typed or left empty (generated)', () => {
  expect(createItemSchema.safeParse({ name: 'Shaft' }).success).toBe(false)
  expect(createItemSchema.safeParse({ name: 'Shaft', itemType: 'OUTSOURCED' }).success).toBe(false)
  const ok = createItemSchema.safeParse({ name: 'Shaft', itemType: 'IN_HOUSE', code: '  MY-OWN-CODE ' })
  expect(ok.success).toBe(true)
  // the typed part code is kept (trimmed)
  expect((ok as { data: Record<string, unknown> }).data.code).toBe('MY-OWN-CODE')
  expect(createItemSchema.safeParse({ name: 'Shaft', itemType: 'IN_HOUSE', code: '' }).success).toBe(true)
  expect(createItemSchema.safeParse({ name: 'Shaft', itemType: 'IN_HOUSE', code: '#bad' }).success).toBe(false)
})

test('the type cannot be changed once the item exists', () => {
  const parsed = updateItemSchema.parse({ name: 'Shaft', itemType: 'JOB_WORK', code: 'GJ0001' }) as Record<string, unknown>
  expect(parsed.itemType).toBeUndefined()
  expect(parsed.code).toBeUndefined()
})

test('a job-work item needs its customer', () => {
  expect(jobWorkNeedsCustomer({ itemType: 'JOB_WORK', customerId: null })).toBe(false)
  expect(jobWorkNeedsCustomer({ itemType: 'JOB_WORK' })).toBe(false)
  expect(jobWorkNeedsCustomer({ itemType: 'JOB_WORK', customerId: CUSTOMER })).toBe(true)
  expect(jobWorkNeedsCustomer({ itemType: 'IN_HOUSE', customerId: null })).toBe(true)
})

test('only job-work items keep a handling charge', () => {
  expect(normaliseHandling('JOB_WORK', '12.5')).toBe('12.5')
  expect(normaliseHandling('JOB_WORK', undefined)).toBeNull()
  expect(normaliseHandling('IN_HOUSE', '12.5')).toBeNull()
})

test('the handling charge is priced in place of material', () => {
  const job = computeQuotationLine({ qty: 10, materialCost: 0, machineCost: 40, handlingCost: 15, overheadPct: 0, marginPct: 0, scrapPct: 0 })
  expect(job.handlingCost).toBe(15)
  expect(job.baseCost).toBe(55)
  // an in-house line has no handling cost and is unchanged by the new field
  const own = computeQuotationLine({ qty: 10, materialCost: 100, machineCost: 40, overheadPct: 0, marginPct: 0, scrapPct: 0 })
  expect(own.handlingCost).toBe(0)
  expect(own.baseCost).toBe(140)
})
