// Run: bun test tests/jobWork.test.ts   (from apps/api) — job-work challan receipts and the 1-year limit (no database)
import { test, expect } from 'bun:test'
import { allocateReceipt, ageAtVendor } from '../src/modules/production/jobWork'

test('pieces back are booked on the oldest challan first', () => {
  const r = allocateReceipt([{ id: 'JW1', open: 50 }, { id: 'JW2', open: 100 }], 70, 0)
  expect(r.bookings).toEqual([{ challanId: 'JW1', ok: 50, rejected: 0 }, { challanId: 'JW2', ok: 20, rejected: 0 }])
  expect(r.unbooked).toBe(0)
})

test('rejected pieces fill what OK pieces leave on a challan', () => {
  const r = allocateReceipt([{ id: 'JW1', open: 50 }, { id: 'JW2', open: 100 }], 45, 10)
  expect(r.bookings).toEqual([{ challanId: 'JW1', ok: 45, rejected: 5 }, { challanId: 'JW2', ok: 0, rejected: 5 }])
})

test('more back than any challan waited for (sent before challans existed) is reported, not booked', () => {
  const r = allocateReceipt([{ id: 'JW1', open: 10 }], 25, 0)
  expect(r.bookings).toEqual([{ challanId: 'JW1', ok: 10, rejected: 0 }])
  expect(r.unbooked).toBe(15)
  expect(allocateReceipt([], 5, 1).unbooked).toBe(6)
})

test('1-year limit: warning from 300 days, past it at 365', () => {
  const sent = new Date('2025-11-01T00:00:00Z')
  expect(ageAtVendor(sent, new Date('2026-08-01T00:00:00Z'))).toEqual({ days: 273, warning: false, overdue: false })
  expect(ageAtVendor(sent, new Date('2026-09-01T00:00:00Z'))).toMatchObject({ warning: true, overdue: false })
  expect(ageAtVendor(sent, new Date('2026-11-02T00:00:00Z'))).toMatchObject({ warning: true, overdue: true })
})
