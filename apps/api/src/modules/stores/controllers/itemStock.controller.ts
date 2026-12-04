import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, and, desc, count, sql, inArray } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { db } from '@/config/database'
import {
  items, vendors, workOrders, itemReceipts, itemReceiptLines, itemLots, itemIssues, itemStockLedger, users, employees,
  productionLots, productionPieces,
} from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { assertWholeQty } from '@/utils/units'
import { AppError } from '@/middleware/errorHandler'
import { success, paginated } from '@/utils/response'
import type { ReceiveItemsInput, IssueItemInput, ReturnItemInput, AdjustItemLotInput, ItemLotListQuery, ItemReceiptListQuery, ItemLedgerQuery } from '../itemStock.validation'
import { pageOf, whereOf, round3 } from '../stores.helpers'

/** Customers and vendors are one table: a receipt names its supplier and its customer through two joins of it */
const customerParty = alias(vendors, 'customer_party')
import type { Tx } from '../stores.types'
import { recordItemMovement, issuedQtyForWo } from '../itemStockLedger'

// Items are counted in the item's own unit (pieces for a casting, kg for a bar-like item).
// An item is either the shop's own stock (bought from a vendor) or a customer's (job work, sent on their challan).

const OPEN_WO = ['PLANNED', 'RELEASED', 'IN_PROGRESS', 'ON_HOLD'] as const

/** For a work order aliased `w`: pieces OK at its last operation not yet moved to finished goods (same rule as Move to finished goods) */
const READY_SQL = `greatest(0, (select count(*) from piece_operations po where po.status = 'OK' and po.job_card_id = (
    select jc.id from job_cards jc where jc.wo_id = w.id and jc.skipped_at is null order by jc.sequence desc limit 1))
  - (select coalesce(sum(fg.qty), 0) from finished_goods fg where fg.wo_id = w.id))`
const FG_SQL = (status: string) => `(select coalesce(sum(fg.qty), 0) from finished_goods fg where fg.wo_id = w.id and fg.status = '${status}')`

/**
 * Hands item stock from one lot to a work order (the lot and the work order are locked): same item, the owner's
 * stock for a customer's order, never more than the work order still needs or the lot holds. Used by Issue and by
 * Make work order (Item Stock).
 */
export const issueItemToWo = async (tx: Tx, data: { lotId: string; woId: string; qty: number }, issuedBy: string) => {
    const [lot] = await tx
      .select({ id: itemLots.id, itemId: itemLots.itemId, ownerType: itemLots.ownerType, customerId: itemLots.customerId, status: itemLots.status, qtyAvailable: itemLots.qtyAvailable, unit: items.unit, lotNo: itemLots.lotNo })
      .from(itemLots).innerJoin(items, eq(itemLots.itemId, items.id))
      .where(eq(itemLots.id, data.lotId)).for('update', { of: itemLots }).limit(1)
    if (!lot) throw new AppError('Lot not found', 404)
    if (lot.status !== 'AVAILABLE') throw new AppError(`Lot ${lot.lotNo} is not available for issue`, 400)

    const [wo] = await tx
      .select({ id: workOrders.id, woNo: workOrders.woNo, itemId: workOrders.itemId, status: workOrders.status, qty: workOrders.qty, customerId: sql<string | null>`(select so.customer_id from sales_orders so where so.id = ${workOrders.soId})` })
      .from(workOrders).where(eq(workOrders.id, data.woId)).for('update', { of: workOrders }).limit(1)
    if (!wo) throw new AppError('Work order not found', 404)
    if (!(OPEN_WO as readonly string[]).includes(wo.status)) throw new AppError(`Work order ${wo.woNo} is ${wo.status} — cannot issue to it`, 400)
    // The incoming item IS the item being made
    if (wo.itemId !== lot.itemId) throw new AppError(`Lot ${lot.lotNo} is a different item from work order ${wo.woNo}`, 422)
    // Customer stock is machined only for that customer
    if (lot.ownerType === 'CUSTOMER' && wo.customerId && wo.customerId !== lot.customerId) {
      throw new AppError(`Lot ${lot.lotNo} belongs to another customer than work order ${wo.woNo}`, 422)
    }
    assertWholeQty(lot.unit, data.qty, 'Issue quantity')
    // Never more than the work order needs: every piece handed out must be made, rejected or returned (the work order row is locked, so two issues can't both squeeze through)
    const alreadyIssued = await issuedQtyForWo(tx, wo.id)
    const stillNeeded = round3(Number(wo.qty) - alreadyIssued)
    if (data.qty > stillNeeded + 1e-9) {
      throw new AppError(`${wo.woNo} needs ${Number(wo.qty)} and ${alreadyIssued} are already issued — only ${Math.max(0, stillNeeded)} more can be issued`, 422)
    }
    if (data.qty > Number(lot.qtyAvailable) + 1e-9) throw new AppError(`Only ${Number(lot.qtyAvailable)} available in ${lot.lotNo}`, 400)

    const left = round3(Number(lot.qtyAvailable) - data.qty)
    await tx.update(itemLots).set({ qtyAvailable: String(left), status: left === 0 ? 'DEPLETED' : 'AVAILABLE' }).where(eq(itemLots.id, lot.id))
    const [issue] = await tx.insert(itemIssues).values({ lotId: lot.id, woId: wo.id, qty: String(data.qty), issuedBy }).returning({ id: itemIssues.id })
    await recordItemMovement(tx, {
      itemId: lot.itemId, lotId: lot.id, ownerType: lot.ownerType, customerId: lot.customerId,
      txnType: 'ISSUE', qty: -data.qty, referenceType: 'WORK_ORDER', referenceId: wo.id, referenceNo: wo.woNo, userId: issuedBy,
    })
    return { id: issue.id, lotNo: lot.lotNo, woNo: wo.woNo, qty: data.qty, balance: left }
}

export const itemStockController = {
  /** GET /item-stock-ledger — every movement of item stock, newest first, with who did it. */
  ledger: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(itemStockLedger, ['id', 'createdAt', 'txnType', 'qty', 'balanceAfter', 'ownerType', 'referenceType', 'referenceNo', 'challanNo', 'notes', 'itemId']), itemStockLedger.id)
      const q = req.query as unknown as ItemLedgerQuery
      const { page, pageSize, offset } = pageOf(q, 50)
      const where = tq.whereWith(whereOf([
        q.itemId ? eq(itemStockLedger.itemId, q.itemId) : undefined,
        q.customerId ? eq(itemStockLedger.customerId, q.customerId) : undefined,
        q.owner ? eq(itemStockLedger.ownerType, q.owner) : undefined,
        q.txnType ? eq(itemStockLedger.txnType, q.txnType) : undefined,
      ]))
      const rows = await db
        .select({
          id: itemStockLedger.id, createdAt: itemStockLedger.createdAt, txnType: itemStockLedger.txnType, qty: itemStockLedger.qty,
          balanceAfter: itemStockLedger.balanceAfter, ownerType: itemStockLedger.ownerType, referenceType: itemStockLedger.referenceType,
          referenceNo: itemStockLedger.referenceNo, challanNo: itemStockLedger.challanNo, notes: itemStockLedger.notes,
          itemId: itemStockLedger.itemId, itemCode: items.code, itemName: items.name, unit: items.unit,
          customerName: vendors.name, lotNo: itemLots.lotNo,
          doneBy: sql<string | null>`coalesce(${employees.name}, ${users.username})`, doneByCode: users.username,
        })
        .from(itemStockLedger)
        .innerJoin(items, eq(itemStockLedger.itemId, items.id))
        .leftJoin(vendors, eq(itemStockLedger.customerId, vendors.id))
        .leftJoin(itemLots, eq(itemStockLedger.lotId, itemLots.id))
        .leftJoin(users, eq(itemStockLedger.createdBy, users.id))
        .leftJoin(employees, eq(users.employeeId, employees.id))
        .where(where).orderBy(...tq.orderBy(desc(itemStockLedger.createdAt), desc(itemStockLedger.id))).limit(pageSize).offset(offset)
      const [{ total }] = await db.select({ total: count() }).from(itemStockLedger).where(where)
      paginated(res, rows, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  /**
   * GET /item-stock/work-orders/:id — issued against produced for one work order: how much item stock it was given, how
   * many pieces are good, rejected and still open, and how many are unaccounted for (issued − good − rejected − open).
   */
  workOrderReconciliation: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [wo] = await db
        .select({ id: workOrders.id, woNo: workOrders.woNo, qty: workOrders.qty, status: workOrders.status, itemId: workOrders.itemId, itemCode: items.code, itemName: items.name, unit: items.unit })
        .from(workOrders).innerJoin(items, eq(workOrders.itemId, items.id)).where(eq(workOrders.id, req.params.id)).limit(1)
      if (!wo) throw new AppError('Work order not found', 404)
      const issues = await db
        .select({
          id: itemIssues.id, lotId: itemIssues.lotId, qty: itemIssues.qty, issuedAt: itemIssues.issuedAt, lotNo: itemLots.lotNo, ownerType: itemLots.ownerType,
          customerName: vendors.name, challanNo: itemReceipts.challanNo,
          doneBy: sql<string | null>`coalesce(${employees.name}, ${users.username})`,
        })
        .from(itemIssues)
        .innerJoin(itemLots, eq(itemIssues.lotId, itemLots.id))
        .innerJoin(itemReceipts, eq(itemLots.receiptId, itemReceipts.id))
        .leftJoin(vendors, eq(itemLots.customerId, vendors.id))
        .leftJoin(users, eq(itemIssues.issuedBy, users.id))
        .leftJoin(employees, eq(users.employeeId, employees.id))
        .where(eq(itemIssues.woId, wo.id)).orderBy(desc(itemIssues.issuedAt))
      const [pc] = await db
        .select({
          total: sql<number>`count(*)::int`,
          good: sql<number>`count(*) filter (where ${productionPieces.status} = 'OK')::int`,
          rejected: sql<number>`count(*) filter (where ${productionPieces.status} in ('REJECTED', 'SCRAPPED'))::int`,
          open: sql<number>`count(*) filter (where ${productionPieces.status} in ('IN_PROCESS', 'REWORK'))::int`,
          returned: sql<number>`count(*) filter (where ${productionPieces.status} = 'RETURNED')::int`,
        })
        .from(productionPieces).innerJoin(productionLots, eq(productionPieces.lotId, productionLots.id)).where(eq(productionLots.woId, wo.id))
      const issued = round3(issues.reduce((s, i) => s + Number(i.qty), 0))
      const good = Number(pc?.good ?? 0), rejected = Number(pc?.rejected ?? 0), open = Number(pc?.open ?? 0), returned = Number(pc?.returned ?? 0)
      success(res, {
        workOrder: { ...wo, qty: Number(wo.qty) },
        issued, good, rejected, open, returned,
        // Issued minus every piece that is accounted for. Positive = pieces we gave out but cannot find in production.
        unaccounted: round3(issued - good - rejected - open - returned),
        issues,
      })
    } catch (err) { next(err) }
  },

  /** POST /item-receipts — books an inward challan: one lot per accepted line, owned by the shop or the customer. */
  receive: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as ReceiveItemsInput
      const createdBy = req.user!.userId
      const isCustomer = data.source === 'CUSTOMER'

      if (isCustomer) {
        const [c] = await db.select({ id: vendors.id, isActive: vendors.isActive }).from(vendors).where(eq(vendors.id, data.customerId!)).limit(1)
        if (!c) throw new AppError('Customer not found', 404)
        if (!c.isActive) throw new AppError('Customer is inactive', 400)
      } else {
        const [v] = await db.select({ id: vendors.id, isActive: vendors.isActive }).from(vendors).where(eq(vendors.id, data.vendorId!)).limit(1)
        if (!v) throw new AppError('Vendor not found', 404)
        if (!v.isActive) throw new AppError('Vendor is inactive', 400)
      }

      const rows = await db
        .select({ id: items.id, code: items.code, unit: items.unit, itemType: items.itemType, customerId: items.customerId, isActive: items.isActive, status: items.status })
        .from(items).where(inArray(items.id, data.items.map(i => i.itemId)))
      const itemById = new Map(rows.map(r => [r.id, r]))
      for (const l of data.items) {
        const it = itemById.get(l.itemId)
        if (!it) throw new AppError('Item not found', 404)
        if (!it.isActive) throw new AppError(`${it.code} is inactive`, 400)
        // Job-work items come from the customer, in-house items from vendors — the type fixes the source
        if (isCustomer && it.itemType !== 'JOB_WORK') throw new AppError(`${it.code} is an in-house item — it is bought from a vendor, not received from a customer`, 422)
        if (!isCustomer && it.itemType !== 'IN_HOUSE') throw new AppError(`${it.code} is a job-work item — it comes from the customer on their challan, not from a vendor`, 422)
        // A job-work item belongs to one customer: only that customer can send it
        if (isCustomer && it.customerId && it.customerId !== data.customerId) throw new AppError(`${it.code} belongs to a different customer`, 422)
        assertWholeQty(it.unit, l.qtyReceived, `${it.code} received quantity`)
        assertWholeQty(it.unit, l.qtyAccepted, `${it.code} accepted quantity`)
        assertWholeQty(it.unit, l.qtyRejected, `${it.code} rejected quantity`)
      }

      // Friendly message before the unique index (sender + challan, case-insensitive) would answer with a bare 409
      const senderId = isCustomer ? data.customerId! : data.vendorId!
      const [dup] = await db
        .select({ receiptNo: itemReceipts.receiptNo })
        .from(itemReceipts)
        .where(and(
          eq(itemReceipts.source, data.source),
          sql`coalesce(${itemReceipts.vendorId}, ${itemReceipts.customerId}) = ${senderId}`,
          sql`lower(${itemReceipts.challanNo}) = lower(${data.challanNo})`,
        ))
        .limit(1)
      if (dup) throw new AppError(`Challan ${data.challanNo} is already booked as ${dup.receiptNo}`, 409)

      const receiptNo = await generateNumber('ITEM_RECEIPT')
      const result = await db.transaction(async (tx) => {
        const [receipt] = await tx.insert(itemReceipts).values({
          receiptNo, source: data.source,
          vendorId: isCustomer ? null : data.vendorId, customerId: isCustomer ? data.customerId : null,
          challanNo: data.challanNo, challanDate: data.challanDate!, vehicleNo: data.vehicleNo, notes: data.notes, createdBy,
        }).returning({ id: itemReceipts.id, receiptNo: itemReceipts.receiptNo })

        for (const l of data.items) {
          let lotId: string | null = null
          if (l.qtyAccepted > 0) {
            const [lot] = await tx.insert(itemLots).values({
              lotNo: await generateNumber('ITEM_LOT', tx), itemId: l.itemId,
              ownerType: isCustomer ? 'CUSTOMER' : 'OWN', customerId: isCustomer ? data.customerId : null,
              receiptId: receipt.id, qtyReceived: String(l.qtyAccepted), qtyAvailable: String(l.qtyAccepted),
              storageLocation: l.storageLocation, supplierLotNo: l.supplierLotNo, status: 'AVAILABLE',
            }).returning({ id: itemLots.id })
            lotId = lot.id
            await recordItemMovement(tx, {
              itemId: l.itemId, lotId: lot.id, ownerType: isCustomer ? 'CUSTOMER' : 'OWN', customerId: isCustomer ? data.customerId! : null,
              txnType: 'RECEIPT', qty: l.qtyAccepted, referenceType: 'ITEM_RECEIPT', referenceId: receipt.id, referenceNo: receipt.receiptNo,
              challanNo: data.challanNo, notes: l.qtyRejected > 0 ? `${l.qtyRejected} rejected: ${l.rejectionReason}` : null, userId: createdBy,
            })
          }
          await tx.insert(itemReceiptLines).values({
            receiptId: receipt.id, itemId: l.itemId, qtyReceived: String(l.qtyReceived), qtyAccepted: String(l.qtyAccepted),
            qtyRejected: String(l.qtyRejected), rejectionReason: l.rejectionReason, lotId,
          })
        }
        return receipt
      })
      success(res, result, 'Items received', 201)
    } catch (err) { next(err) }
  },

  /** GET /item-receipts */
  listReceipts: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(itemReceipts, ['id', 'receiptNo', 'source', 'challanNo', 'challanDate', 'vehicleNo', 'createdAt']), itemReceipts.id)
      const q = req.query as unknown as ItemReceiptListQuery
      const { page, pageSize, offset } = pageOf(q)
      const where = tq.whereWith(whereOf([
        q.source ? eq(itemReceipts.source, q.source) : undefined,
        q.customerId ? eq(itemReceipts.customerId, q.customerId) : undefined,
        q.vendorId ? eq(itemReceipts.vendorId, q.vendorId) : undefined,
      ]))
      const rows = await db
        .select({
          id: itemReceipts.id, receiptNo: itemReceipts.receiptNo, source: itemReceipts.source, challanNo: itemReceipts.challanNo,
          challanDate: itemReceipts.challanDate, vehicleNo: itemReceipts.vehicleNo, createdAt: itemReceipts.createdAt,
          vendorName: vendors.name, customerName: customerParty.name,
          lineCount: sql<number>`(select count(*)::int from ${itemReceiptLines} l where l.receipt_id = ${itemReceipts.id})`,
          totalQty: sql<string>`(select coalesce(sum(l.qty_accepted), 0)::text from ${itemReceiptLines} l where l.receipt_id = ${itemReceipts.id})`,
        })
        .from(itemReceipts)
        .leftJoin(vendors, eq(itemReceipts.vendorId, vendors.id))
        .leftJoin(customerParty, eq(itemReceipts.customerId, customerParty.id))
        .where(where).orderBy(...tq.orderBy(desc(itemReceipts.createdAt))).limit(pageSize).offset(offset)
      const [{ total }] = await db.select({ total: count() }).from(itemReceipts).where(where)
      paginated(res, rows.map(({ vendorName, customerName, ...r }) => ({ ...r, party: customerName ?? vendorName ?? null })), Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  /** GET /item-receipts/:id */
  getReceipt: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [r] = await db
        .select({
          id: itemReceipts.id, receiptNo: itemReceipts.receiptNo, source: itemReceipts.source, challanNo: itemReceipts.challanNo,
          challanDate: itemReceipts.challanDate, vehicleNo: itemReceipts.vehicleNo, notes: itemReceipts.notes, createdAt: itemReceipts.createdAt,
          vendorName: vendors.name, customerName: customerParty.name,
        })
        .from(itemReceipts)
        .leftJoin(vendors, eq(itemReceipts.vendorId, vendors.id))
        .leftJoin(customerParty, eq(itemReceipts.customerId, customerParty.id))
        .where(eq(itemReceipts.id, req.params.id)).limit(1)
      if (!r) throw new AppError('Receipt not found', 404)
      const lines = await db
        .select({
          id: itemReceiptLines.id, itemId: itemReceiptLines.itemId, itemCode: items.code, itemName: items.name, unit: items.unit,
          qtyReceived: itemReceiptLines.qtyReceived, qtyAccepted: itemReceiptLines.qtyAccepted, qtyRejected: itemReceiptLines.qtyRejected,
          rejectionReason: itemReceiptLines.rejectionReason, lotId: itemReceiptLines.lotId,
        })
        .from(itemReceiptLines).innerJoin(items, eq(itemReceiptLines.itemId, items.id))
        .where(eq(itemReceiptLines.receiptId, r.id))
      const { vendorName, customerName, ...head } = r
      success(res, { ...head, party: customerName ?? vendorName ?? null, lines })
    } catch (err) { next(err) }
  },

  /** GET /item-lots — item stock with its owner; `owner=CUSTOMER` is the customers' material on hand. */
  listLots: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(itemLots, ['id', 'lotNo', 'itemId', 'ownerType', 'customerId', 'qtyReceived', 'qtyAvailable', 'status', 'storageLocation', 'createdAt']), itemLots.id)
      const q = req.query as unknown as ItemLotListQuery
      const { page, pageSize, offset } = pageOf(q)
      const where = tq.whereWith(whereOf([
        q.itemId ? eq(itemLots.itemId, q.itemId) : undefined,
        q.customerId ? eq(itemLots.customerId, q.customerId) : undefined,
        q.owner ? eq(itemLots.ownerType, q.owner) : undefined,
        q.search ? sql`(${items.code} ilike ${'%' + q.search + '%'} or ${items.name} ilike ${'%' + q.search + '%'} or ${itemLots.lotNo} ilike ${'%' + q.search + '%'})` : undefined,
      ]))
      const rows = await db
        .select({
          id: itemLots.id, lotNo: itemLots.lotNo, itemId: itemLots.itemId, itemCode: items.code, itemName: items.name, unit: items.unit,
          ownerType: itemLots.ownerType, customerId: itemLots.customerId, customerName: vendors.name,
          qtyReceived: itemLots.qtyReceived, qtyAvailable: itemLots.qtyAvailable, status: itemLots.status,
          storageLocation: itemLots.storageLocation, supplierLotNo: itemLots.supplierLotNo, certificateFile: itemLots.certificateFile, receiptNo: itemReceipts.receiptNo, challanNo: itemReceipts.challanNo,
          challanDate: itemReceipts.challanDate, createdAt: itemLots.createdAt,
          // Issued from this lot to work orders still open: which work order, which production lot, how many
          inProduction: sql<{ woId: string; woNo: string; lotNo: string | null; status: string; qty: number }[]>`coalesce((
            select json_agg(x order by x."woNo") from (
              select w.id as "woId", w.wo_no as "woNo", coalesce((select pl.lot_no from production_lots pl where pl.wo_id = w.id order by pl.created_at limit 1), w.lot_no) as "lotNo",
                     w.status as "status", sum(ii.qty)::float as "qty"
              from item_issues ii join work_orders w on w.id = ii.wo_id
              where ii.lot_id = "item_lots"."id" and w.status not in ('COMPLETED', 'CLOSED', 'CANCELLED')
              group by w.id having sum(ii.qty) > 0
            ) x), '[]'::json)`,
          // Every batch made from this lot (work orders it fed, finished ones too): batch no., pieces taken, OK, rejected
          batches: sql<{ woId: string; woNo: string; batchNo: string | null; status: string; qty: number; ok: number; rejected: number; woQty: number; ready: number; inFg: number; dispatched: number; fgTotal: number; returned: number }[]>`coalesce((
            select json_agg(x order by x."ready" > 0 desc, x."at" desc) from (
              select w.id as "woId", w.wo_no as "woNo", coalesce((select pl.lot_no from production_lots pl where pl.wo_id = w.id order by pl.created_at limit 1), w.lot_no) as "batchNo",
                     w.status as "status", sum(ii.qty)::float as "qty", w.qty_completed::float as "ok", w.qty_rejected::float as "rejected", w.qty::float as "woQty",
                     min(ii.issued_at) as "at",
                     ${sql.raw(READY_SQL)}::float as "ready", ${sql.raw(FG_SQL('AVAILABLE'))}::float as "inFg", ${sql.raw(FG_SQL('DISPATCHED'))}::float as "dispatched",
                     (select coalesce(sum(fg.qty), 0) from finished_goods fg where fg.wo_id = w.id)::float as "fgTotal",
                     (select coalesce(sum(mr.qty), 0) from material_returns mr where mr.wo_id = w.id)::float as "returned"
              from item_issues ii join work_orders w on w.id = ii.wo_id
              where ii.lot_id = "item_lots"."id"
              group by w.id having sum(ii.qty) > 0
            ) x), '[]'::json)`,
        })
        .from(itemLots)
        .innerJoin(items, eq(itemLots.itemId, items.id))
        .innerJoin(itemReceipts, eq(itemLots.receiptId, itemReceipts.id))
        .leftJoin(vendors, eq(itemLots.customerId, vendors.id))
        .where(where).orderBy(...tq.orderBy(desc(itemLots.createdAt))).limit(pageSize).offset(offset)
      const [{ total }] = await db.select({ total: count() }).from(itemLots)
        .innerJoin(items, eq(itemLots.itemId, items.id)).where(where)
      paginated(res, rows, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  /** GET /item-lots/by-item — one line per item: pieces received, in the store, in production, made OK, rejected */
  byItem: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = req.query as unknown as ItemLotListQuery
      const { page, pageSize, offset } = pageOf(q)
      const where = whereOf([
        q.itemId ? eq(itemLots.itemId, q.itemId) : undefined,
        q.customerId ? eq(itemLots.customerId, q.customerId) : undefined,
        q.owner ? eq(itemLots.ownerType, q.owner) : undefined,
        q.search ? sql`(${items.code} ilike ${'%' + q.search + '%'} or ${items.name} ilike ${'%' + q.search + '%'} or ${items.customerPartNo} ilike ${'%' + q.search + '%'}
          or ${itemLots.lotNo} ilike ${'%' + q.search + '%'})` : undefined,
      ])
      // Work orders fed from the item's lots (each once): what is in production and what came out of them
      const fed = sql`(select w.id, w.status, w.qty_completed, w.qty_rejected, sum(ii.qty) as issued,
        ${sql.raw(READY_SQL)} as ready, ${sql.raw(FG_SQL('AVAILABLE'))} as in_fg, ${sql.raw(FG_SQL('DISPATCHED'))} as dispatched
        from item_issues ii join item_lots l2 on l2.id = ii.lot_id join work_orders w on w.id = ii.wo_id
        where l2.item_id = ${items.id} group by w.id)`
      const rows = await db
        .select({
          itemId: items.id, code: items.code, name: items.name, unit: items.unit, customerPartNo: items.customerPartNo, drawingNo: items.drawingNo,
          lots: sql<number>`count(*)::int`,
          openLots: sql<number>`(count(*) filter (where ${itemLots.qtyAvailable} > 0))::int`,
          received: sql<number>`sum(${itemLots.qtyReceived})::float`,
          inStore: sql<number>`sum(${itemLots.qtyAvailable})::float`,
          owners: sql<string | null>`string_agg(distinct case when ${itemLots.ownerType} = 'CUSTOMER' then ${vendors.name} else 'Own' end, ', ')`,
          inProduction: sql<number>`coalesce((select sum(f.issued) from ${fed} f where f.status not in ('COMPLETED', 'CLOSED', 'CANCELLED')), 0)::float`,
          madeOk: sql<number>`coalesce((select sum(f.qty_completed) from ${fed} f), 0)::float`,
          rejected: sql<number>`coalesce((select sum(f.qty_rejected) from ${fed} f), 0)::float`,
          workOrders: sql<number>`coalesce((select count(*) from ${fed} f where f.status not in ('COMPLETED', 'CLOSED', 'CANCELLED')), 0)::int`,
          ready: sql<number>`coalesce((select sum(f.ready) from ${fed} f), 0)::float`,
          readyBatches: sql<number>`coalesce((select count(*) from ${fed} f where f.ready > 0), 0)::int`,
          inFg: sql<number>`coalesce((select sum(f.in_fg) from ${fed} f), 0)::float`,
          dispatched: sql<number>`coalesce((select sum(f.dispatched) from ${fed} f), 0)::float`,
          // Sent back to the customer on return challans (from work orders part-way, or unworked from a lot)
          returned: sql<number>`coalesce((select sum(mr.qty) from material_returns mr where mr.item_id = ${items.id}), 0)::float`,
          lastIn: sql<Date>`max(${itemLots.createdAt})`.mapWith(itemLots.createdAt),
        })
        .from(itemLots)
        .innerJoin(items, eq(itemLots.itemId, items.id))
        .leftJoin(vendors, eq(itemLots.customerId, vendors.id))
        .where(where)
        .groupBy(items.id)
        .orderBy(desc(sql`max(${itemLots.createdAt})`))
        .limit(pageSize).offset(offset)
      const [{ total }] = await db.select({ total: sql<number>`count(distinct ${itemLots.itemId})::int` }).from(itemLots)
        .innerJoin(items, eq(itemLots.itemId, items.id)).leftJoin(vendors, eq(itemLots.customerId, vendors.id)).where(where)
      paginated(res, rows, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  /** POST /item-issues — hands stock to a work order for machining. A customer's stock only goes to that customer's order. */
  issue: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as IssueItemInput
      const issuedBy = req.user!.userId
      const result = await db.transaction((tx) => issueItemToWo(tx, data, issuedBy))
      success(res, result, 'Issued to work order', 201)
    } catch (err) { next(err) }
  },

  /** POST /item-issues/return — pieces go back to their lot; only from a work order that has not started. */
  returnToStore: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as ReturnItemInput
      const userId = req.user!.userId
      const result = await db.transaction(async (tx) => {
        const [wo] = await tx.select({ woNo: workOrders.woNo, status: workOrders.status }).from(workOrders).where(eq(workOrders.id, data.woId)).for('update').limit(1)
        if (!wo) throw new AppError('Work order not found', 404)
        if (!['PLANNED', 'CANCELLED'].includes(wo.status)) throw new AppError(`${wo.woNo} is ${wo.status}: pieces cannot go back once it has been released`, 409)
        const [lot] = await tx.select({ id: itemLots.id, lotNo: itemLots.lotNo, itemId: itemLots.itemId, ownerType: itemLots.ownerType, customerId: itemLots.customerId, qtyAvailable: itemLots.qtyAvailable, status: itemLots.status, unit: items.unit })
          .from(itemLots).innerJoin(items, eq(itemLots.itemId, items.id)).where(eq(itemLots.id, data.lotId)).for('update', { of: itemLots }).limit(1)
        if (!lot) throw new AppError('Lot not found', 404)
        assertWholeQty(lot.unit, data.qty, 'Return quantity')
        const [row] = await tx.select({ net: sql<string>`coalesce(sum(${itemIssues.qty}), 0)` }).from(itemIssues)
          .where(and(eq(itemIssues.woId, data.woId), eq(itemIssues.lotId, data.lotId)))
        const net = Number(row?.net ?? 0)
        if (data.qty > net + 1e-9) throw new AppError(`Only ${net} from ${lot.lotNo} are on ${wo.woNo}`, 422)
        const left = round3(Number(lot.qtyAvailable) + data.qty)
        await tx.update(itemLots).set({ qtyAvailable: String(left), status: 'AVAILABLE' }).where(eq(itemLots.id, lot.id))
        // A minus row: what a work order holds is always the sum of its rows
        await tx.insert(itemIssues).values({ lotId: lot.id, woId: data.woId, qty: String(-data.qty), issuedBy: userId })
        await recordItemMovement(tx, {
          itemId: lot.itemId, lotId: lot.id, ownerType: lot.ownerType, customerId: lot.customerId, txnType: 'ADJUSTMENT', qty: data.qty,
          referenceType: 'WORK_ORDER', referenceId: data.woId, referenceNo: wo.woNo, notes: `Returned to store: ${data.reason}`, userId,
        })
        return { lotNo: lot.lotNo, woNo: wo.woNo, qty: data.qty, balance: left }
      })
      success(res, result, 'Returned to store')
    } catch (err) { next(err) }
  },

  /** POST /item-lots/:id/adjust — a counted correction; the reason stays in the ledger. */
  adjustLot: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as AdjustItemLotInput
      const userId = req.user!.userId
      const result = await db.transaction(async (tx) => {
        const [lot] = await tx.select({ id: itemLots.id, lotNo: itemLots.lotNo, itemId: itemLots.itemId, ownerType: itemLots.ownerType, customerId: itemLots.customerId, qtyAvailable: itemLots.qtyAvailable, unit: items.unit })
          .from(itemLots).innerJoin(items, eq(itemLots.itemId, items.id)).where(eq(itemLots.id, req.params.id)).for('update', { of: itemLots }).limit(1)
        if (!lot) throw new AppError('Lot not found', 404)
        assertWholeQty(lot.unit, Math.abs(data.delta), 'Adjustment')
        const left = round3(Number(lot.qtyAvailable) + data.delta)
        if (left < 0) throw new AppError(`Only ${Number(lot.qtyAvailable)} in ${lot.lotNo}: it cannot go below zero`, 422)
        await tx.update(itemLots).set({ qtyAvailable: String(left), status: left === 0 ? 'DEPLETED' : 'AVAILABLE' }).where(eq(itemLots.id, lot.id))
        await recordItemMovement(tx, {
          itemId: lot.itemId, lotId: lot.id, ownerType: lot.ownerType, customerId: lot.customerId, txnType: 'ADJUSTMENT', qty: data.delta,
          referenceType: 'MANUAL', referenceId: lot.id, referenceNo: lot.lotNo, notes: data.reason, userId,
        })
        return { lotNo: lot.lotNo, balance: left }
      })
      success(res, result, 'Stock corrected')
    } catch (err) { next(err) }
  },

  /**
   * GET /item-ledger/customers/:id — what one customer has sent, what is machined, what is left, per item and challan.
   * received = accepted at the gate; issued = handed to work orders; balance = still on the shelf.
   */
  customerLedger: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const customerId = req.params.id
      const [cust] = await db.select({ id: vendors.id, name: vendors.name, code: vendors.code }).from(vendors).where(eq(vendors.id, customerId)).limit(1)
      if (!cust) throw new AppError('Customer not found', 404)
      const rows = await db
        .select({
          itemId: itemLots.itemId, itemCode: items.code, itemName: items.name, unit: items.unit,
          received: sql<string>`coalesce(sum(${itemLots.qtyReceived}), 0)::text`,
          onHand: sql<string>`coalesce(sum(${itemLots.qtyAvailable}), 0)::text`,
          issued: sql<string>`coalesce((select sum(ii.qty) from ${itemIssues} ii where ii.lot_id in (select il.id from ${itemLots} il where il.item_id = ${itemLots.itemId} and il.customer_id = ${customerId})), 0)::text`,
          lots: sql<number>`count(*)::int`,
          oldest: sql<Date | null>`min(${itemReceipts.challanDate})`,
        })
        .from(itemLots)
        .innerJoin(items, eq(itemLots.itemId, items.id))
        .innerJoin(itemReceipts, eq(itemLots.receiptId, itemReceipts.id))
        .where(and(eq(itemLots.customerId, customerId), eq(itemLots.ownerType, 'CUSTOMER')))
        .groupBy(itemLots.itemId, items.code, items.name, items.unit)
        .orderBy(items.code)
      const lines = rows.map(r => {
        const received = Number(r.received), onHand = Number(r.onHand)
        const oldest = r.oldest ? new Date(r.oldest) : null
        return {
          ...r, received, onHand, issued: Number(r.issued),
          // Days the oldest lot of this item has been with us (job-work material must not sit for ever)
          oldestDays: oldest && onHand > 0 ? Math.floor((Date.now() - oldest.getTime()) / 86_400_000) : null,
        }
      })
      success(res, { customer: cust, lines })
    } catch (err) { next(err) }
  },
}
