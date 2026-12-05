// Dispatch → New Dispatch Note, starting from the customer (not the sales order):
// 1. readyGoods: everything of that customer in finished goods, per item and batch (their job-work items, work orders
//    of their orders or made from their material; optionally our stock items with no customer);
// 2. openOrderLines: their open order lines with what is still pending — each item goes against one, picked for them;
// 3. createQuick: the note(s). An item with no order goes on a job-work order made on the spot at the rate typed. One
//    note per order (the invoice is made from a note, and a note belongs to one order); "goods leave now" dispatches.
// 4. notePrintData: the printed dispatch challan (company layout): part code, drawing, material, batch, their challan.
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { dispatchItems, dispatchNotes, finishedGoods, items, salesOrders, soItems, vendors, workOrders } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { generateNumber } from '@/utils/numberSequence'
import { syncSalesOrderStatus } from '@/modules/sales/salesOrderStatus'
import { companyDetails } from '@/modules/sales/controllers/quotation.controller'
import { makeOrder } from './jobWorkBilling'
import { dispatchNoteTx } from './controllers/dispatchNote.controller'

/** The customer's goods: their job-work items, work orders of their orders, or made from their material */
const ofCustomer = (customerId: string) => sql`(
  so.customer_id = ${customerId}
  or (w.so_id is null and i.customer_id = ${customerId})
  or (w.so_id is null and exists (select 1 from item_issues ii join item_lots l on l.id = ii.lot_id where ii.wo_id = w.id and l.customer_id = ${customerId})))`

export const readyGoods = async (customerId: string, includeStock: boolean) => {
  const rows = await db.execute(sql`
    select fg.id as "finishedGoodsId", fg.qty::float as qty, fg.lot_no as "batchNo", fg.storage_location as location, fg.received_at as "movedAt",
           i.id as "itemId", i.code, i.name, i.unit, i.customer_part_no as "customerPartNo", i.drawing_no as "drawingNo", i.item_type as "itemType",
           w.id as "woId", w.wo_no as "woNo", w.so_item_id as "soItemId", so.so_no as "soNo",
           (i.customer_id is null and w.so_id is null) as "stockItem",
           (select ii.unit_price::float from invoice_items ii join invoices inv on inv.id = ii.invoice_id
             where ii.item_id = i.id and inv.status <> 'CANCELLED' order by inv.invoice_date desc limit 1) as "lastRate"
    from finished_goods fg
    join work_orders w on w.id = fg.wo_id
    join items i on i.id = fg.item_id
    left join sales_orders so on so.id = w.so_id
    where fg.status = 'AVAILABLE' and fg.qty > 0
      and (${ofCustomer(customerId)} ${includeStock ? sql`or (w.so_id is null and i.customer_id is null)` : sql``})
    order by i.code, fg.received_at`) as unknown as Record<string, unknown>[]
  return rows
}

export const openOrderLines = async (customerId: string) => {
  return db.select({
    soItemId: soItems.id, soId: salesOrders.id, soNo: salesOrders.soNo, customerPoNo: salesOrders.customerPoNo, itemId: soItems.itemId,
    qty: sql<number>`${soItems.qty}::float`, dispatched: sql<number>`${soItems.qtyDispatched}::float`,
    pending: sql<number>`greatest(${soItems.qty} - ${soItems.qtyDispatched}, 0)::float`, unitPrice: sql<number>`${soItems.unitPrice}::float`,
    // Already on draft notes of this order line (not dispatched yet)
    onDrafts: sql<number>`coalesce((select sum(di.qty) from dispatch_items di join dispatch_notes dn on dn.id = di.dn_id where di.so_item_id = ${soItems.id} and dn.status = 'DRAFT'), 0)::float`,
  }).from(soItems).innerJoin(salesOrders, eq(soItems.soId, salesOrders.id))
    .where(and(eq(salesOrders.customerId, customerId), inArray(salesOrders.status, ['OPEN', 'IN_PROGRESS']), sql`${soItems.qty} > ${soItems.qtyDispatched}`))
    .orderBy(salesOrders.soDate)
}

export interface QuickDispatchInput {
  customerId: string
  lines: { finishedGoodsId: string; qty: number }[]
  /** Per item: the order line it goes against, or none (a job-work order is made at unitPrice) */
  against: { itemId: string; soItemId: string | null; unitPrice?: number | null }[]
  customerPoNo?: string | null
  dispatchNow?: boolean
  dispatchDate?: Date | null; vehicleNo?: string | null; transporter?: string | null; transporterId?: string | null; lrNo?: string | null
  ewayBillNo?: string | null; distanceKm?: number | null; notes?: string | null
  transportName?: string | null; loadingName?: string | null; loadingTime?: string | null
}

export const createQuick = async (input: QuickDispatchInput, userId: string | null) => db.transaction(async (tx) => {
  const [cust] = await tx.select({ id: vendors.id }).from(vendors).where(eq(vendors.id, input.customerId)).limit(1)
  if (!cust) throw new AppError('Customer not found', 404)
  const wanted = input.lines.filter(l => l.qty > 0)
  if (!wanted.length) throw new AppError('Enter how many pieces go from at least one batch', 422)

  // The finished goods rows (locked): available, enough
  const fgRows = await tx.select({ id: finishedGoods.id, itemId: finishedGoods.itemId, qty: finishedGoods.qty, status: finishedGoods.status, lotNo: finishedGoods.lotNo, woId: finishedGoods.woId })
    .from(finishedGoods).where(inArray(finishedGoods.id, wanted.map(l => l.finishedGoodsId))).for('update')
  const perRow = new Map<string, number>()
  for (const l of wanted) perRow.set(l.finishedGoodsId, (perRow.get(l.finishedGoodsId) ?? 0) + l.qty)
  for (const [id, q] of perRow) {
    const fg = fgRows.find(f => f.id === id)
    if (!fg) throw new AppError('Finished goods record not found', 404)
    if (fg.status !== 'AVAILABLE') throw new AppError(`Batch ${fg.lotNo ?? ''} is ${fg.status.toLowerCase()} in finished goods`, 409)
    if (q > Number(fg.qty) + 1e-9) throw new AppError(`Only ${Number(fg.qty)} of batch ${fg.lotNo ?? ''} are in finished goods`, 422)
  }
  const itemIds = [...new Set(fgRows.map(f => f.itemId))]
  const qtyOfItem = (itemId: string) => wanted.filter(l => fgRows.find(f => f.id === l.finishedGoodsId)?.itemId === itemId).reduce((t, l) => t + l.qty, 0)

  // Each item goes against an order line of this customer, or on a job-work order made now
  const soItemOf = new Map<string, { soItemId: string; soId: string }>()
  const noOrder: { itemId: string; qty: number; unitPrice: number }[] = []
  for (const itemId of itemIds) {
    const a = input.against.find(x => x.itemId === itemId)
    const [it] = await tx.select({ code: items.code }).from(items).where(eq(items.id, itemId)).limit(1)
    if (a?.soItemId) {
      const [line] = await tx.select({ id: soItems.id, soId: soItems.soId, itemId: soItems.itemId, qty: soItems.qty, dispatched: soItems.qtyDispatched, customerId: salesOrders.customerId, status: salesOrders.status, soNo: salesOrders.soNo })
        .from(soItems).innerJoin(salesOrders, eq(soItems.soId, salesOrders.id)).where(eq(soItems.id, a.soItemId)).for('update', { of: soItems }).limit(1)
      if (!line || line.customerId !== input.customerId) throw new AppError(`${it?.code}: that order line is not this customer's`, 422)
      if (line.itemId !== itemId) throw new AppError(`${it?.code}: that order line is for another item`, 422)
      if (['CANCELLED', 'CLOSED'].includes(line.status)) throw new AppError(`${line.soNo} is ${line.status.toLowerCase()}`, 409)
      const pending = Number(line.qty) - Number(line.dispatched)
      if (qtyOfItem(itemId) > pending + 1e-9) throw new AppError(`${it?.code}: ${line.soNo} has only ${pending} pending — send less, or choose "No order" for the rest on another note`, 422)
      soItemOf.set(itemId, { soItemId: line.id, soId: line.soId })
    } else {
      if (!(Number(a?.unitPrice) > 0)) throw new AppError(`${it?.code}: no order — give the rate per piece (a job-work order is made with it)`, 422)
      noOrder.push({ itemId, qty: qtyOfItem(itemId), unitPrice: Number(a!.unitPrice) })
    }
  }
  if (noOrder.length) {
    const { so, lines } = await makeOrder(tx, {
      customerId: input.customerId, userId, lines: noOrder, customerPoNo: input.customerPoNo?.trim() || null,
      notes: 'Job work — order made at dispatch (no order was entered)',
    })
    for (const l of lines) {
      soItemOf.set(l.itemId, { soItemId: l.id, soId: so.id })
      // The work orders of these goods belong to the order now
      const woIds = [...new Set(fgRows.filter(f => f.itemId === l.itemId).map(f => f.woId))]
      await tx.update(workOrders).set({ soId: so.id, soItemId: l.id }).where(and(inArray(workOrders.id, woIds), isNull(workOrders.soId)))
    }
  }

  // One note per order
  const bySo = new Map<string, { soItemId: string; finishedGoodsId: string; itemId: string; qty: number }[]>()
  for (const l of wanted) {
    const fg = fgRows.find(f => f.id === l.finishedGoodsId)!
    const t = soItemOf.get(fg.itemId)!
    bySo.set(t.soId, [...(bySo.get(t.soId) ?? []), { soItemId: t.soItemId, finishedGoodsId: fg.id, itemId: fg.itemId, qty: l.qty }])
  }
  const notes = []
  for (const [soId, lines] of bySo) {
    const [dn] = await tx.insert(dispatchNotes).values({
      dnNo: await generateNumber('DISPATCH_NOTE', tx), soId, customerId: input.customerId, createdBy: userId,
      dispatchDate: input.dispatchDate ?? new Date(), totalQty: String(lines.reduce((t, l) => t + l.qty, 0)),
      vehicleNo: input.vehicleNo ?? null, transporter: input.transporter ?? null, transporterId: input.transporterId ?? null, lrNo: input.lrNo ?? null,
      ewayBillNo: input.ewayBillNo ?? null, distanceKm: input.distanceKm ?? null, notes: input.notes ?? null,
      transportName: input.transportName ?? null, loadingName: input.loadingName ?? null, loadingTime: input.loadingTime ?? null,
    }).returning({ id: dispatchNotes.id, dnNo: dispatchNotes.dnNo, status: dispatchNotes.status })
    await tx.insert(dispatchItems).values(lines.map(l => ({ ...l, qty: String(l.qty), dnId: dn.id })))
    const done = input.dispatchNow ? await dispatchNoteTx(tx, dn.id) : dn
    if (!input.dispatchNow) await syncSalesOrderStatus(tx, soId)
    notes.push({ id: dn.id, dnNo: dn.dnNo, status: done.status })
  }
  return { notes, orderMade: noOrder.length > 0 }
})

/** Everything the printed dispatch challan shows */
export const notePrintData = async (id: string) => {
  const [dn] = await db.execute(sql`
    select dn.id, dn.dn_no as "dnNo", dn.status, coalesce(dn.dispatch_date, dn.created_at) as date, dn.vehicle_no as "vehicleNo", dn.transporter,
           dn.transport_name as "transportName", dn.loading_name as "loadingName", dn.loading_time as "loadingTime", dn.lr_no as "lrNo",
           dn.eway_bill_no as "ewayBillNo", dn.notes, dn.total_qty::float as "totalQty",
           so.so_no as "soNo", so.customer_po_no as "customerPoNo",
           v.name as "customerName", v.address as "customerAddress", v.gst_number as "customerGstin",
           (select string_agg(i.inv_no, ', ') from invoices i where i.dn_id = dn.id and i.status <> 'CANCELLED') as "invoiceNo"
    from dispatch_notes dn join vendors v on v.id = dn.customer_id left join sales_orders so on so.id = dn.so_id
    where dn.id = ${id}`) as unknown as Record<string, unknown>[]
  if (!dn) throw new AppError('Dispatch note not found', 404)
  const lines = await db.execute(sql`
    select di.id, di.qty::float as qty, si.unit_price::float as rate, f.lot_no as "batchNo",
           i.code, i.name, i.unit, i.item_type as "itemType", i.customer_part_no as "customerPartNo", i.drawing_no as "drawingNo",
           coalesce(i.material_spec, (select m.name from materials m where m.id = i.raw_material_id)) as material,
           coalesce((select json_agg(distinct jsonb_build_object('challanNo', r.challan_no, 'challanDate', r.challan_date))
             from item_issues ii join item_lots l on l.id = ii.lot_id join item_receipts r on r.id = l.receipt_id
             where ii.wo_id = f.wo_id and l.owner_type = 'CUSTOMER'), '[]'::json) as "inwardChallans"
    from dispatch_items di join items i on i.id = di.item_id
    left join finished_goods f on f.id = di.finished_goods_id
    left join so_items si on si.id = di.so_item_id
    where di.dn_id = ${id}
    order by i.code, f.lot_no`) as unknown as Record<string, unknown>[]
  return { ...dn, lines, company: await companyDetails() }
}
