import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, ilike, or, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { rfqs, rfqItems, items, vendors } from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import { success, paginated } from '@/utils/response'
import type { CreateRfq, UpdateRfq, RfqItemInput, ListParams } from '../sales.validation'
import { pageOf, whereOf, nonEmpty, customerRef, itemRef, assertActiveCustomer } from '../sales.helpers'

type RfqStatus = typeof rfqs.$inferSelect['status']

export const rfqController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, {
        ...tableColumns(rfqs, ['id', 'rfqNo', 'customerId', 'receivedDate', 'requiredBy', 'status', 'createdAt']),
        'customer.name': vendors.name, 'customer.code': vendors.code,
      }, rfqs.id)
      const params = req.query as unknown as ListParams
      const { page, pageSize, offset } = pageOf(params)
      const where = tq.whereWith(whereOf([
        params.status ? eq(rfqs.status, params.status as RfqStatus) : undefined,
        params.customerId ? eq(rfqs.customerId, params.customerId) : undefined,
        params.search ? or(ilike(rfqs.rfqNo, `%${params.search}%`), ilike(vendors.name, `%${params.search}%`)) : undefined,
      ]))

      const rows = await db
        .select({
          id: rfqs.id,
          rfqNo: rfqs.rfqNo,
          customerId: rfqs.customerId,
          receivedDate: rfqs.receivedDate,
          requiredBy: rfqs.requiredBy,
          status: rfqs.status,
          createdAt: rfqs.createdAt,
          customerName: vendors.name,
          customerCode: vendors.code,
        })
        .from(rfqs)
        .leftJoin(vendors, eq(rfqs.customerId, vendors.id))
        .where(where)
        .limit(pageSize)
        .offset(offset)
        .orderBy(...tq.orderBy(desc(rfqs.createdAt)))

      const ids = rows.map(r => r.id)
      const counts = ids.length
        ? await db.select({ rfqId: rfqItems.rfqId, n: count() }).from(rfqItems).where(inArray(rfqItems.rfqId, ids)).groupBy(rfqItems.rfqId)
        : []
      const countMap = new Map(counts.map(c => [c.rfqId, Number(c.n)]))

      const [{ total }] = await db
        .select({ total: count() })
        .from(rfqs)
        .leftJoin(vendors, eq(rfqs.customerId, vendors.id))
        .where(where)

      const itemsOut = rows.map(({ customerName, customerCode, ...r }) => ({
        ...r,
        itemCount: countMap.get(r.id) ?? 0,
        customer: customerRef(r.customerId, customerName, customerCode),
      }))
      paginated(res, itemsOut, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [rfq] = await db
        .select({
          id: rfqs.id,
          rfqNo: rfqs.rfqNo,
          customerId: rfqs.customerId,
          receivedDate: rfqs.receivedDate,
          requiredBy: rfqs.requiredBy,
          status: rfqs.status,
          notes: rfqs.notes,
          createdAt: rfqs.createdAt,
          customerName: vendors.name,
          customerCode: vendors.code,
        })
        .from(rfqs)
        .leftJoin(vendors, eq(rfqs.customerId, vendors.id))
        .where(eq(rfqs.id, id))
        .limit(1)
      if (!rfq) throw new AppError('RFQ not found', 404)

      const itemRows = await db
        .select({
          id: rfqItems.id,
          itemId: rfqItems.itemId,
          qty: rfqItems.qty,
          lotSize: rfqItems.lotSize,
          drawingNo: rfqItems.drawingNo,
          notes: rfqItems.notes,
          itemName: items.name,
          itemCode: items.code,
        })
        .from(rfqItems)
        .leftJoin(items, eq(rfqItems.itemId, items.id))
        .where(eq(rfqItems.rfqId, id))

      const { customerName, customerCode, ...rest } = rfq
      success(res, {
        ...rest,
        customer: customerRef(rfq.customerId, customerName, customerCode),
        items: itemRows.map(({ itemName, itemCode, ...r }) => ({ ...r, item: itemRef(itemName, itemCode) })),
      })
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CreateRfq
      const createdBy = req.user!.userId
      await assertActiveCustomer(data.customerId)
      const { rfqItems: lines, ...header } = data
      const rfqNo = await generateNumber('RFQ')
      // Header and lines in one transaction: a failed line leaves no RFQ without its lines
      const rfq = await db.transaction(async (tx) => {
        const [created] = await tx.insert(rfqs).values({
          ...header,
          rfqNo,
          createdBy,
          receivedDate: header.receivedDate ?? new Date(),
        }).returning({ id: rfqs.id, rfqNo: rfqs.rfqNo, status: rfqs.status })
        if (lines?.length) await tx.insert(rfqItems).values(lines.map(i => ({ ...i, rfqId: created.id })))
        return created
      })
      success(res, rfq, 'RFQ created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const data = req.body as UpdateRfq
      if (data.customerId) await assertActiveCustomer(data.customerId)
      const { receivedDate, ...rest } = data
      const [rfq] = await db.update(rfqs)
        .set(nonEmpty({ ...rest, ...(receivedDate && { receivedDate }) }))
        .where(eq(rfqs.id, id))
        .returning({ id: rfqs.id, rfqNo: rfqs.rfqNo, status: rfqs.status })
      if (!rfq) throw new AppError('RFQ not found', 404)
      success(res, rfq, 'RFQ updated')
    } catch (err) { next(err) }
  },

  addItems: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rfqId = req.params.id
      const lines = req.body as RfqItemInput[]
      const [rfq] = await db.select({ status: rfqs.status }).from(rfqs).where(eq(rfqs.id, rfqId)).limit(1)
      if (!rfq) throw new AppError('RFQ not found', 404)
      if (rfq.status !== 'OPEN') throw new AppError(`Cannot add items to a ${rfq.status} RFQ`, 400)
      const added = await db.insert(rfqItems).values(lines.map(i => ({ ...i, rfqId })))
        .returning({ id: rfqItems.id, itemId: rfqItems.itemId, qty: rfqItems.qty, lotSize: rfqItems.lotSize, drawingNo: rfqItems.drawingNo, notes: rfqItems.notes })
      success(res, added, 'RFQ items added', 201)
    } catch (err) { next(err) }
  },

  removeItem: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rfqId = req.params.id
      const rfqItemId = req.params.itemId
      const [deleted] = await db.delete(rfqItems)
        .where(and(eq(rfqItems.id, rfqItemId), eq(rfqItems.rfqId, rfqId)))
        .returning({ id: rfqItems.id })
      if (!deleted) throw new AppError('RFQ item not found', 404)
      success(res, null, 'RFQ item removed')
    } catch (err) { next(err) }
  },
}
