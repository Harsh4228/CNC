// Work orders: list (with KPI summary), detail, create (optionally from a Sales Order line), update, release
// (operations + 1 lot + 1 task per operation, one transaction), hold, cancel, job cards and time analysis.
// Resume and finished goods are task actions (task.controller.ts).
import { workTypeOf } from '@/modules/master/stepWork'
import { and, sql, ne } from 'drizzle-orm'
import { db } from '@/config/database'
import { workOrders, productionLots } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { where, type WoStatus } from '../../production.helpers'

/** The kind of a routing step (machine / in-house / outside), copied onto its job card */
/** A step sent outside (Item → Outside) runs as outside work, whatever its kind in the routing */
export const stepKind = (s: { workType?: string | null; isExternal?: boolean | null; operationType?: string | null }) =>
  s.isExternal ? 'OUTSIDE' as const : workTypeOf(s, s.operationType)

export const CLOSED_WO: WoStatus[] = ['COMPLETED', 'CLOSED', 'CANCELLED']

/** A lot number names one lot only: not taken by another work order or an existing production lot (any case). */
export const assertLotNoFree = async (tx: Pick<typeof db, 'select'>, lotNo: string, exceptWoId?: string) => {
  const [wo] = await tx.select({ woNo: workOrders.woNo }).from(workOrders)
    .where(and(sql`lower(${workOrders.lotNo}) = lower(${lotNo})`, exceptWoId ? ne(workOrders.id, exceptWoId) : undefined)).limit(1)
  if (wo) throw new AppError(`Lot number ${lotNo} is already used by ${wo.woNo} — enter another one`, 409)
  const [lot] = await tx.select({ lotNo: productionLots.lotNo }).from(productionLots)
    .where(sql`lower(${productionLots.lotNo}) = lower(${lotNo})`).limit(1)
  if (lot) throw new AppError(`Lot number ${lotNo} already exists — enter another one`, 409)
}
