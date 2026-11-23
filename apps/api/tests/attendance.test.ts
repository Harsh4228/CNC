// Run: bun test tests/attendance.test.ts   (from apps/api) — attendance maths of HR → Attendance (no database)
import { test, expect } from 'bun:test'
import {
  activityWindow, inOutInstants, clockOf, hoursAtWork, markableDays, summariseMonth, isAtWork,
} from '../src/modules/hr/attendance.logic'
import { zonedToUtc } from '../src/modules/reports/shiftTime'

const TZ = 'Asia/Kolkata'
const at = (date: string, time: string) => zonedToUtc(date, time, TZ)

test('day shift: in 08:25, out 20:40 on the same day, 12.3 h at work', () => {
  const { inAt, outAt } = inOutInstants('2026-11-20', '08:25', '20:40', TZ)
  expect(inAt!.toISOString()).toBe('2026-11-20T02:55:00.000Z')
  expect(outAt!.getTime()).toBe(at('2026-11-20', '20:40'))
  expect(hoursAtWork(inAt, outAt)).toBe(12.3)
})

test('night shift: out 08:30 is the next morning, not the same day', () => {
  const { inAt, outAt } = inOutInstants('2026-11-20', '20:30', '08:30', TZ)
  expect(outAt!.getTime()).toBe(at('2026-11-21', '08:30'))
  expect(hoursAtWork(inAt, outAt)).toBe(12)
})

test('in or out missing: the other one is kept, no hours', () => {
  const { inAt, outAt } = inOutInstants('2026-11-20', '09:00', null, TZ)
  expect(inAt!.getTime()).toBe(at('2026-11-20', '09:00'))
  expect(outAt).toBeNull()
  expect(hoursAtWork(inAt, outAt)).toBeNull()
})

test('clock times are shown on the plant clock', () => {
  expect(clockOf(at('2026-11-20', '07:05'), TZ)).toBe('07:05')
  expect(clockOf(at('2026-11-21', '00:15'), TZ)).toBe('00:15')
})

test('tablet window: shift widened 2 h before and 4 h after; no shift = the calendar day', () => {
  const night = activityWindow('2026-11-20', { startTime: '20:30', endTime: '08:30' }, TZ)
  expect(night.start).toBe(at('2026-11-20', '18:30'))
  expect(night.end).toBe(at('2026-11-21', '12:30'))
  const day = activityWindow('2026-11-20', null, TZ)
  expect(day.start).toBe(at('2026-11-20', '00:00'))
  expect(day.end).toBe(at('2026-11-21', '00:00'))
})

test('only present and half day carry times', () => {
  expect(isAtWork('PRESENT')).toBe(true)
  expect(isAtWork('HALF_DAY')).toBe(true)
  expect(isAtWork('LEAVE')).toBe(false)
  expect(isAtWork('ABSENT')).toBe(false)
})

test('markable days: whole past month, running month up to today, joining mid-month, future month', () => {
  expect(markableDays(10, 2026, '2026-11-23', null)).toBe(31)
  expect(markableDays(11, 2026, '2026-11-23', null)).toBe(23)
  expect(markableDays(11, 2026, '2026-11-23', '2026-11-10')).toBe(14)
  expect(markableDays(12, 2026, '2026-11-23', null)).toBe(0)
  expect(markableDays(2, 2028, '2028-12-01', null)).toBe(29)
})

test('month summary: 22 present + 2 half days = 23 days worked, 6.5 h overtime, 1 day unmarked', () => {
  const s = summariseMonth([
    { status: 'PRESENT', days: 22, overtimeMin: 300 },
    { status: 'HALF_DAY', days: 2, overtimeMin: 90 },
    { status: 'ABSENT', days: 1, overtimeMin: 0 },
    { status: 'LEAVE', days: 1, overtimeMin: 0 },
    { status: 'WEEK_OFF', days: 3, overtimeMin: 0 },
  ], 30)
  expect(s).toEqual({
    present: 22, halfDay: 2, absent: 1, leave: 1, weekOff: 3, holiday: 0,
    daysWorked: 23, overtimeHours: 6.5, unmarked: 1,
  })
})
