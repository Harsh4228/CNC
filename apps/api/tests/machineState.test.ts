// Run: bun test tests/machineState.test.ts   (from apps/api)
// Machine connection rules (docs/machine-rules.md) with shop numbers: when a report is a new state, minutes
// per state in a shift, spindle-on time in OEE, the part counter vs the tablet, and when a stop needs a reason or
// an alarm raises a ticket. No database: the pure modules only.
import { test, expect, describe } from 'bun:test'
import {
  isNewState, reportTime, minutesInWindow, partsCounted, compareCounts, needsStopReason, needsAlarmTicket,
  alarmTicketText, fromReading, DEFAULT_CONNECTION_SETTINGS, MAX_CLOCK_AHEAD_MS, type OpenState, type SignalReport, type StateSpan,
} from '../src/modules/machineState/rules'
import { oeeFactors, measuredRun } from '../src/modules/reports/oeeFactors'
import { connectionSettingsBody, stopReasonBody } from '../src/modules/machineState/machineState.validation'

const T = (hhmm: string) => new Date(`2026-11-24T${hhmm}:00`)
const open = (over: Partial<OpenState> = {}): OpenState =>
  ({ state: 'RUNNING', startedAt: T('08:30'), spindleOn: true, alarmCode: null, partCountStart: 100, ...over })
const report = (over: Partial<SignalReport> = {}): SignalReport =>
  ({ state: 'RUNNING', at: T('09:00'), spindleOn: true, alarmCode: null, alarmText: null, partCount: 104, ...over })
const span = (state: StateSpan['state'], a: string, b: string | null, spindleOn = state === 'RUNNING'): StateSpan =>
  ({ state, startedAt: T(a), endedAt: b ? T(b) : null, spindleOn })

describe('a report is a new state only when something changed', () => {
  test('first report of a machine', () => expect(isNewState(null, report())).toBe(true))
  test('same state, same spindle: a heartbeat', () => expect(isNewState(open(), report())).toBe(false))
  test('running → idle', () => expect(isNewState(open(), report({ state: 'IDLE', spindleOn: false }))).toBe(true))
  test('spindle stops while the cycle is still on (tool change): new row, spindle time changes', () => {
    expect(isNewState(open(), report({ spindleOn: false }))).toBe(true)
  })
  test('one alarm turning into another is a new row', () => {
    expect(isNewState(open({ state: 'ALARM', alarmCode: 'EX1001' }), report({ state: 'ALARM', alarmCode: 'EX1002' }))).toBe(true)
    expect(isNewState(open({ state: 'ALARM', alarmCode: 'EX1001', spindleOn: false }), report({ state: 'ALARM', alarmCode: 'EX1001', spindleOn: false }))).toBe(false)
  })
})

describe('report time', () => {
  const now = T('10:00')
  test('no time sent: now', () => expect(reportTime(undefined, now)).toEqual(now))
  test('a buffered report keeps its real time', () => expect(reportTime(T('09:42'), now)).toEqual(T('09:42')))
  test('a controller clock a minute fast is clamped to now', () => expect(reportTime(new Date(now.getTime() + 60_000), now)).toEqual(now))
  test('a clock far ahead is refused', () => expect(reportTime(new Date(now.getTime() + MAX_CLOCK_AHEAD_MS + 1000), now)).toBe('too_far_ahead'))
})

describe('minutes per state in a window', () => {
  // Day shift 08:30–20:30: ran 08:30–12:30, lunch idle 12:30–13:30, alarm 13:30–14:00, ran 14:00–20:30
  const day = [span('RUNNING', '08:30', '12:30'), span('IDLE', '12:30', '13:30'), span('ALARM', '13:30', '14:00'), span('RUNNING', '14:00', '20:30')]
  test('the whole shift', () => {
    const m = minutesInWindow(day, T('08:30'), T('20:30'), T('23:00'))
    expect(m.runningMin).toBe(630)
    expect(m.idleMin).toBe(60)
    expect(m.alarmMin).toBe(30)
    expect(m.spindleMin).toBe(630)
    expect(m.reportedMin).toBe(720)
  })
  test('a window cuts the spans at its edges', () => {
    const m = minutesInWindow(day, T('12:00'), T('14:30'), T('23:00'))
    expect(m).toMatchObject({ runningMin: 60, idleMin: 60, alarmMin: 30 })
  })
  test('the open state counts up to now, not to the end of the window', () => {
    const m = minutesInWindow([span('RUNNING', '08:30', null)], T('08:30'), T('20:30'), T('10:00'))
    expect(m.runningMin).toBe(90)
  })
  test('no reports: nothing reported', () => expect(minutesInWindow([], T('08:30'), T('20:30')).reportedMin).toBe(0))
})

describe('OEE with the machine\'s own run time', () => {
  // 12 h shift = 720 min; operator logged 60 min downtime; 300 pieces × 2 min cycle; 6 rejects
  const base = { plannedMin: 720, downMin: 60, idealMin: 600, good: 294, reject: 6, withoutCycle: 0 }
  test('not connected: run time = planned − logged downtime (as before)', () => {
    const f = oeeFactors(base)
    expect(f.runMin).toBe(660)
    expect(f.availability).toBe(91.7)
    expect(f.measured).toBe(false)
  })
  test('connected: the machine says the spindle turned 540 min — idle nobody logged lowers availability', () => {
    const f = oeeFactors({ ...base, measuredRunMin: 540 })
    expect(f.runMin).toBe(540)
    expect(f.availability).toBe(75)
    // 600 ideal min in 540 run min is more than possible: performance is capped at 100
    expect(f.performance).toBe(100)
    expect(f.quality).toBe(98)
    expect(f.oee).toBe(73.5)
    expect(f.measured).toBe(true)
  })
  test('measured run time never exceeds the planned time', () => {
    expect(oeeFactors({ ...base, measuredRunMin: 900 }).runMin).toBe(720)
  })
  test('spindle minutes are preferred; running minutes when the controller sends no spindle flag', () => {
    expect(measuredRun({ runningMin: 600, spindleMin: 540, reportedMin: 720 })).toBe(540)
    expect(measuredRun({ runningMin: 600, spindleMin: 0, reportedMin: 720 })).toBe(600)
    expect(measuredRun({ runningMin: 0, spindleMin: 0, reportedMin: 0 })).toBeNull()
    expect(measuredRun(undefined)).toBeNull()
  })
})

describe('part counter vs tablet', () => {
  test('counter readings in order', () => expect(partsCounted([100, 104, 110, 125])).toBe(25))
  test('a reset to 0 midway does not give negative pieces', () => expect(partsCounted([480, 500, 0, 12])).toBe(32))
  test('one reading: nothing counted yet', () => expect(partsCounted([500])).toBe(0))
  test('a difference of one piece (the one in the machine) is a match', () => {
    expect(compareCounts(25, 24)).toEqual({ result: 'MATCH', difference: 1 })
  })
  test('machine counted 3 more than the tablet: pieces not recorded', () => {
    expect(compareCounts(28, 25)).toEqual({ result: 'MACHINE_MORE', difference: 3 })
  })
  test('tablet has more than the machine made', () => expect(compareCounts(20, 25)).toEqual({ result: 'TABLET_MORE', difference: -5 }))
  test('no counter data: nothing to compare', () => expect(compareCounts(null, 25).result).toBe('NO_MACHINE_DATA'))
})

describe('when to act on a stop', () => {
  const s = DEFAULT_CONNECTION_SETTINGS
  test('defaults: 5 min stopped needs a reason, 10 min in alarm raises a ticket', () => {
    expect(s).toEqual({ stopWithoutReasonMin: 5, alarmTicketMin: 10, offlineAfterMin: 5 })
  })
  test('idle 4 min: not yet; 5 min: ask', () => {
    expect(needsStopReason({ state: 'IDLE', startedAt: T('10:00') }, T('10:04'), s)).toBe(false)
    expect(needsStopReason({ state: 'IDLE', startedAt: T('10:00') }, T('10:05'), s)).toBe(true)
  })
  test('a running or switched-off machine never needs a stop reason', () => {
    expect(needsStopReason({ state: 'RUNNING', startedAt: T('08:00') }, T('10:00'), s)).toBe(false)
    expect(needsStopReason({ state: 'OFF', startedAt: T('08:00') }, T('10:00'), s)).toBe(false)
  })
  test('alarm 9 min: no ticket; 10 min: ticket', () => {
    expect(needsAlarmTicket({ state: 'ALARM', startedAt: T('10:00') }, T('10:09'), s)).toBe(false)
    expect(needsAlarmTicket({ state: 'ALARM', startedAt: T('10:00') }, T('10:10'), s)).toBe(true)
    expect(needsAlarmTicket({ state: 'IDLE', startedAt: T('10:00') }, T('11:00'), s)).toBe(false)
  })
  test('the ticket says which machine, how long and the alarm', () => {
    expect(alarmTicketText('VMC-001', 'EX1001', 'Spindle overload', 12.4))
      .toBe('Machine VMC-001 has been in alarm for 12 min (EX1001 — Spindle overload). Raised automatically from the machine connection.')
    expect(alarmTicketText('LAT-001', null, null, 10)).toContain('no alarm text from the controller')
  })
})

describe('input checks', () => {
  test('a SpindleIQ Connector reading becomes a state report', () => {
    const at = new Date('2026-11-24T10:00:00Z')
    expect(fromReading({ at, state: 'RUNNING', spindleRpm: 2400, partCount: 41 })).toEqual({ state: 'RUNNING', at, spindleOn: true, alarmCode: null, alarmText: null, partCount: 41 })
    expect(fromReading({ at, state: 'RUNNING', spindleRpm: 0 }).spindleOn).toBe(false)
    expect(fromReading({ at, state: 'STOPPED' }).state).toBe('IDLE')
    expect(fromReading({ at, state: 'OFFLINE' }).state).toBe('OFF')
    const alarm = fromReading({ at, state: 'ALARM', alarm: 'EX1001 Spindle overload' })
    expect([alarm.alarmCode, alarm.alarmText]).toEqual(['EX1001', 'Spindle overload'])
    expect(fromReading({ at, state: 'ALARM', alarm: 'Door open' }).alarmCode).toBeNull()
    // Alarm text only while in alarm
    expect(fromReading({ at, state: 'IDLE', alarm: 'old text' }).alarmText).toBeNull()
  })
  test('the operator must pick a real reason', () => {
    expect(stopReasonBody.safeParse({ reason: 'NO_MATERIAL' }).success).toBe(true)
    expect(stopReasonBody.safeParse({ reason: 'NOT_GIVEN' }).success).toBe(false)
  })
  test('limits are whole minutes within reason', () => {
    expect(connectionSettingsBody.safeParse({ stopWithoutReasonMin: 5, alarmTicketMin: 10, offlineAfterMin: 5 }).success).toBe(true)
    expect(connectionSettingsBody.safeParse({ stopWithoutReasonMin: 0, alarmTicketMin: 10, offlineAfterMin: 5 }).success).toBe(false)
    expect(connectionSettingsBody.safeParse({ stopWithoutReasonMin: 5, alarmTicketMin: 10000, offlineAfterMin: 5 }).success).toBe(false)
  })
})
