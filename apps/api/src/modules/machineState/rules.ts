// Machine connection, the pure rules (no database): turning a connector report into state changes, splitting the
// recorded states over a time window (spindle-on time in OEE), and comparing the machine's part counter with the
// pieces the operators recorded on the tablet. Kept free of I/O so every rule has a unit test
// (tests/machineConnection.test.ts). The database side is machineConnect.service.ts; the design is in
// docs/machine-rules.md.
import type { MachineSignalState } from '@/db/schema'

export const SIGNAL_STATES = ['RUNNING', 'IDLE', 'ALARM', 'OFF'] as const satisfies readonly MachineSignalState[]

/** What the machine is doing right now (its open state row) */
export interface OpenState {
  state: MachineSignalState
  startedAt: Date
  spindleOn: boolean
  alarmCode: string | null
  partCountStart: number | null
}

/** One report from the connector: the state now, plus what the controller shows */
export interface SignalReport {
  state: MachineSignalState
  at: Date
  spindleOn: boolean
  alarmCode: string | null
  alarmText: string | null
  partCount: number | null
}

/**
 * Same state, same spindle flag and same alarm = nothing new (a heartbeat). Anything else starts a new state row,
 * because each of them changes a report: spindle-on minutes, the alarm on the ticket, the stop that needs a reason.
 */
export const isNewState = (open: OpenState | null, r: SignalReport): boolean =>
  !open || open.state !== r.state || open.spindleOn !== r.spindleOn || (r.state === 'ALARM' && (open.alarmCode ?? null) !== (r.alarmCode ?? null))

/**
 * A report older than the open state is ignored (a connector re-sending after a network drop must not rewrite
 * history). A report up to 2 minutes in the future is clamped to now (controller clocks drift); further ahead is refused.
 */
export const MAX_CLOCK_AHEAD_MS = 2 * 60_000
export const reportTime = (reportedAt: Date | undefined, now: Date): Date | 'too_far_ahead' => {
  if (!reportedAt) return now
  if (reportedAt.getTime() - now.getTime() > MAX_CLOCK_AHEAD_MS) return 'too_far_ahead'
  return reportedAt.getTime() > now.getTime() ? now : reportedAt
}

// ── Time in each state over a window ─────────────────────────────────────────

export interface StateSpan {
  state: MachineSignalState
  startedAt: Date
  /** null = still open: counts up to `now` */
  endedAt: Date | null
  spindleOn: boolean
}

export interface StateMinutes {
  runningMin: number
  idleMin: number
  alarmMin: number
  offMin: number
  /** Minutes with the spindle turning (any state; normally RUNNING) */
  spindleMin: number
  /** Minutes covered by any report — the rest of the window the machine said nothing (connector off / offline) */
  reportedMin: number
}

/** How many minutes of [from, to] fall in each state. Spans outside the window are cut to it. */
export const minutesInWindow = (spans: StateSpan[], from: Date, to: Date, now: Date = new Date()): StateMinutes => {
  const out: StateMinutes = { runningMin: 0, idleMin: 0, alarmMin: 0, offMin: 0, spindleMin: 0, reportedMin: 0 }
  const lo = from.getTime()
  const hi = Math.min(to.getTime(), now.getTime())
  for (const s of spans) {
    const a = Math.max(lo, s.startedAt.getTime())
    const b = Math.min(hi, (s.endedAt ?? now).getTime())
    if (b <= a) continue
    const min = (b - a) / 60_000
    out.reportedMin += min
    if (s.spindleOn) out.spindleMin += min
    if (s.state === 'RUNNING') out.runningMin += min
    else if (s.state === 'IDLE') out.idleMin += min
    else if (s.state === 'ALARM') out.alarmMin += min
    else out.offMin += min
  }
  return out
}

// ── Part counter vs tablet ───────────────────────────────────────────────────

/**
 * Pieces the controller counted in a window, from its counter readings in time order. The counter only goes up;
 * a drop means somebody reset it, so counting starts again from the new value (the drop is not negative pieces).
 */
export const partsCounted = (readings: number[]): number => {
  let total = 0
  for (let i = 1; i < readings.length; i++) {
    const step = readings[i] - readings[i - 1]
    total += step >= 0 ? step : readings[i]
  }
  return total
}

export type CountMatch = 'MATCH' | 'MACHINE_MORE' | 'TABLET_MORE' | 'NO_MACHINE_DATA'

/**
 * The machine counted `machine` pieces, the operators recorded `tablet` (good + rejected). A difference of up to
 * `tolerance` pieces is a match (a piece in the machine at the moment the window closes).
 */
export const compareCounts = (machine: number | null, tablet: number, tolerance = 1): { result: CountMatch; difference: number } => {
  if (machine === null) return { result: 'NO_MACHINE_DATA', difference: 0 }
  const difference = machine - tablet
  if (Math.abs(difference) <= tolerance) return { result: 'MATCH', difference }
  return { result: difference > 0 ? 'MACHINE_MORE' : 'TABLET_MORE', difference }
}

// ── When to act ──────────────────────────────────────────────────────────────

/** Company settings of the machine connection (Admin → Settings), in minutes */
export interface ConnectionSettings {
  /** A machine stopped (IDLE / ALARM) this long with no reason recorded → downtime "Reason not given" + ask the operator */
  stopWithoutReasonMin: number
  /** A machine in ALARM this long → breakdown ticket */
  alarmTicketMin: number
  /** No report for this long → the machine shows "Not reporting" */
  offlineAfterMin: number
}
export const DEFAULT_CONNECTION_SETTINGS: ConnectionSettings = { stopWithoutReasonMin: 5, alarmTicketMin: 10, offlineAfterMin: 5 }

const STOPPED: MachineSignalState[] = ['IDLE', 'ALARM']

/** The open state is a stop that has lasted long enough to need a reason. */
export const needsStopReason = (open: Pick<OpenState, 'state' | 'startedAt'>, now: Date, s: ConnectionSettings): boolean =>
  STOPPED.includes(open.state) && now.getTime() - open.startedAt.getTime() >= s.stopWithoutReasonMin * 60_000

/** The open state is an alarm that has lasted long enough to raise a ticket. */
export const needsAlarmTicket = (open: Pick<OpenState, 'state' | 'startedAt'>, now: Date, s: ConnectionSettings): boolean =>
  open.state === 'ALARM' && now.getTime() - open.startedAt.getTime() >= s.alarmTicketMin * 60_000

/** Text of the automatic breakdown ticket */
export const alarmTicketText = (machineCode: string, alarmCode: string | null, alarmText: string | null, minutes: number) => {
  const what = [alarmCode, alarmText].filter(Boolean).join(' — ') || 'no alarm text from the controller'
  return `Machine ${machineCode} has been in alarm for ${Math.round(minutes)} min (${what}). Raised automatically from the machine connection.`
}

/**
 * One reading of the SpindleIQ Connector (modules/machineConnect) as a state report: STOPPED counts as idle (the
 * machine is on but not cutting), OFFLINE as off; the spindle is on while it turns. The connector sends the alarm as
 * one text ("EX1001 Spindle overload"): a leading code is split off when there is one.
 */
export const fromReading = (r: {
  at: Date; state: 'RUNNING' | 'IDLE' | 'STOPPED' | 'ALARM' | 'OFFLINE'; partCount?: number | null; spindleRpm?: number | null; alarm?: string | null
}): SignalReport => {
  const state: MachineSignalState = r.state === 'STOPPED' ? 'IDLE' : r.state === 'OFFLINE' ? 'OFF' : r.state
  const alarm = state === 'ALARM' ? (r.alarm ?? '').trim() : ''
  const m = /^([A-Z]{0,4}\d{2,6})\b[\s:—-]*(.*)$/.exec(alarm)
  return {
    state, at: r.at, spindleOn: state === 'RUNNING' && (r.spindleRpm ?? 0) > 0,
    alarmCode: m ? m[1].slice(0, 50) : null, alarmText: (m ? m[2] : alarm).slice(0, 255) || null,
    partCount: r.partCount ?? null,
  }
}
