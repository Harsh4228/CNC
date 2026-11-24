// OEE arithmetic for one machine-day (or a sum of them), without any database — unit-tested in
// tests/machineConnection.test.ts. reports/oee.ts gathers the minutes and pieces and calls this.
import { round1 } from './reports.helpers'

export interface OeeInput {
  /** Shift hours × shifts per day, in minutes */
  plannedMin: number
  /** Downtime logged on the shop floor (pauses with a reason, breakdowns, stops without a reason) */
  downMin: number
  /** Pieces × routing cycle time, in minutes */
  idealMin: number
  good: number
  reject: number
  /** Pieces without a routing cycle time (performance cannot be worked out for them) */
  withoutCycle: number
  /**
   * Run time the machine itself reported (machine connection): spindle-on minutes, or running minutes when the
   * controller sends no spindle flag. null = not connected that day → run time is planned − logged downtime.
   */
  measuredRunMin?: number | null
}

export const oeeFactors = (i: OeeInput) => {
  const down = Math.min(i.downMin, i.plannedMin)
  // The machine's own clock beats a guess: idle nobody logged no longer counts as running
  const measured = i.measuredRunMin ?? null
  const runMin = measured !== null ? Math.min(Math.max(0, measured), i.plannedMin) : i.plannedMin - down
  const availability = i.plannedMin > 0 ? (runMin / i.plannedMin) * 100 : 0
  const produced = i.good + i.reject
  // No routing cycle time for any piece → performance unknown (shown as —, OEE left out)
  const performance = produced === 0 ? 0
    : i.idealMin === 0 && i.withoutCycle > 0 ? null
      : runMin > 0 ? Math.min(100, (i.idealMin / runMin) * 100) : 0
  const quality = produced > 0 ? (i.good / produced) * 100 : 100
  const oee = performance === null ? null : (availability * performance * quality) / 10000
  return {
    plannedMin: i.plannedMin, runMin, downMin: down, measured: measured !== null,
    availability: round1(availability), performance: performance === null ? null : round1(performance),
    quality: round1(quality), oee: oee === null ? null : round1(oee),
  }
}

/** Run time from the machine's report: spindle-on minutes when the controller sends the spindle flag. */
export const measuredRun = (m: { runningMin: number; spindleMin: number; reportedMin: number } | undefined): number | null =>
  !m || m.reportedMin <= 0 ? null : m.spindleMin > 0 ? m.spindleMin : m.runningMin
