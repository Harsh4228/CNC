// Shared by the work order / job card controllers: status lists, progress figures, where().
import { and, SQL } from 'drizzle-orm'
import { workOrders } from '@/db/schema'

export type WoStatus = typeof workOrders.$inferSelect['status']

export const OPEN_WO_STATUSES: WoStatus[] = ['PLANNED', 'RELEASED', 'IN_PROGRESS']
export const CLOSED_WO_STATUSES: WoStatus[] = ['COMPLETED', 'CLOSED', 'CANCELLED']
export const DAY_MS = 24 * 60 * 60 * 1000

// ── Pure helpers ─────────────────────────────────────────────────────────────

export const pctOf = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0)

export const isWoOverdue = (dueDate: Date | null, status: WoStatus) =>
  !!dueDate && dueDate.getTime() < Date.now() && !CLOSED_WO_STATUSES.includes(status)

/** Remaining / progress figures for a job card. */
export const jcProgress = (jc: { plannedQty: string | null; goodQty: string | null }) => {
  const planned = Number(jc.plannedQty ?? 0)
  const good = Number(jc.goodQty ?? 0)
  return { remainingQty: Math.max(0, planned - good), progressPct: pctOf(good, planned) }
}

export const where = (conditions: (SQL | undefined)[]) => (conditions.length ? and(...conditions) : undefined)
