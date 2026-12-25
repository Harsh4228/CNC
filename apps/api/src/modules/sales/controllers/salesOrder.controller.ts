import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, ilike, or, inArray, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { quotations, salesOrders, soItems, items, vendors } from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { assertItemsForCustomer } from '@/modules/master/itemRules'
import { AppError } from '@/middleware/errorHandler'
import { success, paginated } from '@/utils/response'
import type { CreateSalesOrder, UpdateSalesOrder, SoItemInput, ListParams } from '../sales.validation'
import { round, num, pct, pageOf, whereOf, nonEmpty, customerRef, itemRef, assertActiveCustomer } from '../sales.helpers'

type SoStatus = typeof salesOrders.$inferSelect['status']

const assertOpenSalesOrder = async (soId: string, action: string) => {
  const [so] = await db.select({ status: salesOrders.status }).from(salesOrders).where(eq(salesOrders.id, soId)).limit(1)
  if (!so) throw new AppError('Sales order not found', 404)
  if (so.status !== 'OPEN' && so.status !== 'IN_PROGRESS') throw new AppError(`Can only ${action} a sales order before its goods are dispatched`, 400)
}

/** Ordered / dispatched totals per sales order (one grouped query for a page of orders). */
const soQtyTotals = async (soIds: string[]) => {
  if (!soIds.length) return new Map<string, { itemCount: number; totalQty: number; dispatchedQty: number }>()
  const rows = await db
    .select({
      soId: soItems.soId,
      itemCount: count(),
      totalQty: sql<string>`coalesce(sum(${soItems.qty}), 0)`,
      dispatchedQty: sql<string>`coalesce(sum(${soItems.qtyDispatched}), 0)`,
    })
    .from(soItems)
    .where(inArray(soItems.soId, soIds))
    .groupBy(soItems.soId)
  return new Map(rows.map(r => [r.soId, { itemCount: Number(r.itemCount), totalQty: num(r.totalQty), dispatchedQty: num(r.dispatchedQty) }]))
}

export const salesOrderController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, {
        ...tableColumns(salesOrders, ['id', 'soNo', 'customerId', 'quotationId', 'customerPoNo', 'soDate', 'deliveryDate', 'status', 'createdAt']),
        'customer.name': vendors.name, 'customer.code': vendors.code,
      }, salesOrders.id)
      const params = req.query as unknown as ListParams
      const { page, pageSize, offset } = pageOf(params)
      const where = tq.whereWith(whereOf([
        params.customerId ? eq(salesOrders.customerId, params.customerId) : undefined,
        params.status ? eq(salesOrders.status, params.status as SoStatus) : undefined,
        params.search
          ? or(
            ilike(salesOrders.soNo, `%${params.search}%`),
            ilike(salesOrders.customerPoNo, `%${params.search}%`),
            ilike(vendors.name, `%${params.search}%`),
          )
          : undefined,
      ]))

      const rows = await db
        .select({
          id: salesOrders.id,
          soNo: salesOrders.soNo,
          customerId: salesOrders.customerId,
          quotationId: salesOrders.quotationId,
          customerPoNo: salesOrders.customerPoNo,
          soDate: salesOrders.soDate,
          deliveryDate: salesOrders.deliveryDate,
          status: salesOrders.status,
          createdAt: salesOrders.createdAt,
          customerName: vendors.name,
          customerCode: vendors.code,
        })
        .from(salesOrders)
        .leftJoin(vendors, eq(salesOrders.customerId, vendors.id))
        .where(where)
        .limit(pageSize)
        .offset(offset)
        .orderBy(...tq.orderBy(desc(salesOrders.createdAt)))

      const totals = await soQtyTotals(rows.map(r => r.id))
      const [{ total }] = await db
        .select({ total: count() })
        .from(salesOrders)
        .leftJoin(vendors, eq(salesOrders.customerId, vendors.id))
        .where(where)

      const itemsOut = rows.map(({ customerName, customerCode, ...s }) => {
        const t = totals.get(s.id) ?? { itemCount: 0, totalQty: 0, dispatchedQty: 0 }
        return {
          ...s,
          customer: customerRef(s.customerId, customerName, customerCode),
          itemCount: t.itemCount,
          totalQty: t.totalQty,
          dispatchedQty: t.dispatchedQty,
          dispatchPct: pct(t.dispatchedQty, t.totalQty),
        }
      })
      paginated(res, itemsOut, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [so] = await db
        .select({
          id: salesOrders.id,
          soNo: salesOrders.soNo,
          customerId: salesOrders.customerId,
          quotationId: salesOrders.quotationId,
          customerPoNo: salesOrders.customerPoNo,
          soDate: salesOrders.soDate,
          deliveryDate: salesOrders.deliveryDate,
          status: salesOrders.status,
          notes: salesOrders.notes,
          createdAt: salesOrders.createdAt,
          customerName: vendors.name,
          customerGstNumber: vendors.gstNumber,
        })
        .from(salesOrders)
        .leftJoin(vendors, eq(salesOrders.customerId, vendors.id))
        .where(eq(salesOrders.id, id))
        .limit(1)
      if (!so) throw new AppError('Sales order not found', 404)

      const itemRows = await db
        .select({
          id: soItems.id,
          itemId: soItems.itemId,
          qty: soItems.qty,
          qtyDispatched: soItems.qtyDispatched,
          unitPrice: soItems.unitPrice,
          drawingRev: soItems.drawingRev,
          deliveryDate: soItems.deliveryDate,
          itemName: items.name,
          itemCode: items.code,
          itemType: items.itemType,
        })
        .from(soItems)
        .leftJoin(items, eq(soItems.itemId, items.id))
        .where(eq(soItems.soId, id))

      const lines = itemRows.map(({ itemName, itemCode, ...r }) => {
        const qty = num(r.qty)
        const dispatched = num(r.qtyDispatched)
        return {
          ...r,
          item: itemRef(itemName, itemCode),
          lineTotal: round(qty * num(r.unitPrice)),
          remainingQty: qty - dispatched,
          dispatchPct: pct(dispatched, qty),
        }
      })

      const totalQty = lines.reduce((s, l) => s + num(l.qty), 0)
      const dispatchedQty = lines.reduce((s, l) => s + num(l.qtyDispatched), 0)
      const totalAmount = round(lines.reduce((s, l) => s + l.lineTotal, 0))

      const { customerName, customerGstNumber, ...rest } = so
      success(res, {
        ...rest,
        totalAmount,
        customer: { id: so.customerId, name: customerName, gstNumber: customerGstNumber },
        items: lines,
        // Every line a job-work item (the customer's material, we charge the machining): shown as a Job Work Order
        isJobWork: itemRows.length > 0 && itemRows.every(r => r.itemType === 'JOB_WORK'),
        summary: { totalAmount, totalQty, dispatchedQty, remainingQty: totalQty - dispatchedQty, dispatchPct: pct(dispatchedQty, totalQty) },
      })
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CreateSalesOrder
      const createdBy = req.user!.userId
      await assertActiveCustomer(data.customerId)
      await assertItemsForCustomer((data.items ?? []).map(i => i.itemId), data.customerId)
      if (data.quotationId) {
        const [quot] = await db.select({ id: quotations.id }).from(quotations).where(eq(quotations.id, data.quotationId)).limit(1)
        if (!quot) throw new AppError('Quotation not found', 404)
      }

      const soNo = await generateNumber('SALES_ORDER')
      const { items: lineItems, ...soData } = data
      // Header and lines in one transaction: a failed line leaves no order without its lines
      const so = await db.transaction(async (tx) => {
        const [created] = await tx.insert(salesOrders).values({
          ...soData,
          soNo,
          createdBy,
          soDate: soData.soDate ?? new Date(),
        }).returning({ id: salesOrders.id, soNo: salesOrders.soNo, status: salesOrders.status })
        if (lineItems?.length) await tx.insert(soItems).values(lineItems.map(i => ({ ...i, soId: created.id })))
        return created
      })
      success(res, so, 'Sales order created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const data = req.body as UpdateSalesOrder
      if (data.quotationId) {
        const [quot] = await db.select({ id: quotations.id }).from(quotations).where(eq(quotations.id, data.quotationId)).limit(1)
        if (!quot) throw new AppError('Quotation not found', 404)
      }
      const { soDate, ...rest } = data
      const [so] = await db.update(salesOrders)
        .set(nonEmpty({ ...rest, ...(soDate && { soDate }) }))
        .where(eq(salesOrders.id, id))
        .returning({ id: salesOrders.id, soNo: salesOrders.soNo, status: salesOrders.status })
      if (!so) throw new AppError('Sales order not found', 404)
      success(res, so, 'Sales order updated')
    } catch (err) { next(err) }
  },

  cancel: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [so] = await db.select({ status: salesOrders.status }).from(salesOrders).where(eq(salesOrders.id, id)).limit(1)
      if (!so) throw new AppError('Sales order not found', 404)
      if (['CANCELLED', 'CLOSED', 'INVOICED'].includes(so.status)) throw new AppError(`Cannot cancel a ${so.status} sales order`, 400)
      const [updated] = await db.update(salesOrders).set({ status: 'CANCELLED' }).where(eq(salesOrders.id, id))
        .returning({ id: salesOrders.id, soNo: salesOrders.soNo, status: salesOrders.status })
      success(res, updated, 'Sales order cancelled')
    } catch (err) { next(err) }
  },

  close: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [so] = await db.select({ status: salesOrders.status }).from(salesOrders).where(eq(salesOrders.id, id)).limit(1)
      if (!so) throw new AppError('Sales order not found', 404)
      if (['CANCELLED', 'CLOSED'].includes(so.status)) throw new AppError(`Cannot close a ${so.status} sales order`, 400)
      const [updated] = await db.update(salesOrders).set({ status: 'CLOSED' }).where(eq(salesOrders.id, id))
        .returning({ id: salesOrders.id, soNo: salesOrders.soNo, status: salesOrders.status })
      success(res, updated, 'Sales order closed')
    } catch (err) { next(err) }
  },

  addItem: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const soId = req.params.id
      const data = req.body as SoItemInput
      await assertOpenSalesOrder(soId, 'add items to')
      const [so] = await db.select({ customerId: salesOrders.customerId }).from(salesOrders).where(eq(salesOrders.id, soId)).limit(1)
      if (so) await assertItemsForCustomer([data.itemId], so.customerId)
      const [item] = await db.insert(soItems).values({ ...data, soId })
        .returning({ id: soItems.id, itemId: soItems.itemId, qty: soItems.qty, unitPrice: soItems.unitPrice })
      success(res, item, 'SO item added', 201)
    } catch (err) { next(err) }
  },

  removeItem: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const soId = req.params.id
      const soItemId = req.params.itemId
      await assertOpenSalesOrder(soId, 'remove items from')
      const [deleted] = await db.delete(soItems).where(and(eq(soItems.id, soItemId), eq(soItems.soId, soId)))
        .returning({ id: soItems.id })
      if (!deleted) throw new AppError('SO item not found', 404)
      success(res, null, 'SO item removed')
    } catch (err) { next(err) }
  },
}
