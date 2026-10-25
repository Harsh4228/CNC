// Run: bun test   (from apps/api) — the shift / hour time maths of the operator and machine reports (no database)
import { test, expect } from 'bun:test'
import {
  MIN, zonedToUtc, shiftWindow, hourSlots, classifyOperator, classifyMachine, noOperatorGaps, partition, union, subtract, dateInZone,
} from '../src/modules/reports/shiftTime'

const TZ = 'Asia/Kolkata'
const DAY = { startTime: '08:30', endTime: '20:30', breakStart: '12:30', breakEnd: '13:30' }
const NIGHT = { startTime: '20:30', endTime: '08:30', breakStart: '00:30', breakEnd: '01:30' }
const at = (date: string, time: string) => zonedToUtc(date, time, TZ)
const hours = (ms: number) => ms / 60 / MIN

test('wall clock to UTC uses the plant zone (IST is UTC+5:30)', () => {
  expect(new Date(at('2026-10-24', '08:30')).toISOString()).toBe('2026-10-24T03:00:00.000Z')
  expect(dateInZone(at('2026-10-24', '23:45'), TZ)).toBe('2026-10-24')
  expect(dateInZone(at('2026-10-25', '00:15'), TZ)).toBe('2026-10-25')
})

test('day shift is 12 h with the lunch break inside it', () => {
  const w = shiftWindow('2026-10-24', DAY, TZ)
  expect(hours(w.end - w.start)).toBe(12)
  expect(w.scheduledBreak).toEqual({ start: at('2026-10-24', '12:30'), end: at('2026-10-24', '13:30') })
})

test('night shift crosses midnight and its 00:30 break lands on the next day', () => {
  const w = shiftWindow('2026-10-24', NIGHT, TZ)
  expect(w.start).toBe(at('2026-10-24', '20:30'))
  expect(w.end).toBe(at('2026-10-25', '08:30'))
  expect(w.scheduledBreak).toEqual({ start: at('2026-10-25', '00:30'), end: at('2026-10-25', '01:30') })
  expect(w.breakFits).toBe(true)
})

test('a break that falls outside the shift is dropped and flagged', () => {
  const w = shiftWindow('2026-10-24', { ...DAY, breakStart: '21:00', breakEnd: '22:00' }, TZ)
  expect(w.scheduledBreak).toBeNull()
  expect(w.breakFits).toBe(false)
})

test('hour slots start at the shift start and give the break its own row', () => {
  const w = shiftWindow('2026-10-24', DAY, TZ)
  const slots = hourSlots(w, w.scheduledBreak)
  expect(slots.length).toBe(12)
  expect(slots[0]).toMatchObject({ start: at('2026-10-24', '08:30'), end: at('2026-10-24', '09:30'), isBreak: false })
  const brk = slots.filter(s => s.isBreak)
  expect(brk.length).toBe(1)
  expect(brk[0].start).toBe(at('2026-10-24', '12:30'))
  // the slots tile the window exactly
  expect(slots.reduce((s, x) => s + (x.end - x.start), 0)).toBe(w.end - w.start)
})

test('a break off the hour grid still tiles the window with no gaps or overlaps', () => {
  const w = shiftWindow('2026-10-24', { ...DAY, breakStart: '12:45', breakEnd: '13:15' }, TZ)
  const slots = hourSlots(w, w.scheduledBreak)
  for (let i = 1; i < slots.length; i++) expect(slots[i].start).toBe(slots[i - 1].end)
  expect(slots[0].start).toBe(w.start)
  expect(slots[slots.length - 1].end).toBe(w.end)
  expect(slots.filter(s => s.isBreak).reduce((s, x) => s + (x.end - x.start), 0)).toBe(30 * MIN)
})

test('union and subtract', () => {
  expect(union([{ start: 0, end: 5 }, { start: 4, end: 9 }, { start: 12, end: 15 }])).toEqual([{ start: 0, end: 9 }, { start: 12, end: 15 }])
  expect(subtract([{ start: 0, end: 10 }], [{ start: 3, end: 5 }])).toEqual([{ start: 0, end: 3 }, { start: 5, end: 10 }])
})

test('partition: every ms goes to one layer and a double-booked layer is reported', () => {
  const win = { start: 0, end: 100 }
  const r = partition(win, [
    { name: 'A', items: [{ start: 10, end: 50, label: 'x' }, { start: 40, end: 60, label: 'y' }] },
  ], { layer: 'IDLE', label: 'IDLE' })
  expect(r.segments.reduce((s, x) => s + (x.end - x.start), 0)).toBe(100)
  expect(r.overlapMs).toBe(10)
})

// ── Operator ─────────────────────────────────────────────────────────────────

const END_OF_DAY = at('2026-10-25', '09:00')   // "now" is after the shift: nothing is cut short

test('operator who works the whole shift: work + break + unbooked = the window', () => {
  const w = shiftWindow('2026-10-24', DAY, TZ)
  const r = classifyOperator({
    window: w, now: END_OF_DAY,
    logs: [
      { start: at('2026-10-24', '08:30'), end: at('2026-10-24', '12:30'), activity: 'CYCLE' },
      { start: at('2026-10-24', '13:30'), end: at('2026-10-24', '20:00'), activity: 'CYCLE' },
    ],
    breaks: [{ start: at('2026-10-24', '12:30'), end: at('2026-10-24', '13:30'), type: 'LUNCH', machineRunning: false }],
  })
  expect(hours(r.workMs)).toBe(10.5)
  expect(hours(r.breakMs)).toBe(1)
  expect(hours(r.unbookedMs)).toBe(0.5)
  expect(r.workMs + r.breakMs + r.unbookedMs + r.scheduledBreakMs + r.notArrivedMs + r.handedOverMs).toBe(r.windowMs)
  expect(r.overlapMs).toBe(0)
})

test('late start: 08:30 to 09:45 is NOT_ARRIVED, not idle', () => {
  const w = shiftWindow('2026-10-24', DAY, TZ)
  const r = classifyOperator({
    window: w, now: END_OF_DAY, arrivedAt: at('2026-10-24', '09:45'),
    logs: [{ start: at('2026-10-24', '09:45'), end: at('2026-10-24', '12:30'), activity: 'CYCLE' }],
    breaks: [],
  })
  expect(r.notArrivedMs).toBe(75 * MIN)
  expect(r.unbookedMs).toBe(r.windowMs - 75 * MIN - r.workMs - r.scheduledBreakMs)
  expect(r.availableMs).toBe(r.windowMs - 75 * MIN - 60 * MIN)
})

test('first half of the shift: the operator who hands over at 14:30 is HANDED_OVER after that, not idle', () => {
  const w = shiftWindow('2026-10-24', DAY, TZ)
  const r = classifyOperator({
    window: w, now: END_OF_DAY, leftAt: at('2026-10-24', '14:30'),
    logs: [{ start: at('2026-10-24', '08:30'), end: at('2026-10-24', '14:30'), activity: 'CYCLE' }],
    breaks: [],
  })
  expect(hours(r.handedOverMs)).toBe(6)
  expect(hours(r.workMs)).toBe(6)
  // the lunch hour was not logged as a break, so it is the scheduled break, taken out of the 6 h worked
  expect(hours(r.workMs + r.scheduledBreakMs + r.handedOverMs + r.unbookedMs)).toBe(12)
})

test('machine kept cycling through the operator break: the break wins, the operator is not paid for it', () => {
  const w = shiftWindow('2026-10-24', DAY, TZ)
  const r = classifyOperator({
    window: w, now: END_OF_DAY,
    logs: [{ start: at('2026-10-24', '11:30'), end: at('2026-10-24', '14:30'), activity: 'CYCLE' }],
    breaks: [{ start: at('2026-10-24', '12:30'), end: at('2026-10-24', '13:30'), type: 'LUNCH', machineRunning: true }],
  })
  expect(hours(r.workMs)).toBe(2)
  expect(hours(r.breakMs)).toBe(1)
})

test('a timer still open counts up to now, not to the shift end', () => {
  const w = shiftWindow('2026-10-24', DAY, TZ)
  const now = at('2026-10-24', '10:30')
  const r = classifyOperator({ window: w, now, logs: [{ start: at('2026-10-24', '09:30'), end: null, activity: 'CYCLE' }], breaks: [] })
  expect(hours(r.workMs)).toBe(1)
  expect(r.windowMs).toBe(2 * 60 * MIN)
})

test('night shift: a log running across midnight is counted once, in full', () => {
  const w = shiftWindow('2026-10-24', NIGHT, TZ)
  const r = classifyOperator({
    window: w, now: at('2026-10-25', '12:00'),
    logs: [{ start: at('2026-10-24', '22:00'), end: at('2026-10-25', '02:00'), activity: 'CYCLE' }],
    breaks: [{ start: at('2026-10-25', '00:30'), end: at('2026-10-25', '01:30'), type: 'TEA', machineRunning: true }],
  })
  expect(hours(r.workMs)).toBe(3)
  expect(hours(r.breakMs)).toBe(1)
})

test('a log that began before the shift only counts from the shift start (handover from the previous shift)', () => {
  const w = shiftWindow('2026-10-24', DAY, TZ)
  const r = classifyOperator({
    window: w, now: END_OF_DAY,
    logs: [{ start: at('2026-10-24', '06:00'), end: at('2026-10-24', '10:30'), activity: 'CYCLE' }],
    breaks: [],
  })
  expect(hours(r.workMs)).toBe(2)
})

// ── Machine ──────────────────────────────────────────────────────────────────

test('a 3 hour cycle is cut across the hour rows with no loss', () => {
  const w = shiftWindow('2026-10-24', DAY, TZ)
  const r = classifyMachine({
    window: w, now: END_OF_DAY, downtimes: [], breaks: [], noOperator: [],
    logs: [{ start: at('2026-10-24', '09:00'), end: at('2026-10-24', '12:00'), activity: 'CYCLE', operatorId: 'a' }],
  })
  expect(hours(r.runningMs)).toBe(3)
  const slots = hourSlots(w, w.scheduledBreak)
  const perSlot = slots.map(s => r.segments.filter(x => x.layer === 'RUNNING').reduce((n, x) => {
    const start = Math.max(x.start, s.start), end = Math.min(x.end, s.end)
    return n + Math.max(0, end - start)
  }, 0))
  expect(perSlot.reduce((a, b) => a + b, 0)).toBe(3 * 60 * MIN)
  expect(perSlot[0]).toBe(30 * MIN)   // 09:00–09:30 of the 08:30–09:30 row
  expect(perSlot[1]).toBe(60 * MIN)
  expect(perSlot[2]).toBe(60 * MIN)
  expect(perSlot[3]).toBe(30 * MIN)   // 11:30–12:00 → the 11:30–12:30 row
})

test('machine running through lunch is counted as running, and the through-break time is reported', () => {
  const w = shiftWindow('2026-10-24', DAY, TZ)
  const r = classifyMachine({
    window: w, now: END_OF_DAY, downtimes: [], noOperator: [],
    breaks: [{ start: at('2026-10-24', '12:30'), end: at('2026-10-24', '13:30'), type: 'LUNCH', machineRunning: true }],
    logs: [{ start: at('2026-10-24', '11:00'), end: at('2026-10-24', '15:00'), activity: 'CYCLE', operatorId: 'a' }],
  })
  expect(hours(r.runningMs)).toBe(4)
  expect(hours(r.throughBreakMs)).toBe(1)
})

test('machine stopped for lunch is STOPPED with the reason, not idle', () => {
  const w = shiftWindow('2026-10-24', DAY, TZ)
  const r = classifyMachine({
    window: w, now: END_OF_DAY, downtimes: [], noOperator: [],
    breaks: [{ start: at('2026-10-24', '12:30'), end: at('2026-10-24', '13:30'), type: 'LUNCH', machineRunning: false, stopReason: 'LUNCH_BREAK' }],
    logs: [{ start: at('2026-10-24', '09:00'), end: at('2026-10-24', '12:30'), activity: 'CYCLE', operatorId: 'a' }],
  })
  expect(hours(r.stoppedMs)).toBe(1)
  expect(r.byStopReason.get('LUNCH_BREAK')).toBe(60 * MIN)
  expect(r.scheduledBreakMs).toBe(0)   // the logged stop took the scheduled hour
})

test('unlogged scheduled break shows as SCHEDULED_BREAK, never as idle', () => {
  const w = shiftWindow('2026-10-24', DAY, TZ)
  const r = classifyMachine({ window: w, now: END_OF_DAY, logs: [], downtimes: [], breaks: [], noOperator: [] })
  expect(hours(r.scheduledBreakMs)).toBe(1)
  expect(hours(r.idleMs)).toBe(11)
})

test('handover with a gap: the gap is NO_OPERATOR on the machine, and the two operators never overlap', () => {
  const w = shiftWindow('2026-10-24', DAY, TZ)
  const gaps = noOperatorGaps(w, [
    { endedAt: null, startedAt: at('2026-10-24', '09:45') },
    { endedAt: at('2026-10-24', '14:30'), startedAt: at('2026-10-24', '14:42') },
  ])
  expect(gaps).toEqual([
    { start: at('2026-10-24', '08:30'), end: at('2026-10-24', '09:45') },
    { start: at('2026-10-24', '14:30'), end: at('2026-10-24', '14:42') },
  ])
  const r = classifyMachine({
    window: w, now: END_OF_DAY, downtimes: [], breaks: [], noOperator: gaps,
    logs: [
      { start: at('2026-10-24', '09:45'), end: at('2026-10-24', '14:30'), activity: 'CYCLE', operatorId: 'a' },
      { start: at('2026-10-24', '14:42'), end: at('2026-10-24', '20:30'), activity: 'CYCLE', operatorId: 'b' },
    ],
  })
  expect(r.noOperatorMs).toBe(87 * MIN)
  expect(r.overlapMs).toBe(0)
  expect(r.runningMs + r.stoppedMs + r.noOperatorMs + r.scheduledBreakMs + r.idleMs).toBe(r.windowMs)
})

test('a downtime beats an operator timer left open on the same stretch', () => {
  const w = shiftWindow('2026-10-24', DAY, TZ)
  const r = classifyMachine({
    window: w, now: END_OF_DAY, breaks: [], noOperator: [],
    downtimes: [{ start: at('2026-10-24', '10:00'), end: at('2026-10-24', '11:00'), reason: 'BREAKDOWN' }],
    logs: [{ start: at('2026-10-24', '09:00'), end: at('2026-10-24', '12:00'), activity: 'CYCLE', operatorId: 'a' }],
  })
  // the timer is the stronger layer: it is what the operator really booked — the downtime only fills unbooked time
  expect(hours(r.runningMs)).toBe(3)
  expect(r.stoppedMs).toBe(0)
})
