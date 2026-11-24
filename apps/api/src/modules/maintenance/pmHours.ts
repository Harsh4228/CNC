// PM by running hours (feature #18): a schedule with basis RUNNING_HOURS is due after the machine has run
// frequencyHours since the PM was last done (or since the schedule was set up, when never done).
//
// Running time, best source first:
//   1. the machine's own report (machine connection): spindle-on minutes, else RUNNING minutes;
//   2. the tablet timers: CYCLE (machining) time logged on the machine.
// The pure arithmetic is pmHoursDue (unit-tested in tests/pmHours.test.ts).
import { and, eq, gte, inArray, isNotNull, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { jobTimeLogs } from '@/db/schema'
import { maybeTenant } from '@/platform/context'
import { statesInWindow } from '@/modules/machineConnect/machineConnect.service'
import { minutesInWindow, type StateSpan } from '@/modules/machineConnect/machineSignals'

export const PM_BASES = ['DAYS', 'RUNNING_HOURS'] as const
export type PmBasis = typeof PM_BASES[number]

/** Hours run since `since` and how far a running-hours PM is: due when ranHours ≥ every. */
export const pmHoursDue = (ranHours: number, everyHours: number) => {
  const ran = Math.max(0, ranHours)
  const left = everyHours - ran
  return {
    hoursRun: Math.round(ran * 10) / 10,
    hoursLeft: Math.round(Math.max(0, left) * 10) / 10,
    isOverdue: left <= 0,
    /** Within the last 10 % of the interval: shown like "due this week" */
    isDueSoon: left > 0 && left <= everyHours * 0.1,
    percentUsed: everyHours > 0 ? Math.min(100, Math.round((ran / everyHours) * 100)) : 0,
  }
}

/** Running hours of each machine since its own start moment, up to now. */
export const runningHoursSince = async (starts: { machineId: string; since: Date }[], now = new Date()) => {
  const out = new Map<string, { hours: number; source: 'MACHINE' | 'TABLET' }>()
  if (!starts.length) return out
  const ids = [...new Set(starts.map(s => s.machineId))]
  const earliest = new Date(Math.min(...starts.map(s => s.since.getTime())))
  const connected = maybeTenant()?.modules.has('machine_connect') ?? false

  if (connected) {
    // One read for all machines from the earliest start; each schedule then sums its own window from those rows
    const spans = await statesInWindow(ids, earliest, now)
    const byMachine = new Map<string, StateSpan[]>()
    for (const r of spans) byMachine.set(r.machineId, [...(byMachine.get(r.machineId) ?? []), r])
    for (const s of starts) {
      const key = s.machineId + s.since.getTime()
      if (out.has(key)) continue
      const m = minutesInWindow(byMachine.get(s.machineId) ?? [], s.since, now, now)
      if (m.reportedMin > 0) out.set(key, { hours: (m.spindleMin > 0 ? m.spindleMin : m.runningMin) / 60, source: 'MACHINE' })
    }
  }
  // Tablet timers: machining (CYCLE) time on each machine, summed per schedule window in one query
  const timers = await db.select({
    machineId: jobTimeLogs.machineId, startedAt: jobTimeLogs.startedAt,
    seconds: sql<string>`coalesce(${jobTimeLogs.durationSec}, extract(epoch from (now()::timestamp - ${jobTimeLogs.startedAt})))`,
  })
    .from(jobTimeLogs)
    .where(and(inArray(jobTimeLogs.machineId, ids), eq(jobTimeLogs.activity, 'CYCLE'), gte(jobTimeLogs.startedAt, earliest), isNotNull(jobTimeLogs.machineId)))
  for (const s of starts) {
    const key = s.machineId + s.since.getTime()
    if (out.has(key)) continue
    const sec = timers.filter(t => t.machineId === s.machineId && t.startedAt >= s.since).reduce((n, t) => n + Number(t.seconds), 0)
    out.set(key, { hours: sec / 3600, source: 'TABLET' })
  }
  return out
}

/** Running-hours status for a list of schedules (DAYS schedules are left out). */
export const withRunningHours = async <T extends { machineId: string; basis: string; frequencyHours: number | null; lastDoneAt: Date | null; createdFrom?: Date | null }>(rows: T[]) => {
  const hourly = rows.filter(r => r.basis === 'RUNNING_HOURS' && r.frequencyHours)
  const since = (r: T) => r.lastDoneAt ?? r.createdFrom ?? new Date(0)
  const ran = await runningHoursSince(hourly.map(r => ({ machineId: r.machineId, since: since(r) })))
  return rows.map(r => {
    if (r.basis !== 'RUNNING_HOURS' || !r.frequencyHours) return { ...r, hours: null }
    const h = ran.get(r.machineId + since(r).getTime())
    return { ...r, hours: { ...pmHoursDue(h?.hours ?? 0, r.frequencyHours), source: h?.source ?? 'TABLET', everyHours: r.frequencyHours } }
  })
}
