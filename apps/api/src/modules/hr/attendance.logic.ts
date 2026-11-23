// Attendance maths for HR → Attendance. Pure: no database and no clock (the caller passes `now` and the plant zone).
//
// Shop rules:
// - A day's mark belongs to the plant calendar day the shift STARTS on. A night shift 20:30 → 08:30 is the evening's.
// - HR types in / out as wall-clock "HH:MM" on the plant clock; an out time not after the in time is the next morning.
// - Days worked = PRESENT + ½ × HALF_DAY. LEAVE, WEEK_OFF and HOLIDAY are neither worked nor absent.
// - Tablet activity (timers and job-card actions) only SUGGESTS a mark; HR saves it.
import { addDays, dateInZone, shiftWindow, zonedToUtc, type Interval, type ShiftDef } from '@/modules/reports/shiftTime'

export const ATTENDANCE_STATUSES = ['PRESENT', 'HALF_DAY', 'ABSENT', 'LEAVE', 'WEEK_OFF', 'HOLIDAY'] as const
export type AttendanceStatus = typeof ATTENDANCE_STATUSES[number]

const HOUR = 3_600_000
/** Tablet activity this long before a shift starts still counts for that shift (early arrival) */
const EARLY_MS = 2 * HOUR
/** …and this long after it ends (overtime) */
const LATE_MS = 4 * HOUR

/** Only these statuses have in / out times and overtime */
export const isAtWork = (s: AttendanceStatus) => s === 'PRESENT' || s === 'HALF_DAY'

/**
 * Where to look for an employee's tablet activity on `date`: their shift widened for early arrival and overtime,
 * or the whole plant calendar day when they have no shift.
 */
export const activityWindow = (date: string, shift: ShiftDef | null, tz: string): Interval => {
  if (!shift) return { start: zonedToUtc(date, '00:00', tz), end: zonedToUtc(addDays(date, 1), '00:00', tz) }
  const w = shiftWindow(date, shift, tz)
  return { start: w.start - EARLY_MS, end: w.end + LATE_MS }
}

/** In / out instants from the plant wall clock. Out not after in → the next day (night shift, overtime past midnight). */
export const inOutInstants = (date: string, inTime: string | null, outTime: string | null, tz: string) => {
  const inAt = inTime ? zonedToUtc(date, inTime, tz) : null
  let outAt = outTime ? zonedToUtc(date, outTime, tz) : null
  if (inAt !== null && outAt !== null && outAt <= inAt) outAt = zonedToUtc(addDays(date, 1), outTime!, tz)
  return { inAt: inAt === null ? null : new Date(inAt), outAt: outAt === null ? null : new Date(outAt) }
}

/** "HH:MM" of an instant on the plant wall clock */
export const clockOf = (ms: number, tz: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(new Date(ms))

/** Hours between in and out (rounded to 0.1 h), or null when either is missing */
export const hoursAtWork = (inAt: Date | null, outAt: Date | null) =>
  inAt && outAt ? Math.round(((outAt.getTime() - inAt.getTime()) / HOUR) * 10) / 10 : null

// ── Month summary ────────────────────────────────────────────────────────────

export interface MarkCount { status: AttendanceStatus; days: number; overtimeMin: number }

export interface MonthSummary {
  present: number
  halfDay: number
  absent: number
  leave: number
  weekOff: number
  holiday: number
  daysWorked: number
  overtimeHours: number
  /** Days of the period nobody has marked yet */
  unmarked: number
}

/**
 * The days of a month that can carry a mark: from the 1st (or the joining day) up to the month end (or today,
 * for the running month). Zero when the month is in the future or before the employee joined.
 */
export const markableDays = (month: number, year: number, todayIso: string, joinedIso: string | null) => {
  const first = `${year}-${String(month).padStart(2, '0')}-01`
  const last = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
  const from = joinedIso && joinedIso > first ? joinedIso : first
  const to = todayIso < last ? todayIso : last
  if (from > to) return 0
  return Math.round((Date.parse(to) - Date.parse(from)) / (24 * HOUR)) + 1
}

export const summariseMonth = (counts: MarkCount[], markable: number): MonthSummary => {
  const days = (s: AttendanceStatus) => counts.filter(c => c.status === s).reduce((a, c) => a + c.days, 0)
  const marked = counts.reduce((a, c) => a + c.days, 0)
  const overtimeMin = counts.reduce((a, c) => a + c.overtimeMin, 0)
  const present = days('PRESENT')
  const halfDay = days('HALF_DAY')
  return {
    present,
    halfDay,
    absent: days('ABSENT'),
    leave: days('LEAVE'),
    weekOff: days('WEEK_OFF'),
    holiday: days('HOLIDAY'),
    daysWorked: present + halfDay / 2,
    overtimeHours: Math.round((overtimeMin / 60) * 10) / 10,
    unmarked: Math.max(0, markable - marked),
  }
}

/** Today's date on the plant calendar */
export const plantToday = (nowMs: number, tz: string) => dateInZone(nowMs, tz)
