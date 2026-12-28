// Quality → Stock Check: items with their stock lots, and what quality may do to a lot — reject pieces found bad after the
// goods were accepted (a casting defect found when machining or testing), hold, release. Stock moves only through the
// item ledger (immutable rows); the rejected pieces then appear in Dispatch → Rejects & Returns like gate rejects.
import { and, eq, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { itemLots, itemReceiptLines, items } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { assertWholeQty } from '@/utils/units'
import { recordItemMovement } from '@/modules/stores/itemStockLedger'
import { round3 } from '@/modules/stores/stores.helpers'
import { holdItemLot, releaseItemLot } from '@/modules/stores/itemLotHold'

const likeOf = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

/** Items that have (or had) stock lots: what is in store, on hold and rejected, for the first screen */
export const stockItems = async (search?: string) => {
  const term = search?.trim() ? likeOf(search.trim()) : null
  const rows = await db.execute(sql`
    select i.id as "itemId", i.code, i.name, i.unit,
           count(l.id) filter (where l.qty_available > 0)::int as "lots",
           coalesce(sum(l.qty_available) filter (where l.status = 'AVAILABLE'), 0)::float as "inStore",
           coalesce(sum(l.qty_available) filter (where l.status = 'QUARANTINE'), 0)::float as "onHold",
           coalesce(sum(l.qty_received), 0)::float as "accepted",
           coalesce((select sum(rl.qty_rejected) from item_receipt_lines rl where rl.item_id = i.id), 0)::float as "rejected"
    from items i
    join item_lots l on l.item_id = i.id
    where true ${term ? sql`and (i.code ilike ${term} or i.name ilike ${term})` : sql``}
    group by i.id, i.code, i.name, i.unit
    order by (coalesce(sum(l.qty_available), 0) > 0) desc, i.code
    limit 300`)
  return [...rows] as unknown as {
    itemId: string; code: string; name: string; unit: string | null; lots: number
    inStore: number; onHold: number; accepted: number; rejected: number
  }[]
}

/** The lots of one item, with where they went and what was rejected (at the gate, and later) */
export const stockLots = async (itemId: string) => {
  const [item] = await db.select({ id: items.id, code: items.code, name: items.name, unit: items.unit }).from(items).where(eq(items.id, itemId)).limit(1)
  if (!item) throw new AppError('Item not found', 404)
  const lots = await db.execute(sql`
    select l.id as "lotId", l.lot_no as "lotNo", l.owner_type as "owner", v.name as "customer", l.status,
           l.qty_received::float as "accepted", l.qty_available::float as "available",
           l.hold_reason as "holdReason", l.storage_location as "location", l.supplier_lot_no as "supplierLotNo",
           r.receipt_no as "receiptNo", r.challan_no as "challanNo", r.challan_date as "challanDate", l.created_at as "createdAt",
           coalesce((select sum(ii.qty) from item_issues ii where ii.lot_id = l.id), 0)::float as "issued",
           coalesce(rl.qty_rejected, 0)::float as "rejected",
           coalesce((select -sum(s.qty) from item_stock_ledger s where s.lot_id = l.id and s.reference_type = 'LATE_REJECT'), 0)::float as "rejectedLater",
           rl.rejection_reason as "rejectReason"
    from item_lots l
    join item_receipts r on r.id = l.receipt_id
    left join item_receipt_lines rl on rl.lot_id = l.id
    left join vendors v on v.id = l.customer_id
    where l.item_id = ${itemId}
    order by (l.qty_available > 0) desc, l.created_at desc`)
  const batches = await db.execute(sql`
    select ii.lot_id as "stockLotId", w.id as "woId", w.status, ii.qty::float as "qty",
           pl.id as "lotId", coalesce(pl.lot_no, w.wo_no) as "batchNo"
    from item_issues ii
    join work_orders w on w.id = ii.wo_id
    left join production_lots pl on pl.wo_id = w.id
    join item_lots l on l.id = ii.lot_id
    where l.item_id = ${itemId}
    order by ii.issued_at desc`)
  const all = [...batches] as unknown as { stockLotId: string; woId: string; status: string; qty: number; lotId: string | null; batchNo: string }[]
  return {
    item,
    lots: ([...lots] as unknown as Record<string, unknown>[]).map((l) => ({
      ...l, batches: all.filter((b) => b.stockLotId === l.lotId),
    })),
  }
}

/**
 * Pieces of a lot found bad after they were accepted. They leave the lot's stock at once and count as rejected on the
 * receipt line, so Dispatch → Rejects & Returns lists them (back on a challan, to the supplier, or kept as scrap).
 * Only what is still in the lot can be rejected here; pieces already issued to a batch are rejected in that batch.
 */
export const rejectFromLot = async (lotId: string, qty: number, reason: string, userId: string) => {
  const text = reason.trim()
  if (!text) throw new AppError('Give the reason: what is wrong with the pieces', 422)
  return db.transaction(async (tx) => {
    const [lot] = await tx.select({
      id: itemLots.id, lotNo: itemLots.lotNo, itemId: itemLots.itemId, ownerType: itemLots.ownerType, customerId: itemLots.customerId,
      received: itemLots.qtyReceived, available: itemLots.qtyAvailable, status: itemLots.status, unit: items.unit, code: items.code,
    }).from(itemLots).innerJoin(items, eq(itemLots.itemId, items.id)).where(eq(itemLots.id, lotId)).for('update', { of: itemLots }).limit(1)
    if (!lot) throw new AppError('Lot not found', 404)
    assertWholeQty(lot.unit, qty, 'Quantity')
    const available = Number(lot.available)
    if (qty > available + 1e-9) {
      throw new AppError(`Only ${available} of ${lot.lotNo} is still in store. Pieces already given to a batch are rejected in that batch (Production Check).`, 422)
    }
    if (qty > Number(lot.received) + 1e-9) {
      throw new AppError(`${lot.lotNo} was accepted with ${Number(lot.received)}: reject at most that many (stock added later by a count cannot be rejected as bad receipt)`, 422)
    }
    const [line] = await tx.select({
      id: itemReceiptLines.id, accepted: itemReceiptLines.qtyAccepted, rejected: itemReceiptLines.qtyRejected, reason: itemReceiptLines.rejectionReason,
    }).from(itemReceiptLines).where(and(eq(itemReceiptLines.lotId, lot.id), eq(itemReceiptLines.itemId, lot.itemId))).for('update').limit(1)
    if (!line) throw new AppError(`${lot.lotNo} has no receipt line to book the rejection on`, 422)

    const left = round3(available - qty)
    await tx.update(itemLots).set({
      qtyAvailable: String(left), qtyReceived: String(round3(Number(lot.received) - qty)),
      status: left === 0 && lot.status !== 'QUARANTINE' ? 'DEPLETED' : lot.status,
    }).where(eq(itemLots.id, lot.id))
    const stamp = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    await tx.update(itemReceiptLines).set({
      qtyAccepted: String(round3(Number(line.accepted) - qty)), qtyRejected: String(round3(Number(line.rejected) + qty)),
      rejectionReason: [line.reason, `${qty} found bad later (${stamp}): ${text}`].filter(Boolean).join(' · ').slice(0, 1000),
    }).where(eq(itemReceiptLines.id, line.id))
    await recordItemMovement(tx, {
      itemId: lot.itemId, lotId: lot.id, ownerType: lot.ownerType, customerId: lot.customerId, txnType: 'ADJUSTMENT', qty: -qty,
      referenceType: 'LATE_REJECT', referenceId: line.id, referenceNo: lot.lotNo, notes: `Rejected by quality after receipt: ${text}`, userId,
    })
    return { lotNo: lot.lotNo, itemCode: lot.code, qty, left }
  })
}

export const holdLot = (lotId: string, reason: string, userId: string) => db.transaction((tx) => holdItemLot(tx, lotId, reason, userId))
export const releaseLot = (lotId: string, userId: string) => db.transaction((tx) => releaseItemLot(tx, lotId, userId))
