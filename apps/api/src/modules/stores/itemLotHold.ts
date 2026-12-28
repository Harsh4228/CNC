// Putting an item lot on hold and releasing it: one place for the rules, used by Stores → Stock and Quality → Stock Check.
import { eq } from 'drizzle-orm'
import { itemLots } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { auditInTx } from '@/modules/auth/audit'
import type { Tx } from './stores.types'

/** Nothing is issued from a lot on hold; always with a reason */
export const holdItemLot = async (tx: Tx, lotId: string, reason: string, userId: string) => {
  const [lot] = await tx.select({ id: itemLots.id, lotNo: itemLots.lotNo, status: itemLots.status }).from(itemLots).where(eq(itemLots.id, lotId)).for('update').limit(1)
  if (!lot) throw new AppError('Lot not found', 404)
  if (lot.status !== 'AVAILABLE') throw new AppError(`${lot.lotNo} is ${lot.status === 'QUARANTINE' ? 'already on hold' : lot.status.toLowerCase()}`, 409)
  await tx.update(itemLots).set({ status: 'QUARANTINE', holdReason: reason, heldAt: new Date(), heldBy: userId }).where(eq(itemLots.id, lot.id))
  await auditInTx(tx, { userId, action: 'ITEM_LOT_HOLD', entityType: 'item_lot', entityId: lot.id, newValues: { lotNo: lot.lotNo, reason } })
  return { lotNo: lot.lotNo }
}

/** Back to available (or used up when nothing is left) */
export const releaseItemLot = async (tx: Tx, lotId: string, userId: string) => {
  const [lot] = await tx.select({ id: itemLots.id, lotNo: itemLots.lotNo, status: itemLots.status, qty: itemLots.qtyAvailable, reason: itemLots.holdReason })
    .from(itemLots).where(eq(itemLots.id, lotId)).for('update').limit(1)
  if (!lot) throw new AppError('Lot not found', 404)
  if (lot.status !== 'QUARANTINE') throw new AppError(`${lot.lotNo} is not on hold`, 409)
  await tx.update(itemLots).set({ status: Number(lot.qty) > 0 ? 'AVAILABLE' : 'DEPLETED', holdReason: null, heldAt: null, heldBy: null }).where(eq(itemLots.id, lot.id))
  await auditInTx(tx, { userId, action: 'ITEM_LOT_RELEASE', entityType: 'item_lot', entityId: lot.id, oldValues: { reason: lot.reason }, newValues: { lotNo: lot.lotNo } })
  return { lotNo: lot.lotNo }
}
