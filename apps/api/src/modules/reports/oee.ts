import { and, eq, gte, inArray, lte } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  pieceLogs, downtimeLogs, jobCards, machines, employees, routingOperations,
} from '@/db/schema'
import { round1, pct } from './reports.helpers'
import { companyDay, companyDayStart, companyDayBounds } from '@/services/companyClock'
import { addDays as addIsoDays } from './shiftTime'

const DAY_MS = 86_400_000
const DEFAULT_SHIFT_HOURS = 8
const DEFAULT_SHIFTS_PER_DAY = 1

/** Calendar day on the company's clock (its Time zone setting) — same as the daily production report's slots. */
const localDay = (d: Date) => companyDay(d.getTime())
/** 'YYYY-MM-DD' (or a Date parsed from one at UTC midnight) → the company's midnight of that day. */
const localStart = (d: Date | string) => companyDayStart((typeof d === 'string' ? d : d.toISOString()).slice(0, 10))

// ── OEE ──────────────────────────────────────────────────────────────────────

/**
 * OEE per machine per day, from what was recorded on the shop floor:
 * - planned time = the machine's shift hours × shifts per day (master data; 8 h × 1 shift when blank)
 * - availability = (planned − logged downtime) / planned
 * - performance = ideal time (pieces × routing cycle time) / run time — unlogged idle shows up here
 * - quality = good / (good + rejected), from the piece logs of that day
 * Only machine-days with production or downtime are listed.
 */
export const oeeReport = async (machineId?: string, dateFrom?: Date, dateTo?: Date) => {
  const from = dateFrom ? localStart(dateFrom) : companyDayStart(addIsoDays(companyDay(), -7))
  const to = companyDayBounds(dateTo ? (typeof dateTo === 'string' ? dateTo : dateTo.toISOString()).slice(0, 10) : companyDay()).end

  const machineRows = await db
    .select({ id: machines.id, code: machines.code, name: machines.name, hours: machines.shiftCapacityHours, shiftsPerDay: machines.shiftsPerDay })
    .from(machines)
    .where(machineId ? eq(machines.id, machineId) : eq(machines.isActive, true))
  const machineById = new Map(machineRows.map(m => [m.id, m]))
  const ids = machineRows.map(m => m.id)
  if (!ids.length) return emptyOee()

  const [prod, down] = await Promise.all([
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
  ])

  type Acc = { machineId: string; date: string; good: number; reject: number; idealMin: number; withoutCycle: number; downMin: number; operators: Set<string> }
  const acc = new Map<string, Acc>()
  const get = (mId: string, date: string) => {
    const k = `${mId}|${date}`
    let a = acc.get(k)
    if (!a) { a = { machineId: mId, date, good: 0, reject: 0, idealMin: 0, withoutCycle: 0, downMin: 0, operators: new Set() }; acc.set(k, a) }
    return a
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
  const factors = (plannedMin: number, downMin: number, idealMin: number, good: number, reject: number, withoutCycle: number) => {
    const down = Math.min(downMin, plannedMin)
    const runMin = plannedMin - down
    const availability = plannedMin > 0 ? (runMin / plannedMin) * 100 : 0
    const produced = good + reject
    // No routing cycle time for any piece → performance unknown (shown as —, OEE left out)
    const performance = produced === 0 ? 0 : idealMin === 0 && withoutCycle > 0 ? null : runMin > 0 ? Math.min(100, (idealMin / runMin) * 100) : 0
    const quality = produced > 0 ? (good / produced) * 100 : 100
    const oee = performance === null ? null : (availability * performance * quality) / 10000
    return {
      plannedMin, runMin, downMin: down,
      availability: round1(availability), performance: performance === null ? null : round1(performance),
      quality: round1(quality), oee: oee === null ? null : round1(oee),
    }
  }

  const tableData = [...acc.values()]
    .sort((a, b) => b.date.localeCompare(a.date) || (machineById.get(a.machineId)?.code ?? '').localeCompare(machineById.get(b.machineId)?.code ?? ''))
    .map(a => {
      const m = machineById.get(a.machineId)
      const f = factors(plannedMinOf(a.machineId), a.downMin, a.idealMin, a.good, a.reject, a.withoutCycle)
      return {
        machineId: a.machineId, machineCode: m?.code ?? '', machineName: m?.name ?? '', date: a.date,
        plannedHours: round1(f.plannedMin / 60), runningHours: round1(f.runMin / 60), idleHours: 0,
        breakdownHours: round1(f.downMin / 60), downtime: Math.round(f.downMin),
        idealHours: round1(a.idealMin / 60),
        availability: f.availability, performance: f.performance, quality: f.quality, oee: f.oee,
        goodPieces: a.good, rejectPieces: a.reject, rejectedPieces: a.reject,
        operators: [...a.operators].sort(),
      }
    })

  // Day trend and overall summary: time-weighted over the machine-days above
  const sumOf = (rows: Acc[]) => rows.reduce((s, a) => {
    s.planned += plannedMinOf(a.machineId); s.down += Math.min(a.downMin, plannedMinOf(a.machineId)); s.ideal += a.idealMin
    s.good += a.good; s.reject += a.reject; s.withoutCycle += a.withoutCycle
    return s
  }, { planned: 0, down: 0, ideal: 0, good: 0, reject: 0, withoutCycle: 0 })
  const byDay = new Map<string, Acc[]>()
  for (const a of acc.values()) byDay.set(a.date, [...(byDay.get(a.date) ?? []), a])
  const trend = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, rows]) => {
    const s = sumOf(rows)
    const f = factors(s.planned, s.down, s.ideal, s.good, s.reject, s.withoutCycle)
    return { date, oee: f.oee ?? 0, availability: f.availability, performance: f.performance ?? 0, quality: f.quality }
  })
  const s = sumOf([...acc.values()])
  const f = factors(s.planned, s.down, s.ideal, s.good, s.reject, s.withoutCycle)
  const days = byDay.size || 1
  return {
    summary: {
      oee: f.oee ?? 0, availability: acc.size ? f.availability : 0, quality: f.quality, performance: f.performance ?? 0,
      avgRunningHours: round1((s.planned - s.down) / 60 / days),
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
  summary: { oee: 0, availability: 0, quality: 0, performance: 0, avgRunningHours: 0, totalDowntime: 0, totalGoodPieces: 0, totalRejectPieces: 0, rejectionRate: 0, machineDays: 0 },
  trend: [], tableData: [],
})
