// Run: bun test tests/punchImport.test.ts   (from apps/api) — reading attendance-machine exports (no database)
import { test, expect } from 'bun:test'
import {
  detectColumns, parseDay, parseClock, readRows, groupPunches, marksFromPunches, marksFromDaily,
} from '../src/modules/hr/punchImport'

const TZ = 'Asia/Kolkata'

test('headers of common machines are recognised', () => {
  expect(detectColumns(['AC-No.', 'Name', 'Date', 'Time'])).toMatchObject({ layout: 'PUNCHES', cols: { code: 0, date: 2, time: 3 } })
  expect(detectColumns(['Emp Code', 'Punch DateTime'])).toMatchObject({ layout: 'PUNCHES', cols: { code: 0, datetime: 1 } })
  expect(detectColumns(['E. Code', 'Name', 'Attendance Date', 'In Time', 'Out Time'])).toMatchObject({ layout: 'DAILY', cols: { code: 0, date: 2, in: 3, out: 4 } })
  expect(detectColumns(['Name', 'Date'])).toHaveProperty('error')
})

test('Indian date and time formats', () => {
  expect(parseDay('23/11/2026')).toBe('2026-11-23')
  expect(parseDay('23-11-26')).toBe('2026-11-23')
  expect(parseDay('2026-11-23 08:25')).toBe('2026-11-23')
  expect(parseDay('23-Nov-2026')).toBe('2026-11-23')
  expect(parseDay('31/02/2026')).toBeNull()
  expect(parseClock('8:25')).toBe('08:25')
  expect(parseClock('08:25:41')).toBe('08:25')
  expect(parseClock('08:25 PM')).toBe('20:25')
  expect(parseClock('12:05 AM')).toBe('00:05')
  expect(parseClock('23/11/2026 06:50')).toBe('06:50')
  expect(parseClock('25:00')).toBeNull()
})

test('punch log: first punch in, last out; leading zeros dropped; bad rows reported', () => {
  const r = readRows([
    ['AC-No.', 'Date', 'Time'],
    ['0042', '23/11/2026', '08:22'],
    ['42', '23/11/2026', '13:01'],
    ['42', '23/11/2026', '20:41'],
    ['7', '23/11/2026', '09:00'],
    ['7', 'yesterday', '09:00'],
    ['', '', ''],
  ])
  if ('error' in r) throw new Error(r.error)
  expect(r.bad).toEqual([{ row: 6, reason: 'date / time "yesterday 09:00" not understood' }])
  const marks = marksFromPunches(groupPunches(r.punches, () => null, TZ), TZ)
  expect(marks).toEqual([
    { code: '42', workDate: '2026-11-23', inTime: '08:22', outTime: '20:41', hours: 12.3, punches: 3, status: 'PRESENT' },
    { code: '7', workDate: '2026-11-23', inTime: '09:00', outTime: null, hours: null, punches: 1, status: 'PRESENT' },
  ])
})

test('night shift: the morning punch belongs to the evening before', () => {
  const night = { startTime: '20:30', endTime: '08:30' }
  const r = readRows([['Emp Code', 'Punch DateTime'], ['N1', '23/11/2026 20:24'], ['N1', '24/11/2026 06:52'], ['N1', '24/11/2026 20:27']])
  if ('error' in r) throw new Error(r.error)
  const marks = marksFromPunches(groupPunches(r.punches, () => night, TZ), TZ)
  expect(marks.map(m => [m.workDate, m.inTime, m.outTime, m.hours])).toEqual([
    ['2026-11-23', '20:24', '06:52', 10.5],
    ['2026-11-24', '20:27', null, null],
  ])
})

test('short day is a half day; daily sheet with out past midnight', () => {
  const r = readRows([['AC-No', 'Date', 'Time'], ['5', '23/11/2026', '08:30'], ['5', '23/11/2026', '12:15']])
  if ('error' in r) throw new Error(r.error)
  expect(marksFromPunches(groupPunches(r.punches, () => null, TZ), TZ)[0]).toMatchObject({ hours: 3.8, status: 'HALF_DAY' })
  const d = readRows([['Emp Code', 'Date', 'In Time', 'Out Time'], ['9', '23-11-2026', '20:30', '08:40'], ['10', '23-11-2026', '', '']])
  if ('error' in d) throw new Error(d.error)
  expect(marksFromDaily(d.daily)).toEqual([{ code: '9', workDate: '2026-11-23', inTime: '20:30', outTime: '08:40', hours: 12.2, punches: 2, status: 'PRESENT' }])
})
