// Quality → Stock Check: items with their stock lots, and hold / release of a lot. Rejecting and putting back pieces, and
// readings, are in qcDeskLotPieces.ts.
import { eq, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { items } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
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
           coalesce((select sum(rl.qty_rejected) from item_receipt_lines rl where rl.item_id = i.id), 0)::float as "rejected",
           (select d.file_path from item_documents d where d.item_id = i.id and d.file_path ~* '\\.(jpe?g|png|webp|gif)$'
              order by d.is_main desc, d.created_at desc limit 1) as "photoPath",
           (select count(*)::int from item_documents d where d.item_id = i.id and d.file_path ~* '\\.(jpe?g|png|webp|gif)$') as "photoCount"
    from items i
    join item_lots l on l.item_id = i.id
    where true ${term ? sql`and (i.code ilike ${term} or i.name ilike ${term})` : sql``}
    group by i.id, i.code, i.name, i.unit
    order by (coalesce(sum(l.qty_available), 0) > 0) desc, i.code
    limit 300`)
  return [...rows] as unknown as {
    itemId: string; code: string; name: string; unit: string | null; lots: number
    inStore: number; onHold: number; accepted: number; rejected: number; photoPath: string | null; photoCount: number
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

export const holdLot = (lotId: string, reason: string, userId: string) => db.transaction((tx) => holdItemLot(tx, lotId, reason, userId))
export const releaseLot = (lotId: string, userId: string) => db.transaction((tx) => releaseItemLot(tx, lotId, userId))
