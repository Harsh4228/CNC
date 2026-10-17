// Shared helpers for the stores controllers: rounding, paging, filters, stock status and lot balance SQL.
import { eq, and, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { materialLots } from '@/db/schema'
import type { Tx, StockStatus } from './stores.types'

export const round3 = (n: number) => Math.round(n * 1000) / 1000
export const pageOf = (q: { page?: number; pageSize?: number }, defaultSize = 20) => {
  const page = q.page ?? 1
  const pageSize = q.pageSize ?? defaultSize
  return { page, pageSize, offset: (page - 1) * pageSize }
}
export const whereOf = (conditions: (SQL | undefined)[]) => {
  const c = conditions.filter((x): x is SQL => !!x)
  return c.length ? and(...c) : undefined
}

export const availableQtySql = sql<string>`coalesce(sum(case when ${materialLots.status} = 'AVAILABLE' then ${materialLots.qtyAvailable}::numeric else 0 end), 0)`

/** OUT = nothing available, LOW = at or below min stock, OK otherwise. */
export const stockStatusOf = (available: number, minStock: number): StockStatus =>
  available === 0 ? 'OUT' : minStock > 0 && available <= minStock ? 'LOW' : 'OK'

export const isExpired = (expiryDate: Date | null, now = new Date()) => !!expiryDate && expiryDate < now

/** Material-wide available balance, used for ledger `balanceAfter`. */
export const availableBalance = async (tx: Tx, materialId: string) => {
  const [row] = await tx
    .select({ total: sql<string>`coalesce(sum(${materialLots.qtyAvailable}), 0)` })
    .from(materialLots)
    .where(and(eq(materialLots.materialId, materialId), eq(materialLots.status, 'AVAILABLE')))
  return row?.total ?? '0'
}

/** New lot status after its quantity changes: 0 → DEPLETED, DEPLETED with stock → AVAILABLE, else unchanged. */
export const statusAfterQtyChange = sql`case
  when ${materialLots.qtyAvailable} = 0 then 'DEPLETED'::lot_status
  when ${materialLots.status} = 'DEPLETED' then 'AVAILABLE'::lot_status
  else ${materialLots.status} end`
