import { and, desc, eq, gte, inArray, lte, sql, type SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  pieceLogs, pieceRejectLog, rejectReasons, downtimeLogs, jobCards, workOrders, items, operations, machines,
  employees, shifts, routingOperations, maintenanceTickets, pieceOperations, productionPieces,
} from '@/db/schema'

const DAY_MS = 86_400_000
const DEFAULT_SHIFT_HOURS = 8
const DEFAULT_SHIFTS_PER_DAY = 1

const round1 = (n: number) => Math.round(n * 10) / 10
const pct = (part: number, whole: number) => (whole > 0 ? round1((part / whole) * 100) : 0)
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
 * - availability = (planned − logged downtime) / planned
 * - performance = ideal time (pieces × routing cycle time) / run time — unlogged idle shows up here
 * - quality = good / (good + rejected), from the piece logs of that day
 * Only machine-days with production or downtime are listed.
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

// ── Drill-down: the records behind a report number ───────────────────────────

export interface DetailFilter {
  from: Date
  to: Date
  machineId?: string
  operatorId?: string
  jobCardId?: string
  woId?: string
  /** Only production entries with rejects (and, with `reason`, only that reject reason) */
  rejectsOnly?: boolean
  reason?: string
  downtimeReason?: string
  include?: 'all' | 'production' | 'downtime'
}

/**
 * Every production entry (who logged how many good / rejected pieces, when, on which machine, job card,
 * work order and item — with reject reasons and the piece serials finished in that entry) and every
 * downtime entry (who, machine, reason, duration, maintenance ticket) matching the filter.
 */
export const reportDetail = async (f: DetailFilter) => {
  const include = f.include ?? 'all'
  const prodWhere: SQL[] = [gte(pieceLogs.loggedAt, f.from), lte(pieceLogs.loggedAt, f.to)]
  if (f.machineId) prodWhere.push(eq(jobCards.machineId, f.machineId))
  if (f.operatorId) prodWhere.push(eq(pieceLogs.operatorId, f.operatorId))
  if (f.jobCardId) prodWhere.push(eq(pieceLogs.jobCardId, f.jobCardId))
  if (f.woId) prodWhere.push(eq(jobCards.woId, f.woId))
  if (f.rejectsOnly) prodWhere.push(sql`${pieceLogs.rejectQty} > 0`)
  if (f.reason) {
    prodWhere.push(sql`exists (select 1 from ${pieceRejectLog} prl join ${rejectReasons} rr on rr.id = prl.reject_reason_id
      where prl.piece_log_id = ${pieceLogs.id} and (rr.description = ${f.reason} or rr.code = ${f.reason}))`)
  }

  const production = include === 'downtime' ? [] : await db
    .select({
      id: pieceLogs.id, loggedAt: pieceLogs.loggedAt, goodQty: pieceLogs.goodQty, rejectQty: pieceLogs.rejectQty,
      operatorId: employees.id, operatorCode: employees.code, operatorName: employees.name, shiftName: shifts.name,
      machineId: machines.id, machineCode: machines.code, machineName: machines.name,
      jobCardId: jobCards.id, jcNo: jobCards.jcNo, sequence: jobCards.sequence, operationName: operations.name,
      woId: workOrders.id, woNo: workOrders.woNo, itemCode: items.code, itemName: items.name,
      cycleMin: routingOperations.cycleTimeMin,
    })
    .from(pieceLogs)
    .innerJoin(jobCards, eq(pieceLogs.jobCardId, jobCards.id))
    .leftJoin(employees, eq(pieceLogs.operatorId, employees.id))
    .leftJoin(shifts, eq(pieceLogs.shiftId, shifts.id))
    .leftJoin(machines, eq(jobCards.machineId, machines.id))
    .leftJoin(operations, eq(jobCards.operationId, operations.id))
    .leftJoin(routingOperations, eq(jobCards.routingOperationId, routingOperations.id))
    .leftJoin(workOrders, eq(jobCards.woId, workOrders.id))
    .leftJoin(items, eq(workOrders.itemId, items.id))
    .where(and(...prodWhere))
    .orderBy(desc(pieceLogs.loggedAt))
    .limit(1000)

  // Reject reasons per entry
  const logIds = production.map(p => p.id)
  const reasons = logIds.length ? await db
    .select({ pieceLogId: pieceRejectLog.pieceLogId, qty: pieceRejectLog.qty, reason: rejectReasons.description, code: rejectReasons.code })
    .from(pieceRejectLog)
    .leftJoin(rejectReasons, eq(pieceRejectLog.rejectReasonId, rejectReasons.id))
    .where(inArray(pieceRejectLog.pieceLogId, logIds)) : []
  const reasonsBy = new Map<string, { reason: string; qty: number }[]>()
  for (const r of reasons) reasonsBy.set(r.pieceLogId, [...(reasonsBy.get(r.pieceLogId) ?? []), { reason: r.reason ?? r.code ?? 'Unspecified', qty: Number(r.qty) }])

  // Piece serials: a piece finished at an operation writes its piece-log entry in the same moment
  const jcIds = [...new Set(production.map(p => p.jobCardId))]
  const finished = jcIds.length ? await db
    .select({
      jobCardId: pieceOperations.jobCardId, completedAt: pieceOperations.completedAt, status: pieceOperations.status,
      serialNo: productionPieces.serialNo, pieceNo: productionPieces.pieceNo, rejectReason: pieceOperations.rejectReason,
    })
    .from(pieceOperations)
    .innerJoin(productionPieces, eq(pieceOperations.pieceId, productionPieces.id))
    .where(and(inArray(pieceOperations.jobCardId, jcIds), gte(pieceOperations.completedAt, new Date(f.from.getTime() - 60_000)), lte(pieceOperations.completedAt, new Date(f.to.getTime() + 60_000)))) : []
  const piecesFor = (p: typeof production[number]) => finished
    .filter(x => x.jobCardId === p.jobCardId && x.completedAt && Math.abs(x.completedAt.getTime() - p.loggedAt.getTime()) < 5_000)
    .map(x => ({ serialNo: x.serialNo, pieceNo: x.pieceNo, result: x.status, rejectReason: x.rejectReason }))

  const downWhere: SQL[] = [gte(downtimeLogs.startTime, f.from), lte(downtimeLogs.startTime, f.to)]
  if (f.machineId) downWhere.push(eq(downtimeLogs.machineId, f.machineId))
  if (f.operatorId) downWhere.push(eq(downtimeLogs.operatorId, f.operatorId))
  if (f.jobCardId) downWhere.push(eq(downtimeLogs.jobCardId, f.jobCardId))
  if (f.woId) downWhere.push(eq(jobCards.woId, f.woId))
  if (f.downtimeReason) downWhere.push(sql`${downtimeLogs.reasonCategory} = ${f.downtimeReason}`)
  const downtime = include === 'production' || f.rejectsOnly || f.reason ? [] : await db
    .select({
      id: downtimeLogs.id, startTime: downtimeLogs.startTime, endTime: downtimeLogs.endTime, durationMin: downtimeLogs.durationMin,
      reasonCategory: downtimeLogs.reasonCategory, description: downtimeLogs.description,
      operatorId: employees.id, operatorCode: employees.code, operatorName: employees.name, shiftName: shifts.name,
      machineId: machines.id, machineCode: machines.code, machineName: machines.name,
      jobCardId: jobCards.id, jcNo: jobCards.jcNo, woId: jobCards.woId, woNo: workOrders.woNo,
      ticketId: maintenanceTickets.id, ticketNo: maintenanceTickets.ticketNo, ticketStatus: maintenanceTickets.status,
    })
    .from(downtimeLogs)
    .leftJoin(employees, eq(downtimeLogs.operatorId, employees.id))
    .leftJoin(shifts, eq(downtimeLogs.shiftId, shifts.id))
    .leftJoin(machines, eq(downtimeLogs.machineId, machines.id))
    .leftJoin(jobCards, eq(downtimeLogs.jobCardId, jobCards.id))
    .leftJoin(workOrders, eq(jobCards.woId, workOrders.id))
    .leftJoin(maintenanceTickets, eq(downtimeLogs.maintenanceTicketId, maintenanceTickets.id))
    .where(and(...downWhere))
    .orderBy(desc(downtimeLogs.startTime))
    .limit(500)

  const now = Date.now()
  const productionOut = production.map(p => ({
    ...p,
    goodQty: Number(p.goodQty), rejectQty: Number(p.rejectQty), cycleMin: p.cycleMin === null ? null : Number(p.cycleMin),
    reasons: reasonsBy.get(p.id) ?? [],
    pieces: piecesFor(p),
  }))
  const downtimeOut = downtime.map(d => ({
    ...d,
    durationMin: round1(d.durationMin != null ? Number(d.durationMin) : ((d.endTime?.getTime() ?? now) - d.startTime.getTime()) / 60000),
    ongoing: !d.endTime,
  }))

  // Who: per operator totals
  const people = new Map<string, { operatorId: string; code: string; name: string; entries: number; goodQty: number; rejectQty: number; downtimeMin: number; machines: Set<string> }>()
  const person = (id: string | null, code: string | null, name: string | null) => {
    const k = id ?? 'unknown'
    let x = people.get(k)
    if (!x) { x = { operatorId: k, code: code ?? '', name: name ?? 'Not recorded', entries: 0, goodQty: 0, rejectQty: 0, downtimeMin: 0, machines: new Set() }; people.set(k, x) }
    return x
  }
  for (const p of productionOut) {
    const x = person(p.operatorId, p.operatorCode, p.operatorName)
    x.entries++; x.goodQty += p.goodQty; x.rejectQty += p.rejectQty
    if (p.machineCode) x.machines.add(p.machineCode)
  }
  for (const d of downtimeOut) {
    const x = person(d.operatorId, d.operatorCode, d.operatorName)
    x.downtimeMin += d.durationMin
    if (d.machineCode) x.machines.add(d.machineCode)
  }

  const good = productionOut.reduce((s, p) => s + p.goodQty, 0)
  const reject = productionOut.reduce((s, p) => s + p.rejectQty, 0)
  return {
    summary: {
      entries: productionOut.length, goodQty: good, rejectQty: reject, rejectionPct: pct(reject, good + reject),
      downtimeEvents: downtimeOut.length, downtimeMin: round1(downtimeOut.reduce((s, d) => s + d.durationMin, 0)),
      operators: people.size, truncated: production.length === 1000,
    },
    byOperator: [...people.values()]
      .map(x => ({ ...x, machines: [...x.machines].sort(), downtimeMin: round1(x.downtimeMin), rejectionPct: pct(x.rejectQty, x.goodQty + x.rejectQty) }))
      .sort((a, b) => b.goodQty + b.rejectQty - (a.goodQty + a.rejectQty)),
    production: productionOut,
    downtime: downtimeOut,
  }
}

export const reportsService = { oeeReport, reportDetail }
