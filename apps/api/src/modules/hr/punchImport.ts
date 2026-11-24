// Reading attendance-machine exports (eSSL, ZKTeco, Realtime, Matrix… as Excel or CSV) into day marks. Pure: no
// database, no clock.
//
// Two layouts are understood, by their header row (names vary by machine; see COLUMN_PATTERNS):
//   1. Punch log — one row per punch: employee number + date + time (or one date-time column).
//   2. Daily sheet — one row per person per day: employee number + date + in time + out time.
// Each punch belongs to the plant day its shift STARTED on: a night-shift punch at 06:50 is the evening before's.
// Per person and day the first punch is "in", the last "out" (one punch = in only). Fewer hours than the company's
// half-day limit (Company rules → Attendance, 4½ h by default) = half day.
import { addDays, zonedToUtc, type ShiftDef } from '@/modules/reports/shiftTime'
import { activityWindow, clockOf } from './attendance.logic'

/** Built-in default; each company sets its own (Company rules → Attendance) */
export const HALF_DAY_BELOW_HOURS = 4.5
export const MAX_PUNCH_ROWS = 50_000

type Field = 'code' | 'datetime' | 'date' | 'time' | 'in' | 'out'
const COLUMN_PATTERNS: [Field, RegExp][] = [
  ['datetime', /^(punch|log|att(endance)?|check)?\s*(date\s*[&/-]?\s*time|datetime|time\s*stamp|timestamp)$/i],
  ['in', /^(in(\s*time)?|first\s*in|check\s*in|in\s*punch|punch\s*in)$/i],
  ['out', /^(out(\s*time)?|last\s*out|check\s*out|out\s*punch|punch\s*out)$/i],
  ['date', /^((att(endance)?|punch|log|work)\s*)?date$/i],
  ['time', /^((punch|log|att(endance)?)\s*)?time$/i],
  ['code', /^(emp(loyee)?\.?\s*(code|id|no\.?|number)|e\.?\s*code|user\s*id|userid|id|badge(\s*no)?|card\s*no|enrol+(ment)?\s*(no|id)|ac[-\s]?no\.?|biometric\s*id|device\s*id)$/i],
]

/** Which column holds what; null when the header row is not understood */
export const detectColumns = (header: string[]) => {
  const cols: Partial<Record<Field, number>> = {}
  header.forEach((h, i) => {
    const text = h.replace(/[*:]/g, '').trim()
    const hit = COLUMN_PATTERNS.find(([f, re]) => cols[f] === undefined && re.test(text))
    if (hit) cols[hit[0]] = i
  })
  if (cols.code === undefined) return { error: 'No employee number column (e.g. "Emp Code", "User ID", "AC-No")' as const }
  if (cols.in !== undefined && cols.date !== undefined) return { layout: 'DAILY' as const, cols }
  if (cols.datetime !== undefined || (cols.date !== undefined && cols.time !== undefined)) return { layout: 'PUNCHES' as const, cols }
  return { error: 'No punch time columns (e.g. "Date" + "Time", "Punch DateTime", or "In Time" + "Out Time")' as const }
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 }
const pad = (n: number) => String(n).padStart(2, '0')
const validDay = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null
}

/** "23/11/2026", "23-11-2026", "2026-11-23", "23-Nov-2026", "23 Nov 2026" → "2026-11-23" (day first, as Indian machines write it) */
export const parseDay = (text: string): string | null => {
  const s = text.trim()
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s)
  if (m) return validDay(+m[1], +m[2], +m[3])
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(s)
  if (m) return validDay(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1])
  m = /^(\d{1,2})[-\s/]([A-Za-z]{3})[A-Za-z]*[-\s/,]*(\d{2,4})/.exec(s)
  if (m && MONTHS[m[2].toLowerCase()]) return validDay(m[3].length === 2 ? 2000 + +m[3] : +m[3], MONTHS[m[2].toLowerCase()], +m[1])
  return null
}

/** "08:25", "8:25:41", "08:25 PM", "2026-11-23 08:25" (time part) → "08:25" */
export const parseClock = (text: string): string | null => {
  const m = /(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*([AaPp][Mm])?\s*$/.exec(text.trim())
  if (!m) return null
  let h = +m[1]
  const min = +m[2]
  if (m[3]) {
    const pm = m[3].toLowerCase() === 'pm'
    if (h < 1 || h > 12) return null
    if (pm && h < 12) h += 12
    if (!pm && h === 12) h = 0
  }
  return h < 24 && min < 60 ? `${pad(h)}:${pad(min)}` : null
}

export interface RawPunch { code: string; day: string; clock: string; row: number }
export interface DailyRow { code: string; day: string; inClock: string | null; outClock: string | null; row: number }

/** Rows of cell texts (header first) → punches or daily rows, plus the rows that could not be read */
export const readRows = (rows: string[][]) => {
  const det = detectColumns(rows[0] ?? [])
  if ('error' in det) return { error: det.error }
  const { cols, layout } = det
  const punches: RawPunch[] = []
  const daily: DailyRow[] = []
  const bad: { row: number; reason: string }[] = []
  rows.slice(1).forEach((r, i) => {
    const rowNo = i + 2
    const code = (r[cols.code!] ?? '').trim().replace(/^0+(?=\d)/, '')
    if (!code && r.every(c => !c?.trim())) return
    if (!code) { bad.push({ row: rowNo, reason: 'no employee number' }); return }
    if (layout === 'DAILY') {
      const day = parseDay(r[cols.date!] ?? '')
      if (!day) { bad.push({ row: rowNo, reason: `date "${r[cols.date!] ?? ''}" not understood` }); return }
      daily.push({ code, day, inClock: parseClock(r[cols.in!] ?? ''), outClock: cols.out === undefined ? null : parseClock(r[cols.out] ?? ''), row: rowNo })
      return
    }
    const dayText = cols.datetime !== undefined ? r[cols.datetime] ?? '' : r[cols.date!] ?? ''
    const timeText = cols.datetime !== undefined ? r[cols.datetime] ?? '' : r[cols.time!] ?? ''
    const day = parseDay(dayText)
    const clock = parseClock(timeText)
    if (!day || !clock) { bad.push({ row: rowNo, reason: `date / time "${[dayText, cols.datetime === undefined ? timeText : ''].filter(Boolean).join(' ')}" not understood` }); return }
    punches.push({ code, day, clock, row: rowNo })
  })
  return { layout, punches, daily, bad }
}

export interface DayPunches { code: string; workDate: string; first: number; last: number; count: number }

/**
 * Groups punches into work days. A punch belongs to the previous calendar day when the person's shift crosses
 * midnight and the punch falls in yesterday's shift window (with its early / overtime margin).
 */
export const groupPunches = (punches: RawPunch[], shiftOf: (code: string) => ShiftDef | null, tz: string): DayPunches[] => {
  const days = new Map<string, DayPunches>()
  for (const p of punches) {
    const at = zonedToUtc(p.day, p.clock, tz)
    const shift = shiftOf(p.code)
    let workDate = p.day
    if (shift && shift.endTime <= shift.startTime) {
      const y = activityWindow(addDays(p.day, -1), shift, tz)
      if (at >= y.start && at < y.end && p.clock < shift.startTime) workDate = addDays(p.day, -1)
    }
    const key = `${p.code}|${workDate}`
    const d = days.get(key)
    if (!d) days.set(key, { code: p.code, workDate, first: at, last: at, count: 1 })
    else { d.first = Math.min(d.first, at); d.last = Math.max(d.last, at); d.count += 1 }
  }
  return [...days.values()].sort((a, b) => (a.workDate === b.workDate ? a.code.localeCompare(b.code) : a.workDate.localeCompare(b.workDate)))
}

export interface DayMark { code: string; workDate: string; inTime: string | null; outTime: string | null; hours: number | null; punches: number; status: 'PRESENT' | 'HALF_DAY' }

const markOf = (code: string, workDate: string, inTime: string | null, outTime: string | null, hours: number | null, punches: number, halfDayBelow: number): DayMark =>
  ({ code, workDate, inTime, outTime, hours, punches, status: hours !== null && hours < halfDayBelow ? 'HALF_DAY' : 'PRESENT' })

/** Day marks from grouped punches: first = in, last = out (one punch: in only) */
export const marksFromPunches = (days: DayPunches[], tz: string, halfDayBelow = HALF_DAY_BELOW_HOURS): DayMark[] => days.map(d => {
  const single = d.count === 1 || d.first === d.last
  const hours = single ? null : Math.round(((d.last - d.first) / 3_600_000) * 10) / 10
  return markOf(d.code, d.workDate, clockOf(d.first, tz), single ? null : clockOf(d.last, tz), hours, d.count, halfDayBelow)
})

/** Day marks from a daily sheet (an out time before the in time is the next morning) */
export const marksFromDaily = (rows: DailyRow[], halfDayBelow = HALF_DAY_BELOW_HOURS): DayMark[] => rows.filter(r => r.inClock || r.outClock).map(r => {
  let hours: number | null = null
  if (r.inClock && r.outClock) {
    const [ih, im] = r.inClock.split(':').map(Number)
    const [oh, om] = r.outClock.split(':').map(Number)
    let mins = oh * 60 + om - (ih * 60 + im)
    if (mins <= 0) mins += 1440
    hours = Math.round((mins / 60) * 10) / 10
  }
  return markOf(r.code, r.day, r.inClock, r.outClock, hours, [r.inClock, r.outClock].filter(Boolean).length, halfDayBelow)
})
