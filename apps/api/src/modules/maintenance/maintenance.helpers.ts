// Shared helpers for the maintenance controllers: paging response, rounding, PM due-date flags.
import { Response } from 'express'
import { success } from '@/utils/response'

export const DAY_MS = 1000 * 60 * 60 * 24
export const round = (v: number, dp = 2) => Math.round(v * 10 ** dp) / 10 ** dp

/** paginated() shape plus a `summary` block. */
export const sendPage = <T extends { items: unknown[]; total: number; page: number; pageSize: number }>(res: Response, r: T) =>
  success(res, { ...r, limit: r.pageSize, totalPages: Math.ceil(r.total / r.pageSize) })

// ── PM helpers ───────────────────────────────────────────────────────────────

export const pmDue = (nextDueAt: Date | null) => {
  const now = Date.now()
  const daysUntilDue = nextDueAt ? Math.ceil((nextDueAt.getTime() - now) / DAY_MS) : null
  return {
    isOverdue: !!nextDueAt && nextDueAt.getTime() < now,
    daysUntilDue,
    isDueThisWeek: daysUntilDue !== null && daysUntilDue >= 0 && daysUntilDue <= 7,
  }
}
