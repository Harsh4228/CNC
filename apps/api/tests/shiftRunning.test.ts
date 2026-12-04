// Run: bun test   (from apps/api) — which shift is running now (Live board header; no database)
import { test, expect } from 'bun:test'
import { shiftRunningAt } from '../src/modules/reports/shiftReports'
import { zonedToUtc } from '../src/modules/reports/shiftTime'

const TZ = 'Asia/Kolkata'
const SHIFTS = [
  { name: 'Day', startTime: '08:30:00', endTime: '20:30:00' },
  { name: 'Night', startTime: '20:30:00', endTime: '08:30:00' },
]
const at = (date: string, time: string) => zonedToUtc(date, time, TZ)

test('the day shift in the day, the night shift in the evening', () => {
  expect(shiftRunningAt(at('2026-12-04', '11:42'), SHIFTS, TZ)?.name).toBe('Day')
  expect(shiftRunningAt(at('2026-12-04', '22:00'), SHIFTS, TZ)?.name).toBe('Night')
})

test('after midnight it is still the night shift that began yesterday', () => {
  expect(shiftRunningAt(at('2026-12-05', '03:15'), SHIFTS, TZ)?.name).toBe('Night')
})

test('between shifts: none', () => {
  expect(shiftRunningAt(at('2026-12-04', '22:00'), [SHIFTS[0]], TZ)).toBeNull()
})
