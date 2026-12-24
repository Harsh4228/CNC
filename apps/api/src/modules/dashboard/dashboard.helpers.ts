// Shared helpers for the dashboard controllers: constants, rounding, machine status counts, receivables, OEE.
import { eq, and, count, gte, lte, sql, SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import { jobCards, machines, invoices, downtimeLogs, workOrders } from '@/db/schema'
import { companyDay, companyDayStart } from '@/services/companyClock'

export const DAY_MS = 24 * 60 * 60 * 1000
export const PERFORMANCE_PLACEHOLDER = 88 // Would compute actual vs ideal cycle time
export const OPEN_WO = sql`${workOrders.status} NOT IN ('COMPLETED', 'CLOSED', 'CANCELLED')`
export const UNPAID_INVOICE = sql`${invoices.status} IN ('SENT', 'PARTIALLY_PAID', 'OVERDUE')`

export const round1 = (n: number) => Math.round(n * 10) / 10
export const pct = (part: number, whole: number) => (whole > 0 ? round1((part / whole) * 100) : 0)
/** Midnight of today on the company's clock (its Time zone setting), not the server's */
export const startOfToday = () => companyDayStart(companyDay())

/** Running / idle / breakdown counts for all active machines, in one grouped query. */
export const machineStatusCounts = async () => {
  const rows = await db
    .select({ status: machines.currentStatus, total: count() })
    .from(machines)
    .where(eq(machines.isActive, true))
    .groupBy(machines.currentStatus)
  const byStatus = (s: string) => Number(rows.find(r => r.status === s)?.total ?? 0)
  const total = rows.reduce((s, r) => s + Number(r.total), 0)
  const running = byStatus('RUNNING')
  return {
    running,
    idle: byStatus('IDLE'),
    breakdown: byStatus('BREAKDOWN'),
    maintenance: byStatus('MAINTENANCE'),
    total,
    utilizationPct: pct(running, total),
  }
}

/** Sum of what is still owed (total − paid − credited − adjusted) over unpaid invoices matching `extra`. */
export const outstandingAmount = async (...extra: SQL[]) => {
  const [row] = await db
    .select({
      amount: sql<string>`coalesce(sum(greatest(${invoices.totalAmount} - ${invoices.paidAmount} - ${invoices.creditedAmount} - ${invoices.adjustedAmount}, 0)), 0)`,
      total: count(),
    })
    .from(invoices)
    .where(and(UNPAID_INVOICE, ...extra))
  return { amount: Number(row?.amount ?? 0), count: Number(row?.total ?? 0) }
}

/** Availability / quality / OEE for one machine over [from, to], using SQL aggregates. */
export const computeOee = async (machineId: string, from: Date, to: Date) => {
  const [[down], [prod]] = await Promise.all([
    db
      .select({ minutes: sql<string>`coalesce(sum(${downtimeLogs.durationMin}), 0)` })
      .from(downtimeLogs)
      .where(and(eq(downtimeLogs.machineId, machineId), gte(downtimeLogs.startTime, from), lte(downtimeLogs.startTime, to))),
    db
      .select({
        good: sql<string>`coalesce(sum(${jobCards.goodQty}), 0)`,
        rejected: sql<string>`coalesce(sum(${jobCards.rejectQty}), 0)`,
      })
      .from(jobCards)
      .where(and(eq(jobCards.machineId, machineId), gte(jobCards.startedAt, from), lte(jobCards.startedAt, to))),
  ])

  const downtimeMin = Number(down?.minutes ?? 0)
  const periodMin = Math.max(1, (to.getTime() - from.getTime()) / 60000)
  const goodPieces = Number(prod?.good ?? 0)
  const rejectPieces = Number(prod?.rejected ?? 0)
  const produced = goodPieces + rejectPieces
  const availability = Math.max(0, ((periodMin - downtimeMin) / periodMin) * 100)
  const quality = produced > 0 ? (goodPieces / produced) * 100 : 100
  const performance = PERFORMANCE_PLACEHOLDER

  return {
    availability: round1(availability),
    quality: round1(quality),
    performance,
    oee: round1((availability * quality * performance) / 10000),
    periodMin,
    downtimeMin,
    goodPieces,
    rejectPieces,
  }
}

export const defaultRange = (from?: Date, to?: Date) => ({
  from: from ?? new Date(Date.now() - 7 * DAY_MS),
  to: to ?? new Date(),
})
