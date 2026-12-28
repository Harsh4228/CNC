// Batches: list (with KPI summary), detail, create (optionally from a Sales Order line), update, release
// (operations + 1 lot + 1 task per operation, one transaction), hold, cancel, job cards and time analysis.
// Resume and finished goods are task actions (task.controller.ts).
import { workTypeOf } from '@/modules/master/stepWork'
import { and, eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { itemStockLedger, workOrders } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { batchNumberTaken } from '@/utils/numberSequence'
import type { WoStatus } from '../../production.helpers'

/** The kind of a routing step (machine / in-house / outside), copied onto its job card */
/** A step sent outside (Item → Outside) runs as outside work, whatever its kind in the routing */
export const stepKind = (s: { workType?: string | null; isExternal?: boolean | null; operationType?: string | null }) =>
  s.isExternal ? 'OUTSIDE' as const : workTypeOf(s, s.operationType)

export const CLOSED_WO: WoStatus[] = ['COMPLETED', 'CLOSED', 'CANCELLED']

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** A typed batch number names one batch only: not taken by another batch or its pieces (any case). */
export const assertBatchNoFree = async (tx: typeof db | Tx, batchNo: string, exceptWoId?: string) => {
  if (await batchNumberTaken(tx, batchNo, exceptWoId)) throw new AppError(`Batch number ${batchNo} is already used — enter another one`, 409)
}

/** Gives a batch another number: wo_no and lot_no always hold the same, and the stock ledger's copy follows */
export const renumberBatch = async (tx: Tx, woId: string, batchNo: string) => {
  await tx.update(workOrders).set({ woNo: batchNo, lotNo: batchNo }).where(eq(workOrders.id, woId))
  await tx.update(itemStockLedger).set({ referenceNo: batchNo })
    .where(and(eq(itemStockLedger.referenceType, 'WORK_ORDER'), eq(itemStockLedger.referenceId, woId)))
}
