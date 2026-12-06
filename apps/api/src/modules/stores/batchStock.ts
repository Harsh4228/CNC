// A batch's stock back to its lots: what the batch still holds from each item lot (net of its issue rows) goes back
// to that lot, with a stock movement. Used when a batch is cancelled (from Production or the Batches page) and before
// a batch is deleted permanently — so stock is never lost with a batch.
import { eq, sql } from 'drizzle-orm'
import { itemIssues, itemLots } from '@/db/schema'
import type { Db } from '@/modules/engineering/drawingLinks'
import { recordItemMovement } from './itemStockLedger'
import { round3 } from './stores.helpers'

export const returnBatchStockTx = async (tx: Db, wo: { id: string; woNo: string }, note: string, userId: string | null, opts: {
  /** Cancel: a minus issue row keeps "what the batch holds" right. Permanent delete: the issue rows go with the batch. */
  writeIssueRow?: boolean
  /** Lots deleted in the same step (nothing to give back to) */
  skipLots?: Set<string>
} = {}) => {
  const held = await tx.select({ lotId: itemIssues.lotId, qty: sql<string>`sum(${itemIssues.qty})` }).from(itemIssues)
    .where(eq(itemIssues.woId, wo.id)).groupBy(itemIssues.lotId)
  const back: { lotNo: string; qty: number }[] = []
  for (const h of held) {
    const qty = round3(Number(h.qty))
    if (qty <= 0 || opts.skipLots?.has(h.lotId)) continue
    const [lot] = await tx.select({ id: itemLots.id, lotNo: itemLots.lotNo, itemId: itemLots.itemId, ownerType: itemLots.ownerType, customerId: itemLots.customerId, qtyAvailable: itemLots.qtyAvailable, status: itemLots.status })
      .from(itemLots).where(eq(itemLots.id, h.lotId)).for('update').limit(1)
    if (!lot) continue
    await tx.update(itemLots).set({ qtyAvailable: String(round3(Number(lot.qtyAvailable) + qty)), status: lot.status === 'QUARANTINE' ? 'QUARANTINE' : 'AVAILABLE' }).where(eq(itemLots.id, lot.id))
    if (opts.writeIssueRow !== false) await tx.insert(itemIssues).values({ lotId: lot.id, woId: wo.id, qty: String(-qty), issuedBy: userId })
    await recordItemMovement(tx as never, {
      itemId: lot.itemId, lotId: lot.id, ownerType: lot.ownerType, customerId: lot.customerId, txnType: 'ADJUSTMENT', qty,
      referenceType: 'WORK_ORDER', referenceId: wo.id, referenceNo: wo.woNo, notes: note, userId,
    })
    back.push({ lotNo: lot.lotNo, qty })
  }
  return back
}
