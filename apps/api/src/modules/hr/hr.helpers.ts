// Shared helpers for the hr controllers: paging, filters, rounding, expiry window.
import { and } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'

export const DAY_MS = 24 * 60 * 60 * 1000
export const EXPIRY_WARNING_DAYS = 30

export const round = (n: number, dp = 2) => Math.round(n * 10 ** dp) / 10 ** dp
export const pageOf = (q: { page?: number; pageSize?: number }, defaultSize = 20) => {
  const page = q.page ?? 1
  const pageSize = q.pageSize ?? defaultSize
  return { page, pageSize, offset: (page - 1) * pageSize }
}
export const whereOf = (conditions: (SQL | undefined)[]) => {
  const c = conditions.filter((x): x is SQL => !!x)
  return c.length ? and(...c) : undefined
}
/** Inclusive end-of-day for a date-only filter ("2026-09-23" → < 2026-09-24 00:00). */
export const nextDay = (d: Date) => new Date(d.getTime() + DAY_MS)

/** Paginated envelope with extra top-level keys (summary, chart series…). */
export const withPaging = <T extends { total: number; pageSize: number }>(r: T) =>
  ({ ...r, limit: r.pageSize, totalPages: Math.ceil(r.total / r.pageSize) })
