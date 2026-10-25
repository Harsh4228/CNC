// Run: bun test   (from apps/api) — the paper-form rows of the operator and machine reports (no database)
import { test, expect } from 'bun:test'
import { MIN, zonedToUtc, shiftWindow, hourSlots, classifyOperator, classifyMachine, noOperatorGaps } from '../src/modules/reports/shiftTime'
import { operatorFormRows, operatorFormTotals, machineFormRows, machineFormTotals, type FormLogInfo } from '../src/modules/reports/shiftForms'

const TZ = 'Asia/Kolkata'
const DAY = { startTime: '08:30', endTime: '20:30', breakStart: '12:30', breakEnd: '13:30' }
const at = (time: string, date = '2026-10-24') => zonedToUtc(date, time, TZ)
const win = shiftWindow('2026-10-24', DAY, TZ)
const slots = hourSlots(win, win.scheduledBreak)
const NOW = at('09:00', '2026-10-25')

const info = new Map<string, FormLogInfo>([
  ['l1', { partNumber: 'PI-1729', batchNo: 'PL-26-00001', setup: '2nd', plannedCycleMin: 20 }],
  ['l2', { partNumber: 'PI-1800', batchNo: 'PL-26-00002', setup: '1st', plannedCycleMin: 30 }],
])

const operatorRows = (logs: { id: string; from: string; to: string; activity: string }[], extra: Partial<Parameters<typeof classifyOperator>[0]> = {}, pieces: { at: string; status: string; rejectReason?: string | null }[] = [], downs: { from: string; to: string }[] = []) => {
  const c = classifyOperator({
    window: win, now: NOW, breaks: [],
    logs: logs.map(l => ({ start: at(l.from), end: at(l.to), activity: l.activity, meta: l.id })), ...extra,
  })
  return operatorFormRows({
    slots, segments: c.segments, effEnd: Math.min(win.end, NOW), logInfo: info,
    pieces: pieces.map(p => ({ at: at(p.at), status: p.status, rejectReason: p.rejectReason ?? null })),
    downs: downs.map(d => ({ start: at(d.from), end: at(d.to) })),
  })
}

test('the day shift has 12 hour rows and the lunch hour is the break row', () => {
  const rows = operatorRows([])
  expect(rows.length).toBe(12)
  expect(rows.filter(r => r.isBreak).length).toBe(1)
  expect(rows[4].isBreak).toBe(true)
  expect(rows.every(r => r.ok)).toBe(true)
})

test('a full hour of work is split into the form columns and adds up to 60', () => {
  // the first row of the sample sheet: 10 tool change + 10 loading + 30 machine + 10 measurement
  const rows = operatorRows([
    { id: 'l1', from: '08:30', to: '08:40', activity: 'TOOL_CHANGE' },
    { id: 'l1', from: '08:40', to: '08:50', activity: 'LOADING' },
    { id: 'l1', from: '08:50', to: '09:20', activity: 'CYCLE' },
    { id: 'l1', from: '09:20', to: '09:30', activity: 'INSPECTION' },
  ], {}, [{ at: '09:20', status: 'OK' }])
  const r = rows[0]
  expect(r).toMatchObject({ toolChangeMin: 10, loadingMin: 10, machineMin: 30, measurementMin: 10, settingMin: 0, notBookedMin: 0, actualQty: 1, ok: true })
  expect(r.partNumber).toBe('PI-1729')
  expect(r.batchNo).toBe('PL-26-00001')
  expect(r.setup).toBe('2nd')
  expect(r.proTimeMin).toBe(20)
  expect(r.targetQtyHr).toBe(3)
})

test('setup and first piece go to the part & tools setting column, deburring to other work', () => {
  const rows = operatorRows([
    { id: 'l2', from: '11:30', to: '11:55', activity: 'SETUP' },
    { id: 'l2', from: '11:55', to: '12:00', activity: 'FIRST_PIECE' },
    { id: 'l2', from: '12:00', to: '12:10', activity: 'DEBURRING' },
    { id: 'l2', from: '12:10', to: '12:30', activity: 'UNLOADING' },
  ])
  const r = rows[3]
  expect(r).toMatchObject({ settingMin: 30, otherWorkMin: 10, loadingMin: 20, ok: true })
})

test('a machine stop during unbooked time is the PTO total, not unbooked; a stop under a running timer is not counted twice', () => {
  const rows = operatorRows(
    [{ id: 'l1', from: '09:30', to: '09:50', activity: 'CYCLE' }],
    {}, [], [{ from: '09:40', to: '10:10' }],
  )
  const r = rows[1]   // 09:30-10:30
  expect(r.machineMin).toBe(20)
  expect(r.ptoMin).toBe(20)        // 09:50–10:10, the 09:40–09:50 stretch is under the timer
  expect(r.notBookedMin).toBe(20)  // 10:10–10:30
  expect(r.ok).toBe(true)
})

test('late start: the minutes before the operator arrived are "not present", not unbooked', () => {
  const rows = operatorRows([{ id: 'l1', from: '09:45', to: '10:30', activity: 'CYCLE' }], { arrivedAt: at('09:45') })
  expect(rows[0].notPresentMin).toBe(60)
  expect(rows[1].notPresentMin).toBe(15)
  expect(rows[1].machineMin).toBe(45)
  expect(rows.every(r => r.ok)).toBe(true)
})

test('lunch taken: a recorded break fills the lunch row; the totals add the hours', () => {
  const rows = operatorRows(
    [{ id: 'l1', from: '08:30', to: '12:30', activity: 'CYCLE' }, { id: 'l1', from: '13:30', to: '14:30', activity: 'CYCLE' }],
    { breaks: [{ start: at('12:30'), end: at('13:30'), type: 'LUNCH', machineRunning: false }] },
  )
  expect(rows[4].breakMin).toBe(60)
  const t = operatorFormTotals(rows)
  expect(t.machineMin).toBe(300)
  expect(t.breakMin).toBe(60)
  expect(t.totalMin).toBe(rows.reduce((n, r) => n + r.countedMin, 0))
})

test('rejects with a tool or insert reason go to the tool & insert column', () => {
  const rows = operatorRows([{ id: 'l1', from: '09:30', to: '10:30', activity: 'CYCLE' }], {}, [
    { at: '10:00', status: 'REJECTED', rejectReason: 'TOOL_WEAR' },
    { at: '10:10', status: 'REJECTED', rejectReason: 'DIMENSION' },
    { at: '10:20', status: 'OK' },
  ])
  expect(rows[1]).toMatchObject({ partRejQty: 1, toolRejQty: 1, actualQty: 1 })
})

test('a long cycle is shown in the hours it ran, with no pieces until it is finished', () => {
  const rows = operatorRows([{ id: 'l2', from: '09:00', to: '12:00', activity: 'CYCLE' }], {}, [{ at: '12:00', status: 'OK' }])
  expect(rows.slice(0, 4).map(r => r.machineMin)).toEqual([30, 60, 60, 30])
  expect(rows[0].actualQty).toBe(0)
  expect(rows[3].actualQty).toBe(1)
  expect(rows[1].targetQtyHr).toBe(2)   // 30 min per piece
  expect(rows.every(r => r.ok)).toBe(true)
})

test('night shift rows run 20:30 → 08:30 across midnight and the break row is 00:30–01:30', () => {
  const night = shiftWindow('2026-10-24', { startTime: '20:30', endTime: '08:30', breakStart: '00:30', breakEnd: '01:30' }, TZ)
  const ns = hourSlots(night, night.scheduledBreak)
  expect(ns.length).toBe(12)
  const c = classifyOperator({ window: night, now: at('12:00', '2026-10-25'), breaks: [], logs: [{ start: at('21:00'), end: at('23:30'), activity: 'CYCLE', meta: 'l1' }] })
  const rows = operatorFormRows({ slots: ns, segments: c.segments, effEnd: night.end, logInfo: info, pieces: [], downs: [] })
  expect(rows.filter(r => r.isBreak).length).toBe(1)
  expect(new Date(rows.find(r => r.isBreak)!.start).toISOString()).toBe(new Date(at('00:30', '2026-10-25')).toISOString())
  expect(rows.every(r => r.ok)).toBe(true)
})

test('a shift still running only counts the hours that have started, the last one cut at now', () => {
  const now = at('10:15')
  const c = classifyOperator({ window: win, now, breaks: [], logs: [{ start: at('09:30'), end: null, activity: 'CYCLE', meta: 'l1' }] })
  const rows = operatorFormRows({ slots, segments: c.segments, effEnd: Math.min(win.end, now), logInfo: info, pieces: [], downs: [] })
  expect(rows.length).toBe(2)
  expect(rows[1].countedMin).toBe(45)
  expect(rows[1].machineMin).toBe(45)
  expect(rows.every(r => r.ok)).toBe(true)
})

// ── Machine form ─────────────────────────────────────────────────────────────

const machineRows = (a: { logs?: { from: string; to: string }[]; downs?: { from: string; to: string; reason: string }[]; noOp?: { from: string; to: string }[]; breaks?: { from: string; to: string; running: boolean; reason?: string }[] }) => {
  const c = classifyMachine({
    window: win, now: NOW,
    logs: (a.logs ?? []).map(l => ({ start: at(l.from), end: at(l.to), activity: 'CYCLE', operatorId: 'a' })),
    downtimes: (a.downs ?? []).map(d => ({ start: at(d.from), end: at(d.to), reason: d.reason })),
    breaks: (a.breaks ?? []).map(b => ({ start: at(b.from), end: at(b.to), type: 'LUNCH', machineRunning: b.running, stopReason: b.reason ?? null })),
    noOperator: (a.noOp ?? []).map(n => ({ start: at(n.from), end: at(n.to) })),
  })
  return machineFormRows({ slots, segments: c.segments, effEnd: Math.min(win.end, NOW), remarkOf: () => '' })
}

test('stops go to their own columns by reason, other reasons to other machine time, and the paper total is their sum', () => {
  const rows = machineRows({
    downs: [
      { from: '09:30', to: '09:40', reason: 'AIR_FAULT' },
      { from: '09:40', to: '09:55', reason: 'SCRAP_REMOVE' },
      { from: '09:55', to: '10:05', reason: 'NO_MATERIAL' },
      { from: '10:05', to: '10:10', reason: 'NO_LOAD' },
      { from: '10:10', to: '10:15', reason: 'CUTTING_OIL' },
      { from: '10:15', to: '10:20', reason: 'POWER_CUT' },
      { from: '10:20', to: '10:25', reason: 'BREAKDOWN' },
    ],
  })
  const r = rows[1]
  expect(r).toMatchObject({ airFaultMin: 10, scrapRemoveMin: 15, otherMin: 10, noLoadMin: 5, cuttingOilMin: 5, powerCutMin: 5, breakdownMin: 5, totalMin: 55, notRecordedMin: 5, ok: true })
})

test('no operator comes from handover gaps and from the no-operator stop reason', () => {
  const gaps = noOperatorGaps({ start: win.start, end: Math.min(win.end, NOW) }, [{ endedAt: null, startedAt: at('09:45') }])
  const c = classifyMachine({ window: win, now: NOW, logs: [], downtimes: [{ start: at('10:00'), end: at('10:20'), reason: 'NO_OPERATOR' }], breaks: [], noOperator: gaps })
  const rows = machineFormRows({ slots, segments: c.segments, effEnd: Math.min(win.end, NOW), remarkOf: () => '' })
  expect(rows[0].noOperatorMin).toBe(60)
  // 09:30–10:30 row: the gap until 09:45 (15 min) plus the recorded no-operator stop 10:00–10:20 (20 min)
  expect(rows[1].noOperatorMin).toBe(35)
  expect(rows[1].ok).toBe(true)
})

test('the lunch row is not a loss: a machine stopped for lunch shows as break, not as other machine time', () => {
  const rows = machineRows({ breaks: [{ from: '12:30', to: '13:30', running: false, reason: 'LUNCH_BREAK' }] })
  const lunch = rows[4]
  expect(lunch.isBreak).toBe(true)
  expect(lunch.breakMin).toBe(60)
  expect(lunch.otherMin).toBe(0)
  expect(lunch.totalMin).toBe(0)
})

test('a stop for tea outside the lunch hour is other machine time', () => {
  const rows = machineRows({ breaks: [{ from: '15:00', to: '15:15', running: false, reason: 'OTHER' }] })
  expect(rows[6].otherMin).toBe(15)
})

test('every machine row adds up to its hour, and the totals add the rows', () => {
  const rows = machineRows({
    logs: [{ from: '08:30', to: '12:30' }, { from: '13:30', to: '16:00' }],
    downs: [{ from: '16:10', to: '16:40', reason: 'BREAKDOWN' }],
    noOp: [{ from: '19:00', to: '19:20' }],
  })
  expect(rows.every(r => r.ok)).toBe(true)
  const t = machineFormTotals(rows)
  expect(t.breakdownMin).toBe(30)
  expect(t.noOperatorMin).toBe(20)
  expect(t.runningMin).toBe(4 * 60 + 150)
  expect(t.totalMin).toBe(50)
})
