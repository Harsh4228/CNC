// Shared helpers for the dispatch controllers: number formatting, paging, filters, partial updates.
import { and, SQL } from 'drizzle-orm'
import { AppError } from '@/middleware/errorHandler'

export const round = (n: number, dp = 2) => Math.round((n + Number.EPSILON) * 10 ** dp) / 10 ** dp
export const num = (v: unknown) => Number(v ?? 0) || 0
export const money = (n: number) => round(n).toFixed(2)

export const pageOf = (params: { page?: number; pageSize?: number }) => {
  const page = params.page ?? 1
  const pageSize = params.pageSize ?? 20
  return { page, pageSize, offset: (page - 1) * pageSize }
}

export const whereOf = (conditions: (SQL | undefined)[]) => {
  const list = conditions.filter((c): c is SQL => !!c)
  return list.length ? and(...list) : undefined
}

export const nonEmpty = <T extends Record<string, unknown>>(values: T) => {
  const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined)) as T
  if (!Object.keys(clean).length) throw new AppError('Nothing to update', 400)
  return clean
}
