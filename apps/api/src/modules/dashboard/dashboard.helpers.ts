// Shared helpers for the dashboard controllers: constants, rounding, machine status counts, receivables, OEE.
import { eq, and, count, sql, SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import { machines, invoices, workOrders } from '@/db/schema'
import { oeeReport } from '@/modules/reports/oee'

export const DAY_MS = 24 * 60 * 60 * 1000
export const OPEN_WO = sql`${workOrders.status} NOT IN ('COMPLETED', 'CLOSED', 'CANCELLED')`
export const UNPAID_INVOICE = sql`${invoices.status} IN ('SENT', 'PARTIALLY_PAID', 'OVERDUE')`

export const round1 = (n: number) => Math.round(n * 10) / 10
export const pct = (part: number, whole: number) => (whole > 0 ? round1((part / whole) * 100) : 0)
export const startOfToday = () => {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate())
}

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

/** Sum of (total − paid) over unpaid invoices matching `extra`. */
export const outstandingAmount = async (...extra: SQL[]) => {
  const [row] = await db
    .select({
      amount: sql<string>`coalesce(sum(${invoices.totalAmount} - ${invoices.paidAmount}), 0)`,
      total: count(),
    })
    .from(invoices)
    .where(and(UNPAID_INVOICE, ...extra))
  return { amount: Number(row?.amount ?? 0), count: Number(row?.total ?? 0) }
}

/**
 * Availability / performance / quality / OEE for one machine over [from, to]: the OEE report's own calculation
 * (reports/oee.ts — shift hours, logged downtime, routing cycle times, the machine's own run time when connected),
 * so every screen and this endpoint give the same numbers. Performance used to be a fixed 88 %.
 */
export const computeOee = async (machineId: string, from: Date, to: Date) => {
  const { summary } = await oeeReport(machineId, from, to)
  return {
    availability: summary.availability,
    quality: summary.quality,
    performance: summary.performance,
    oee: summary.oee,
    periodMin: Math.max(1, (to.getTime() - from.getTime()) / 60000),
    downtimeMin: Math.round(summary.totalDowntime * 60),
    goodPieces: summary.totalGoodPieces,
    rejectPieces: summary.totalRejectPieces,
  }
}

export const defaultRange = (from?: Date, to?: Date) => ({
  from: from ?? new Date(Date.now() - 7 * DAY_MS),
  to: to ?? new Date(),
})
