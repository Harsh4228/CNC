// Run: bun test   (from apps/api) — the item-stock ledger query and the rules around releasing a work order
import { test, expect } from 'bun:test'
import { itemLedgerQuery } from '../src/modules/stores/itemStock.validation'

const ID = '3f1c2a64-6e4b-4c0e-9d52-1a7f2b3c4d5e'

test('the ledger can be filtered by item, customer, owner and movement type', () => {
  expect(itemLedgerQuery.safeParse({}).success).toBe(true)
  expect(itemLedgerQuery.safeParse({ itemId: ID, customerId: ID, owner: 'CUSTOMER', txnType: 'ISSUE' }).success).toBe(true)
  expect(itemLedgerQuery.safeParse({ owner: 'NOBODY' }).success).toBe(false)
  expect(itemLedgerQuery.safeParse({ txnType: 'DELETE' }).success).toBe(false)
  expect(itemLedgerQuery.safeParse({ itemId: 'not-a-uuid' }).success).toBe(false)
})
