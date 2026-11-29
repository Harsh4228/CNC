// The item-stock audit trail: every receipt / issue / adjustment writes one immutable ledger row (who, when, how much,
// balance after) and one audit_logs entry. Nothing here edits or deletes a row — a mistake is corrected by a new row.
import { and, eq, inArray, ne, sql } from 'drizzle-orm'
import type { db } from '@/config/database'
import { AppError } from '@/middleware/errorHandler'
import { itemLots, itemStockLedger, itemIssues, items, workOrders, salesOrders } from '@/db/schema'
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
/** customerId undefined = the item's customer stock of any customer (a job-work item with no customer set) */
export const onHand = async (tx: Tx, itemId: string, ownerType: 'OWN' | 'CUSTOMER', customerId: string | null | undefined) => {
  const [row] = await tx
    .select({ total: sql<string>`coalesce(sum(${itemLots.qtyAvailable}), 0)` })
    .from(itemLots)
    .where(and(
      eq(itemLots.itemId, itemId), eq(itemLots.ownerType, ownerType),
      eq(itemLots.status, 'AVAILABLE'),
      customerId === undefined ? undefined : customerId ? eq(itemLots.customerId, customerId) : sql`${itemLots.customerId} is null`,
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

/**
 * What a new work order of this item may still plan. The owner follows the item: a job-work item is the sales order's
 * customer's stock (else the item's own customer), an in-house item is the shop's. free = on hand − what the other open
 * work orders of that item and owner still need and haven't been issued yet.
 */
export const stockToPlan = async (tx: Tx | typeof db, itemId: string, soId: string | null, excludeWoId?: string) => {
  const [item] = await tx
    .select({ itemType: items.itemType, customerId: items.customerId, unit: items.unit, code: items.code, startFrom: items.startFrom })
    .from(items).where(eq(items.id, itemId)).limit(1)
  if (!item) throw new AppError('Item not found', 404)
  const isCustomer = item.itemType === 'JOB_WORK'
  let customerId: string | null = null
  if (isCustomer) {
    customerId = item.customerId
    if (soId) {
      const [so] = await tx.select({ customerId: salesOrders.customerId }).from(salesOrders).where(eq(salesOrders.id, soId)).limit(1)
      if (so) customerId = so.customerId
    }
  }
  const owner = isCustomer ? 'CUSTOMER' as const : 'OWN' as const
  // A job-work item with no customer on it (and no Sales Order): its customer stock from any customer
  const held = await onHand(tx as Tx, itemId, owner, isCustomer && !customerId ? undefined : customerId)
  // Stock of the item that is not counted here (received as the shop's own, or from another customer): told on the
  // form, so "0 in stock" never hides pieces that are on the shelf
  const [all] = await tx.select({ total: sql<string>`coalesce(sum(${itemLots.qtyAvailable}), 0)` }).from(itemLots)
    .where(and(eq(itemLots.itemId, itemId), eq(itemLots.status, 'AVAILABLE')))
  const elsewhere = Math.max(0, round3(Number(all?.total ?? 0) - held))
  const [own] = isCustomer
    ? await tx.select({ total: sql<string>`coalesce(sum(${itemLots.qtyAvailable}), 0)` }).from(itemLots)
      .where(and(eq(itemLots.itemId, itemId), eq(itemLots.status, 'AVAILABLE'), eq(itemLots.ownerType, 'OWN')))
    : [{ total: '0' }]

  const [c] = await tx
    .select({
      needed: sql<string>`coalesce(sum(greatest(${workOrders.qty} - coalesce((select sum(ii.qty) from ${itemIssues} ii where ii.wo_id = ${workOrders.id}), 0), 0)), 0)`,
    })
    .from(workOrders)
    .where(and(
      eq(workOrders.itemId, itemId),
      inArray(workOrders.status, ['PLANNED', 'RELEASED', 'IN_PROGRESS']),
      excludeWoId ? ne(workOrders.id, excludeWoId) : undefined,
      isCustomer
        ? sql`coalesce((select so.customer_id from sales_orders so where so.id = ${workOrders.soId}), ${item.customerId}) = ${customerId}`
        : undefined,
    ))
  const committed = Number(c?.needed ?? 0)
  return {
    ownerType: owner, customerId, unit: item.unit, itemCode: item.code, startFrom: item.startFrom,
    onHand: held, committed: round3(committed), free: Math.max(0, round3(held - committed)),
    /** Pieces of this item in stock that are not counted above; ownStock = of those, received as the shop's own */
    elsewhere, ownStock: round3(Number(own?.total ?? 0)),
  }
}

/** Item stock handed to a work order so far. */
export const issuedQtyForWo = async (tx: Tx | typeof import('@/config/database').db, woId: string) => {
  const [row] = await tx
    .select({ total: sql<string>`coalesce(sum(${itemIssues.qty}), 0)` })
    .from(itemIssues).where(eq(itemIssues.woId, woId))
  return Number(row?.total ?? 0)
}
