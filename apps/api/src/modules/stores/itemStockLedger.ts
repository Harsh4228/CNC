// The item-stock audit trail: every receipt / issue / adjustment writes one immutable ledger row (who, when, how much,
// balance after) and one audit_logs entry. Nothing here edits or deletes a row — a mistake is corrected by a new row.
import { and, eq, sql } from 'drizzle-orm'
import { itemLots, itemStockLedger, itemIssues } from '@/db/schema'
import { auditInTx } from '@/modules/auth/audit'
import { round3 } from './stores.helpers'
import type { Tx } from './stores.types'

export interface LedgerEntry {
  itemId: string
  lotId: string | null
  ownerType: 'OWN' | 'CUSTOMER'
  customerId: string | null
  txnType: 'RECEIPT' | 'ISSUE' | 'ADJUSTMENT'
  /** Signed: + in, − out */
  qty: number
  referenceType: 'ITEM_RECEIPT' | 'WORK_ORDER' | 'MANUAL'
  referenceId: string
  referenceNo: string
  challanNo?: string | null
  notes?: string | null
  userId: string | null
}

/** On hand of one item for one owner (the shop's own stock, or one customer's), summed from the lots. */
export const onHand = async (tx: Tx, itemId: string, ownerType: 'OWN' | 'CUSTOMER', customerId: string | null) => {
  const [row] = await tx
    .select({ total: sql<string>`coalesce(sum(${itemLots.qtyAvailable}), 0)` })
    .from(itemLots)
    .where(and(
      eq(itemLots.itemId, itemId), eq(itemLots.ownerType, ownerType),
      eq(itemLots.status, 'AVAILABLE'),
      customerId ? eq(itemLots.customerId, customerId) : sql`${itemLots.customerId} is null`,
    ))
  return Number(row?.total ?? 0)
}

/**
 * Records the movement. Call it AFTER the lot quantity was updated in the same transaction: the balance is then read
 * from the lots, so the ledger can never disagree with the stock.
 */
export const recordItemMovement = async (tx: Tx, e: LedgerEntry) => {
  const balanceAfter = round3(await onHand(tx, e.itemId, e.ownerType, e.customerId))
  await tx.insert(itemStockLedger).values({
    itemId: e.itemId, lotId: e.lotId, ownerType: e.ownerType, customerId: e.customerId, txnType: e.txnType,
    qty: String(round3(e.qty)), balanceAfter: String(balanceAfter),
    referenceType: e.referenceType, referenceId: e.referenceId, referenceNo: e.referenceNo,
    challanNo: e.challanNo ?? null, notes: e.notes ?? null, createdBy: e.userId,
  })
  await auditInTx(tx, {
    userId: e.userId, action: `ITEM_STOCK_${e.txnType}`, entityType: 'item_stock', entityId: e.lotId ?? e.itemId,
    newValues: {
      itemId: e.itemId, lotId: e.lotId, owner: e.ownerType, customerId: e.customerId, qty: round3(e.qty), balanceAfter,
      reference: e.referenceNo, challanNo: e.challanNo ?? null,
    },
  })
  return balanceAfter
}

/** Item stock handed to a work order so far. */
export const issuedQtyForWo = async (tx: Tx | typeof import('@/config/database').db, woId: string) => {
  const [row] = await tx
    .select({ total: sql<string>`coalesce(sum(${itemIssues.qty}), 0)` })
    .from(itemIssues).where(eq(itemIssues.woId, woId))
  return Number(row?.total ?? 0)
}
