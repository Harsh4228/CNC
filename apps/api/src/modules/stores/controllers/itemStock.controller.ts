import { Request, Response, NextFunction } from 'express'
import { eq, and, desc, count, sql, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  items, vendors, customers, workOrders, itemReceipts, itemReceiptLines, itemLots, itemIssues,
} from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { assertWholeQty } from '@/utils/units'
import { AppError } from '@/middleware/errorHandler'
import { success, paginated } from '@/utils/response'
import type { ReceiveItemsInput, IssueItemInput, ItemLotListQuery, ItemReceiptListQuery } from '../itemStock.validation'
import { pageOf, whereOf, round3 } from '../stores.helpers'

// Items are counted in the item's own unit (pieces for a casting, kg for a bar-like item).
// An item is either the shop's own stock (bought from a vendor) or a customer's (job work, sent on their challan).

const OPEN_WO = ['PLANNED', 'RELEASED', 'IN_PROGRESS', 'ON_HOLD'] as const

export const itemStockController = {
  /** POST /item-receipts — books an inward challan: one lot per accepted line, owned by the shop or the customer. */
  receive: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as ReceiveItemsInput
      const createdBy = req.user!.userId
      const isCustomer = data.source === 'CUSTOMER'

      if (isCustomer) {
        const [c] = await db.select({ id: customers.id, isActive: customers.isActive }).from(customers).where(eq(customers.id, data.customerId!)).limit(1)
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
              storageLocation: l.storageLocation, status: 'AVAILABLE',
            }).returning({ id: itemLots.id })
            lotId = lot.id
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
      const q = req.query as unknown as ItemReceiptListQuery
      const { page, pageSize, offset } = pageOf(q)
      const where = whereOf([
        q.source ? eq(itemReceipts.source, q.source) : undefined,
        q.customerId ? eq(itemReceipts.customerId, q.customerId) : undefined,
        q.vendorId ? eq(itemReceipts.vendorId, q.vendorId) : undefined,
      ])
      const rows = await db
        .select({
          id: itemReceipts.id, receiptNo: itemReceipts.receiptNo, source: itemReceipts.source, challanNo: itemReceipts.challanNo,
          challanDate: itemReceipts.challanDate, vehicleNo: itemReceipts.vehicleNo, createdAt: itemReceipts.createdAt,
          vendorName: vendors.name, customerName: customers.name,
          lineCount: sql<number>`(select count(*)::int from ${itemReceiptLines} l where l.receipt_id = ${itemReceipts.id})`,
          totalQty: sql<string>`(select coalesce(sum(l.qty_accepted), 0)::text from ${itemReceiptLines} l where l.receipt_id = ${itemReceipts.id})`,
        })
        .from(itemReceipts)
        .leftJoin(vendors, eq(itemReceipts.vendorId, vendors.id))
        .leftJoin(customers, eq(itemReceipts.customerId, customers.id))
        .where(where).orderBy(desc(itemReceipts.createdAt)).limit(pageSize).offset(offset)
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
          vendorName: vendors.name, customerName: customers.name,
        })
        .from(itemReceipts)
        .leftJoin(vendors, eq(itemReceipts.vendorId, vendors.id))
        .leftJoin(customers, eq(itemReceipts.customerId, customers.id))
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
      const q = req.query as unknown as ItemLotListQuery
      const { page, pageSize, offset } = pageOf(q)
      const where = whereOf([
        q.itemId ? eq(itemLots.itemId, q.itemId) : undefined,
        q.customerId ? eq(itemLots.customerId, q.customerId) : undefined,
        q.owner ? eq(itemLots.ownerType, q.owner) : undefined,
        q.search ? sql`(${items.code} ilike ${'%' + q.search + '%'} or ${items.name} ilike ${'%' + q.search + '%'} or ${itemLots.lotNo} ilike ${'%' + q.search + '%'})` : undefined,
      ])
      const rows = await db
        .select({
          id: itemLots.id, lotNo: itemLots.lotNo, itemId: itemLots.itemId, itemCode: items.code, itemName: items.name, unit: items.unit,
          ownerType: itemLots.ownerType, customerId: itemLots.customerId, customerName: customers.name,
          qtyReceived: itemLots.qtyReceived, qtyAvailable: itemLots.qtyAvailable, status: itemLots.status,
          storageLocation: itemLots.storageLocation, receiptNo: itemReceipts.receiptNo, challanNo: itemReceipts.challanNo,
          challanDate: itemReceipts.challanDate, createdAt: itemLots.createdAt,
        })
        .from(itemLots)
        .innerJoin(items, eq(itemLots.itemId, items.id))
        .innerJoin(itemReceipts, eq(itemLots.receiptId, itemReceipts.id))
        .leftJoin(customers, eq(itemLots.customerId, customers.id))
        .where(where).orderBy(desc(itemLots.createdAt)).limit(pageSize).offset(offset)
      const [{ total }] = await db.select({ total: count() }).from(itemLots)
        .innerJoin(items, eq(itemLots.itemId, items.id)).where(where)
      paginated(res, rows, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  /** POST /item-issues — hands stock to a work order for machining. A customer's stock only goes to that customer's order. */
  issue: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as IssueItemInput
      const issuedBy = req.user!.userId
      const result = await db.transaction(async (tx) => {
        const [lot] = await tx
          .select({ id: itemLots.id, itemId: itemLots.itemId, ownerType: itemLots.ownerType, customerId: itemLots.customerId, status: itemLots.status, qtyAvailable: itemLots.qtyAvailable, unit: items.unit, lotNo: itemLots.lotNo })
          .from(itemLots).innerJoin(items, eq(itemLots.itemId, items.id))
          .where(eq(itemLots.id, data.lotId)).for('update', { of: itemLots }).limit(1)
        if (!lot) throw new AppError('Lot not found', 404)
        if (lot.status !== 'AVAILABLE') throw new AppError(`Lot ${lot.lotNo} is not available for issue`, 400)

        const [wo] = await tx
          .select({ id: workOrders.id, woNo: workOrders.woNo, itemId: workOrders.itemId, status: workOrders.status, customerId: sql<string | null>`(select so.customer_id from sales_orders so where so.id = ${workOrders.soId})` })
          .from(workOrders).where(eq(workOrders.id, data.woId)).limit(1)
        if (!wo) throw new AppError('Work order not found', 404)
        if (!(OPEN_WO as readonly string[]).includes(wo.status)) throw new AppError(`Work order ${wo.woNo} is ${wo.status} — cannot issue to it`, 400)
        // The incoming item IS the item being made
        if (wo.itemId !== lot.itemId) throw new AppError(`Lot ${lot.lotNo} is a different item from work order ${wo.woNo}`, 422)
        // Customer stock is machined only for that customer
        if (lot.ownerType === 'CUSTOMER' && wo.customerId && wo.customerId !== lot.customerId) {
          throw new AppError(`Lot ${lot.lotNo} belongs to another customer than work order ${wo.woNo}`, 422)
        }
        assertWholeQty(lot.unit, data.qty, 'Issue quantity')
        if (data.qty > Number(lot.qtyAvailable) + 1e-9) throw new AppError(`Only ${Number(lot.qtyAvailable)} available in ${lot.lotNo}`, 400)

        const left = round3(Number(lot.qtyAvailable) - data.qty)
        await tx.update(itemLots).set({ qtyAvailable: String(left), status: left === 0 ? 'DEPLETED' : 'AVAILABLE' }).where(eq(itemLots.id, lot.id))
        const [issue] = await tx.insert(itemIssues).values({ lotId: lot.id, woId: wo.id, qty: String(data.qty), issuedBy }).returning({ id: itemIssues.id })
        return { id: issue.id, lotNo: lot.lotNo, woNo: wo.woNo, qty: data.qty, balance: left }
      })
      success(res, result, 'Issued to work order', 201)
    } catch (err) { next(err) }
  },

  /**
   * GET /item-ledger/customers/:id — what one customer has sent, what is machined, what is left, per item and challan.
   * received = accepted at the gate; issued = handed to work orders; balance = still on the shelf.
   */
  customerLedger: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const customerId = req.params.id
      const [cust] = await db.select({ id: customers.id, name: customers.name, code: customers.code }).from(customers).where(eq(customers.id, customerId)).limit(1)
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
