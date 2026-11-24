// Run: bun test tests/companyClock.test.ts   (from apps/api) — company time zone boundaries (no database)
import { test, expect } from 'bun:test'
process.env.DATABASE_URL ??= 'postgres://x:x@127.0.0.1:1/never_connects'
process.env.JWT_SECRET ??= 'x'.repeat(48)
const { companyDayStart, companyDayBounds, companyMonthBounds, companyClockOf, companyDay, isTimeZone } = await import('../src/services/companyClock')

test('without a company the server zone (IST) is used: the day starts at 18:30 UTC the evening before', () => {
  expect(companyDayStart('2026-11-24').toISOString()).toBe('2026-11-23T18:30:00.000Z')
  expect(companyDayBounds('2026-11-24').end.toISOString()).toBe('2026-11-24T18:29:59.999Z')
})

test('00:00–05:30 IST belongs to the IST day, not the UTC one (the old midnight bug)', () => {
  expect(companyDay(Date.parse('2026-11-23T20:00:00Z'))).toBe('2026-11-24') // 01:30 IST on the 24th
  expect(companyClockOf(new Date('2026-11-23T20:00:00Z'))).toEqual({ hour: 1, minute: 30 })
})

test('December rolls into the next year', () => {
  expect(companyMonthBounds(12, 2026).to.toISOString()).toBe('2026-12-31T18:29:59.999Z')
})

test('time zone names are checked', () => {
  expect(isTimeZone('Asia/Kolkata')).toBe(true)
  expect(isTimeZone('Asia/Dubai')).toBe(true)
  expect(isTimeZone('India')).toBe(false)
})
