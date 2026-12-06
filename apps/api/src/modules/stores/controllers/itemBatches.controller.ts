// Stores → Stock → an item → Batches: every batch (work order and its production lots) of one item with everything
// about it in one answer — the incoming lots it was made from (owner, their challan, heat no.), the pieces (OK,
// rejected for material / in machining, open, returned), each operation (where it ran, OK / rejected), job-work
// challans to vendors, finished goods, the dispatch notes and invoices it went out on, and the return challans.
import { Request, Response, NextFunction } from 'express'
import { sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { success } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import { workOrders, itemIssues, itemLots, items } from '@/db/schema'
import { and, eq } from 'drizzle-orm'
import { cancelWorkOrderTx } from '@/modules/production/controllers/workOrder/lifecycle'
import { recordItemMovement } from '../itemStockLedger'
import { round3 } from '../stores.helpers'

/**
 * Delete a batch: its work order is cancelled and every piece issued to it goes back to the lot it came from
 * (a minus issue row + a stock movement, the same as Return to store). Refused once pieces went to finished goods
 * or are out at a vendor on an open job-work challan — those have to come back first.
 */
const deleteBatch = async (woId: string, reason: string, userId: string) => db.transaction(async (tx) => {
  const [wo] = await tx.select({ id: workOrders.id, woNo: workOrders.woNo, status: workOrders.status }).from(workOrders).where(eq(workOrders.id, woId)).for('update').limit(1)
  if (!wo) throw new AppError('Batch not found', 404)
  const [fg] = await tx.execute(sql`select coalesce(sum(qty), 0)::float as q from finished_goods where wo_id = ${woId}`) as unknown as { q: number }[]
  const inFg = Number(fg?.q ?? 0)
  if (inFg > 0) throw new AppError(`${wo.woNo}: ${inFg} pieces are already in finished goods / dispatched — a batch with finished pieces cannot be deleted`, 409)
  const [jw] = await tx.execute(sql`select count(*)::int as n from job_work_challans where wo_id = ${woId} and status = 'OPEN'`) as unknown as { n: number }[]
  const openJw = Number(jw?.n ?? 0)
  if (openJw > 0) throw new AppError(`${wo.woNo}: pieces are out at a vendor on an open job-work challan — receive them back first`, 409)
  if (!['CANCELLED'].includes(wo.status)) {
    if (['COMPLETED', 'CLOSED'].includes(wo.status)) throw new AppError(`${wo.woNo} is ${wo.status} — it cannot be deleted`, 409)
    await cancelWorkOrderTx(tx, woId, `Batch deleted: ${reason}`)
  }
  // What it still holds from each lot goes back
  const held = await tx.select({ lotId: itemIssues.lotId, qty: sql<string>`sum(${itemIssues.qty})` }).from(itemIssues)
    .where(eq(itemIssues.woId, woId)).groupBy(itemIssues.lotId)
  const back: { lotNo: string; qty: number }[] = []
  for (const h of held) {
    const qty = round3(Number(h.qty))
    if (qty <= 0) continue
    const [lot] = await tx.select({ id: itemLots.id, lotNo: itemLots.lotNo, itemId: itemLots.itemId, ownerType: itemLots.ownerType, customerId: itemLots.customerId, qtyAvailable: itemLots.qtyAvailable, status: itemLots.status })
      .from(itemLots).innerJoin(items, eq(itemLots.itemId, items.id)).where(eq(itemLots.id, h.lotId)).for('update', { of: itemLots }).limit(1)
    if (!lot) continue
    await tx.update(itemLots).set({ qtyAvailable: String(round3(Number(lot.qtyAvailable) + qty)), status: lot.status === 'QUARANTINE' ? 'QUARANTINE' : 'AVAILABLE' }).where(eq(itemLots.id, lot.id))
    await tx.insert(itemIssues).values({ lotId: lot.id, woId, qty: String(-qty), issuedBy: userId })
    await recordItemMovement(tx, {
      itemId: lot.itemId, lotId: lot.id, ownerType: lot.ownerType, customerId: lot.customerId, txnType: 'ADJUSTMENT', qty,
      referenceType: 'WORK_ORDER', referenceId: woId, referenceNo: wo.woNo, notes: `Batch deleted, back to the lot: ${reason}`, userId,
    })
    back.push({ lotNo: lot.lotNo, qty })
  }
  return { woNo: wo.woNo, returned: back }
})

export const itemBatchesController = {
  /** POST /item-lots/batches/:woId/delete — cancel the batch, its pieces back to their lots */
  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await deleteBatch(req.params.woId, (req.body as { reason: string }).reason, req.user!.userId)
      success(res, result, 'Batch deleted, pieces back in the lot')
    } catch (err) { next(err) }
  },

  /** GET /item-lots/batches/:itemId — newest first, running ones before finished ones */
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const itemId = req.params.itemId
      const [item] = await db.execute(sql`select id, code, name, unit, item_type as "itemType", customer_part_no as "customerPartNo", drawing_no as "drawingNo" from items where id = ${itemId}`) as unknown as Record<string, unknown>[]
      if (!item) throw new AppError('Item not found', 404)
      const batches = await db.execute(sql`
        select w.id as "woId", w.wo_no as "woNo", w.status, w.qty::float as qty, w.qty_completed::float as "qtyOk", w.qty_rejected::float as "qtyRejected",
               w.created_at as "createdAt", w.start_date as "startDate", w.due_date as "dueDate", w.priority,
               so.so_no as "soNo", so.id as "soId", so.customer_po_no as "customerPoNo", coalesce(c.name, ic.name) as "customerName",
               (select min(jc.started_at) from job_cards jc where jc.wo_id = w.id) as "startedAt",
               (select max(jc.completed_at) from job_cards jc where jc.wo_id = w.id and w.status in ('COMPLETED', 'CLOSED')) as "finishedAt",
               -- Batch numbers: the production lots of the work order
               coalesce((select json_agg(json_build_object('lotNo', pl.lot_no, 'qty', pl.qty, 'status', pl.status) order by pl.created_at)
                 from production_lots pl where pl.wo_id = w.id), '[]'::json) as "batchLots",
               -- The incoming lots it was made from (net of what went back to the store)
               coalesce((select json_agg(x order by x."issuedAt") from (
                 select l.id as "lotId", l.lot_no as "lotNo", l.owner_type as "ownerType", lv.name as "ownerName", l.supplier_lot_no as "heatNo",
                        r.receipt_no as "receiptNo", r.challan_no as "challanNo", r.challan_date as "challanDate",
                        sum(ii.qty)::float as qty, min(ii.issued_at) as "issuedAt"
                 from item_issues ii join item_lots l on l.id = ii.lot_id join item_receipts r on r.id = l.receipt_id left join vendors lv on lv.id = l.customer_id
                 where ii.wo_id = w.id group by l.id, lv.name, r.id having sum(ii.qty) > 0) x), '[]'::json) as "sourceLots",
               -- Pieces by where they are now
               (select json_build_object(
                  'total', count(*),
                  'ok', count(*) filter (where pp.status = 'OK'),
                  'open', count(*) filter (where pp.status in ('IN_PROCESS', 'REWORK')),
                  'rejectedMaterial', count(*) filter (where pp.status in ('REJECTED', 'SCRAPPED') and upper(coalesce(pp.reject_reason, '')) like 'MATERIAL%'),
                  'rejectedOther', count(*) filter (where pp.status in ('REJECTED', 'SCRAPPED') and upper(coalesce(pp.reject_reason, '')) not like 'MATERIAL%'),
                  'returned', count(*) filter (where pp.status = 'RETURNED' or (pp.status in ('REJECTED', 'SCRAPPED') and pp.return_id is not null)),
                  'atVendor', (select count(distinct po.piece_id) from piece_operations po join production_pieces p2 on p2.id = po.piece_id join production_lots l2 on l2.id = p2.lot_id where l2.wo_id = w.id and po.status = 'AT_VENDOR'))
                from production_pieces pp join production_lots pl on pl.id = pp.lot_id where pl.wo_id = w.id) as pieces,
               -- Each operation: where it ran and what came out
               coalesce((select json_agg(x order by x.seq) from (
                 select jc.id, jc.sequence as seq, jc.jc_no as "jcNo", coalesce(o.name, jc.jc_no) as name, jc.status, jc.work_type as "workType",
                        jc.is_external as "isExternal", jc.skipped_at is not null as skipped, jc.good_qty::float as ok, jc.reject_qty::float as rejected,
                        (select string_agg(distinct m.code, ', ') from lot_tasks t join machines m on m.id = t.machine_id where t.job_card_id = jc.id and t.status <> 'CANCELLED') as machines,
                        (select string_agg(distinct v.name, ', ') from lot_tasks t join vendors v on v.id = t.vendor_id where t.job_card_id = jc.id and t.is_external) as vendors,
                        (select string_agg(distinct e.name, ', ') from lot_tasks t join employees e on e.id = t.operator_id where t.job_card_id = jc.id and t.status <> 'CANCELLED') as operators
                 from job_cards jc left join operations o on o.id = jc.operation_id where jc.wo_id = w.id) x), '[]'::json) as operations,
               -- Job-work challans (outside work)
               coalesce((select json_agg(json_build_object('id', j.id, 'challanNo', j.challan_no, 'date', j.challan_date, 'vendor', v.name, 'process', j.process,
                   'sent', j.qty_sent::float, 'received', j.qty_received::float, 'rejected', j.qty_rejected::float, 'status', j.status) order by j.challan_date)
                 from job_work_challans j join vendors v on v.id = j.vendor_id where j.wo_id = w.id), '[]'::json) as "jobWork",
               -- Finished goods by status (RETURNED = finished pieces that went back on a return challan)
               (select json_build_object(
                  'available', coalesce(sum(fg.qty) filter (where fg.status = 'AVAILABLE'), 0),
                  'onHold', coalesce(sum(fg.qty) filter (where fg.status = 'ON_HOLD'), 0),
                  'dispatched', coalesce(sum(fg.qty) filter (where fg.status = 'DISPATCHED'), 0),
                  'returned', coalesce(sum(fg.qty) filter (where fg.status = 'RETURNED'), 0),
                  'moved', coalesce(sum(fg.qty), 0))
                from finished_goods fg where fg.wo_id = w.id) as fg,
               -- Dispatch notes it went out on, with the invoice
               coalesce((select json_agg(x order by x.date) from (
                 select dn.id, dn.dn_no as "dnNo", coalesce(dn.dispatch_date, dn.created_at) as date, dn.status, dn.vehicle_no as "vehicleNo",
                        sum(di.qty)::float as qty,
                        (select string_agg(i.inv_no, ', ') from invoices i where i.dn_id = dn.id and i.status <> 'CANCELLED') as "invoiceNo"
                 from dispatch_items di join finished_goods f on f.id = di.finished_goods_id join dispatch_notes dn on dn.id = di.dn_id
                 where f.wo_id = w.id group by dn.id) x), '[]'::json) as dispatches,
               -- Return challans (pieces sent back to the customer)
               coalesce((select json_agg(json_build_object('id', mr.id, 'returnNo', mr.return_no, 'date', mr.return_date, 'qty', mr.qty::float, 'reason', mr.reason,
                   'lines', (select json_agg(json_build_object('stage', ml.stage, 'qty', ml.qty::float)) from material_return_lines ml where ml.return_id = mr.id),
                   'invoiceNo', (select i.inv_no from invoices i where i.id = mr.invoice_id and i.status <> 'CANCELLED')) order by mr.return_date)
                 from material_returns mr where mr.wo_id = w.id), '[]'::json) as returns
        from work_orders w
        left join sales_orders so on so.id = w.so_id
        left join vendors c on c.id = so.customer_id
        left join items it on it.id = w.item_id
        left join vendors ic on ic.id = it.customer_id
        where w.item_id = ${itemId}
        order by (w.status in ('RELEASED', 'IN_PROGRESS', 'ON_HOLD')) desc, w.created_at desc
        limit 300`) as unknown as Record<string, unknown>[]
      success(res, { item, batches })
    } catch (err) { next(err) }
  },
}
