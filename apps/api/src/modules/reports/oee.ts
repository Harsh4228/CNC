import { and, eq, gte, inArray, lte } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  pieceLogs, downtimeLogs, jobCards, machines, employees, routingOperations,
} from '@/db/schema'
import { maybeTenant } from '@/platform/context'
import { statesInWindow } from '@/modules/machineConnect/machineConnect.service'
import { minutesInWindow, type StateSpan } from '@/modules/machineConnect/machineSignals'
import { round1, pct } from './reports.helpers'
import { oeeFactors, measuredRun } from './oeeFactors'

const DAY_MS = 86_400_000
const DEFAULT_SHIFT_HOURS = 8
const DEFAULT_SHIFTS_PER_DAY = 1

/** Calendar day in the plant's (server) local time — same as the daily production report's slots. */
const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** 'YYYY-MM-DD' (or a Date parsed from one at UTC midnight) → local midnight of that day. */
const localStart = (d: Date | string) => {
  const [y, m, day] = (typeof d === 'string' ? d : d.toISOString()).slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, day)
}

// ── OEE ──────────────────────────────────────────────────────────────────────

/**
 * OEE per machine per day, from what was recorded on the shop floor:
 * - planned time = the machine's shift hours × shifts per day (master data; 8 h × 1 shift when blank)
 * - run time = what the machine itself reported (machine connection: spindle-on, else running minutes) on days it
 *   reported; otherwise planned − logged downtime
 * - availability = run time / planned
 * - performance = ideal time (pieces × routing cycle time) / run time — unlogged idle shows up here
 * - quality = good / (good + rejected), from the piece logs of that day
 * Only machine-days with production, downtime or machine reports are listed. The arithmetic is oeeFactors.ts.
 */
export const oeeReport = async (machineId?: string, dateFrom?: Date, dateTo?: Date) => {
  const from = localStart(dateFrom ?? new Date(Date.now() - 7 * DAY_MS))
  const to = new Date(localStart(dateTo ?? new Date()).getTime() + DAY_MS - 1)

  const machineRows = await db
    .select({ id: machines.id, code: machines.code, name: machines.name, hours: machines.shiftCapacityHours, shiftsPerDay: machines.shiftsPerDay })
    .from(machines)
    .where(machineId ? eq(machines.id, machineId) : eq(machines.isActive, true))
  const machineById = new Map(machineRows.map(m => [m.id, m]))
  const ids = machineRows.map(m => m.id)
  if (!ids.length) return emptyOee()

  // The machine's own report, only for companies with the machine connection
  const connected = maybeTenant()?.modules.has('machine_connect') ?? false
  const [prod, down, states] = await Promise.all([
    db
      .select({
        machineId: jobCards.machineId, loggedAt: pieceLogs.loggedAt, good: pieceLogs.goodQty, reject: pieceLogs.rejectQty,
        cycleMin: routingOperations.cycleTimeMin, operatorName: employees.name,
      })
      .from(pieceLogs)
      .innerJoin(jobCards, eq(pieceLogs.jobCardId, jobCards.id))
      .leftJoin(routingOperations, eq(jobCards.routingOperationId, routingOperations.id))
      .leftJoin(employees, eq(pieceLogs.operatorId, employees.id))
      .where(and(inArray(jobCards.machineId, ids), gte(pieceLogs.loggedAt, from), lte(pieceLogs.loggedAt, to))),
    db
      .select({ machineId: downtimeLogs.machineId, startTime: downtimeLogs.startTime, endTime: downtimeLogs.endTime, durationMin: downtimeLogs.durationMin })
      .from(downtimeLogs)
      .where(and(inArray(downtimeLogs.machineId, ids), gte(downtimeLogs.startTime, from), lte(downtimeLogs.startTime, to))),
    connected ? statesInWindow(ids, from, to) : Promise.resolve([]),
  ])

  type Acc = {
    machineId: string; date: string; good: number; reject: number; idealMin: number; withoutCycle: number; downMin: number
    operators: Set<string>; measuredRunMin: number | null; spindleMin: number; alarmMin: number
  }
  const acc = new Map<string, Acc>()
  const get = (mId: string, date: string) => {
    const k = `${mId}|${date}`
    let a = acc.get(k)
    if (!a) {
      a = { machineId: mId, date, good: 0, reject: 0, idealMin: 0, withoutCycle: 0, downMin: 0, operators: new Set(), measuredRunMin: null, spindleMin: 0, alarmMin: 0 }
      acc.set(k, a)
    }
    return a
  }
  // Machine reports cut into local days: the day's run time comes from the machine where it reported
  const spansBy = new Map<string, StateSpan[]>()
  for (const s of states) spansBy.set(s.machineId, [...(spansBy.get(s.machineId) ?? []), s])
  const nowDate = new Date()
  // Local midnights from `from` to `to` (next day = same wall clock +1 day, so a DST change never skips one)
  const dayStarts: Date[] = []
  for (let d = new Date(from); d.getTime() <= to.getTime(); d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) dayStarts.push(d)
  for (const [mId, spans] of spansBy) {
    for (const dayStart of dayStarts) {
      const dayEnd = new Date(new Date(dayStart.getFullYear(), dayStart.getMonth(), dayStart.getDate() + 1).getTime() - 1)
      const m = minutesInWindow(spans, dayStart, dayEnd, nowDate)
      const run = measuredRun(m)
      if (run === null) continue
      const a = get(mId, localDay(dayStart))
      a.measuredRunMin = run
      a.spindleMin = m.spindleMin
      a.alarmMin = m.alarmMin
    }
  }
  for (const r of prod) {
    if (!r.machineId) continue
    const a = get(r.machineId, localDay(r.loggedAt))
    const good = Number(r.good), reject = Number(r.reject)
    a.good += good
    a.reject += reject
    const cycle = Number(r.cycleMin ?? 0)
    if (cycle > 0) a.idealMin += (good + reject) * cycle
    else a.withoutCycle += good + reject
    if (r.operatorName) a.operators.add(r.operatorName)
  }
  const now = Date.now()
  for (const d of down) {
    const a = get(d.machineId, localDay(d.startTime))
    a.downMin += d.durationMin != null ? Number(d.durationMin) : ((d.endTime?.getTime() ?? now) - d.startTime.getTime()) / 60000
  }

  const plannedMinOf = (mId: string) => {
    const m = machineById.get(mId)
    return (Number(m?.hours) || DEFAULT_SHIFT_HOURS) * (Number(m?.shiftsPerDay) || DEFAULT_SHIFTS_PER_DAY) * 60
  }
  const factorsOf = (a: Acc) => oeeFactors({
    plannedMin: plannedMinOf(a.machineId), downMin: a.downMin, idealMin: a.idealMin, good: a.good, reject: a.reject,
    withoutCycle: a.withoutCycle, measuredRunMin: a.measuredRunMin,
  })

  const tableData = [...acc.values()]
    .sort((a, b) => b.date.localeCompare(a.date) || (machineById.get(a.machineId)?.code ?? '').localeCompare(machineById.get(b.machineId)?.code ?? ''))
    .map(a => {
      const m = machineById.get(a.machineId)
      const f = factorsOf(a)
      return {
        machineId: a.machineId, machineCode: m?.code ?? '', machineName: m?.name ?? '', date: a.date,
        plannedHours: round1(f.plannedMin / 60), runningHours: round1(f.runMin / 60),
        // Measured: the planned time the machine was neither running nor in a logged stop
        idleHours: f.measured ? round1(Math.max(0, f.plannedMin - f.runMin - f.downMin) / 60) : 0,
        breakdownHours: round1(f.downMin / 60), downtime: Math.round(f.downMin),
        idealHours: round1(a.idealMin / 60),
        availability: f.availability, performance: f.performance, quality: f.quality, oee: f.oee,
        goodPieces: a.good, rejectPieces: a.reject, rejectedPieces: a.reject,
        operators: [...a.operators].sort(),
        /** Run time came from the machine (machine connection) rather than planned − logged downtime */
        measured: f.measured,
        spindleHours: f.measured ? round1(a.spindleMin / 60) : null,
        alarmHours: f.measured ? round1(a.alarmMin / 60) : null,
      }
    })

  // Day trend and overall summary: time-weighted over the machine-days above (each day's own run time)
  const sumOf = (rows: Acc[]) => rows.reduce((s, a) => {
    const f = factorsOf(a)
    s.planned += f.plannedMin; s.run += f.runMin; s.ideal += a.idealMin
    s.good += a.good; s.reject += a.reject; s.withoutCycle += a.withoutCycle; s.down += f.downMin
    return s
  }, { planned: 0, run: 0, down: 0, ideal: 0, good: 0, reject: 0, withoutCycle: 0 })
  // A sum of days already carries each day's own run time: pass it as measured so it is used as is
  const factorsOfSum = (s: ReturnType<typeof sumOf>) => oeeFactors({
    plannedMin: s.planned, downMin: s.down, idealMin: s.ideal, good: s.good, reject: s.reject, withoutCycle: s.withoutCycle, measuredRunMin: s.run,
  })
  const byDay = new Map<string, Acc[]>()
  for (const a of acc.values()) byDay.set(a.date, [...(byDay.get(a.date) ?? []), a])
  const trend = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, rows]) => {
    const f = factorsOfSum(sumOf(rows))
    return { date, oee: f.oee ?? 0, availability: f.availability, performance: f.performance ?? 0, quality: f.quality }
  })
  const s = sumOf([...acc.values()])
  const f = factorsOfSum(s)
  const days = byDay.size || 1
  return {
    summary: {
      oee: f.oee ?? 0, availability: acc.size ? f.availability : 0, quality: f.quality, performance: f.performance ?? 0,
      avgRunningHours: round1(s.run / 60 / days),
      /** Machine-days whose run time the machine reported itself */
      measuredDays: [...acc.values()].filter(a => a.measuredRunMin !== null).length,
      totalDowntime: round1(s.down / 60),
      totalGoodPieces: s.good, totalRejectPieces: s.reject,
      rejectionRate: pct(s.reject, s.good + s.reject),
      machineDays: acc.size,
    },
    trend,
    tableData,
  }
}

const emptyOee = () => ({
  summary: { oee: 0, availability: 0, quality: 0, performance: 0, avgRunningHours: 0, measuredDays: 0, totalDowntime: 0, totalGoodPieces: 0, totalRejectPieces: 0, rejectionRate: 0, machineDays: 0 },
  trend: [], tableData: [],
})
