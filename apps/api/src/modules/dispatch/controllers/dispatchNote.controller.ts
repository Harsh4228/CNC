import { syncSalesOrderStatus } from '@/modules/sales/salesOrderStatus'
import { dispatchSplit } from '../dispatchSplit'
import { tableQueryFor } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, ilike, or, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  finishedGoods, dispatchNotes, dispatchItems, soItems, salesOrders, vendors, items,
} from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import { success, paginated } from '@/utils/response'
import type { DispatchNoteListQuery, CreateDispatchNote, UpdateDispatchNote } from '../dispatch.validation'
import { dnRef, type DnStatus } from '../dispatch.types'
import { num, pageOf, whereOf, nonEmpty } from '../dispatch.helpers'
import { alertDispatch } from '@/services/whatsappAlerts'
import type { Db as Tx } from '@/modules/engineering/drawingLinks'

// Dispatch notes carry no money fields.

/** The goods of a draft note leave: finished goods go to DISPATCHED (a part of a row splits off), the order lines count them. */
export const dispatchNoteTx = async (tx: Tx, id: string) => {
  const [dn] = await tx.select({ status: dispatchNotes.status, soId: dispatchNotes.soId }).from(dispatchNotes).where(eq(dispatchNotes.id, id)).for('update').limit(1)
  if (!dn) throw new AppError('Dispatch note not found', 404)
  if (dn.status !== 'DRAFT') throw new AppError(`Dispatch note is already ${dn.status}`, 400)

  const dnItems = await tx.select({ id: dispatchItems.id, finishedGoodsId: dispatchItems.finishedGoodsId, soItemId: dispatchItems.soItemId, qty: dispatchItems.qty })
    .from(dispatchItems).where(eq(dispatchItems.dnId, id))
  if (!dnItems.length) throw new AppError('This dispatch note has no goods on it', 400)

  for (const item of dnItems) {
    const [fg] = await tx.select().from(finishedGoods).where(eq(finishedGoods.id, item.finishedGoodsId)).for('update').limit(1)
    if (!fg) throw new AppError('Finished goods record not found', 404)
    if (fg.status !== 'AVAILABLE') throw new AppError(`Finished goods lot ${fg.lotNo ?? ''} is ${fg.status}`.replace('  ', ' '), 409)
    const qty = num(item.qty)
    const have = num(fg.qty)
    if (qty > have + 1e-9) throw new AppError(`Only ${have} left in finished goods lot ${fg.lotNo ?? ''}`.trim(), 409)
    const left = dispatchSplit(have, qty)
    if (left === 0) {
      await tx.update(finishedGoods).set({ status: 'DISPATCHED' }).where(eq(finishedGoods.id, fg.id))
    } else {
      // A part of the row goes: the rest stays available as its own row, and the total of the lot stays the same
      await tx.update(finishedGoods).set({ qty: String(left) }).where(eq(finishedGoods.id, fg.id))
      const { id: _old, ...rest } = fg
      const [sent] = await tx.insert(finishedGoods).values({ ...rest, qty: String(qty), status: 'DISPATCHED' }).returning({ id: finishedGoods.id })
      await tx.update(dispatchItems).set({ finishedGoodsId: sent.id }).where(eq(dispatchItems.id, item.id))
    }
    await tx.update(soItems)
      .set({ qtyDispatched: sql`${soItems.qtyDispatched} + ${item.qty}` })
      .where(eq(soItems.id, item.soItemId))
  }

  const [row] = await tx.update(dispatchNotes)
    .set({ status: 'DISPATCHED', dispatchDate: new Date() })
    .where(eq(dispatchNotes.id, id))
    .returning(dnRef)
  await syncSalesOrderStatus(tx, dn.soId)
  return row
}

export const dispatchNoteController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, {
        id: dispatchNotes.id, dnNo: dispatchNotes.dnNo, soId: dispatchNotes.soId, customerId: dispatchNotes.customerId,
        dispatchDate: dispatchNotes.dispatchDate, transporter: dispatchNotes.transporter, vehicleNo: dispatchNotes.vehicleNo,
        lrNo: dispatchNotes.lrNo, status: dispatchNotes.status, totalQty: dispatchNotes.totalQty, createdAt: dispatchNotes.createdAt,
        'customer.name': vendors.name, 'salesOrder.soNo': salesOrders.soNo,
      }, dispatchNotes.id)
      const params = req.query as unknown as DispatchNoteListQuery
      const { page, pageSize, offset } = pageOf(params)
      const where = tq.whereWith(whereOf([
        params.status ? eq(dispatchNotes.status, params.status as DnStatus) : undefined,
        params.soId ? eq(dispatchNotes.soId, params.soId) : undefined,
        params.customerId ? eq(dispatchNotes.customerId, params.customerId) : undefined,
        params.search
          ? or(
            ilike(dispatchNotes.dnNo, `%${params.search}%`),
            ilike(dispatchNotes.vehicleNo, `%${params.search}%`),
            ilike(dispatchNotes.lrNo, `%${params.search}%`),
            ilike(vendors.name, `%${params.search}%`),
            ilike(salesOrders.soNo, `%${params.search}%`),
          )
          : undefined,
      ]))

      const rows = await db
        .select({
          id: dispatchNotes.id,
          dnNo: dispatchNotes.dnNo,
          soId: dispatchNotes.soId,
          customerId: dispatchNotes.customerId,
          dispatchDate: dispatchNotes.dispatchDate,
          transporter: dispatchNotes.transporter,
          vehicleNo: dispatchNotes.vehicleNo,
          lrNo: dispatchNotes.lrNo,
          status: dispatchNotes.status,
          totalQty: dispatchNotes.totalQty,
          createdAt: dispatchNotes.createdAt,
          soNo: salesOrders.soNo,
          customerName: vendors.name,
        })
        .from(dispatchNotes)
        .leftJoin(salesOrders, eq(dispatchNotes.soId, salesOrders.id))
        .leftJoin(vendors, eq(dispatchNotes.customerId, vendors.id))
        .where(where)
        .limit(pageSize)
        .offset(offset)
        .orderBy(...tq.orderBy(desc(dispatchNotes.createdAt)))

      const [{ total }] = await db
        .select({ total: count() })
        .from(dispatchNotes)
        .leftJoin(salesOrders, eq(dispatchNotes.soId, salesOrders.id))
        .leftJoin(vendors, eq(dispatchNotes.customerId, vendors.id))
        .where(where)

      const itemsOut = rows.map(({ soNo, customerName, ...r }) => ({
        ...r,
        salesOrder: soNo ? { soNo } : null,
        customer: customerName ? { name: customerName } : null,
      }))
      paginated(res, itemsOut, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CreateDispatchNote
      const createdBy = req.user!.userId
      // Customer comes from the sales order — never from the client.
      const [so] = await db.select({ id: salesOrders.id, customerId: salesOrders.customerId, status: salesOrders.status })
        .from(salesOrders).where(eq(salesOrders.id, data.soId)).limit(1)
      if (!so) throw new AppError('Sales order not found', 404)
      if (['CANCELLED', 'CLOSED'].includes(so.status)) throw new AppError(`Cannot dispatch against a ${so.status} sales order`, 400)

      const { items: lines, ...header } = data
      const resolved = []
      // Several lines may draw on one row or one order line: the totals are what must fit
      const fromRow = new Map<string, number>()
      const onLine = new Map<string, number>()
      for (const line of lines) {
        const [soItem] = await db.select({ itemId: soItems.itemId, qty: soItems.qty, qtyDispatched: soItems.qtyDispatched })
          .from(soItems).where(and(eq(soItems.id, line.soItemId), eq(soItems.soId, data.soId))).limit(1)
        if (!soItem) throw new AppError('Sales order line not found on this order', 404)
        const [fg] = await db.select({ itemId: finishedGoods.itemId, status: finishedGoods.status, qty: finishedGoods.qty, lotNo: finishedGoods.lotNo })
          .from(finishedGoods).where(eq(finishedGoods.id, line.finishedGoodsId)).limit(1)
        if (!fg) throw new AppError('Finished goods record not found', 404)
        if (fg.status !== 'AVAILABLE') throw new AppError(`Finished goods are ${fg.status}`, 400)
        if (fg.itemId !== soItem.itemId) throw new AppError('Finished goods item does not match the order line', 400)
        const rowTotal = (fromRow.get(line.finishedGoodsId) ?? 0) + num(line.qty)
        const lineTotal = (onLine.get(line.soItemId) ?? 0) + num(line.qty)
        if (rowTotal > num(fg.qty) + 1e-9) throw new AppError(`Only ${num(fg.qty)} available in finished goods lot ${fg.lotNo ?? ''}`.trim(), 400)
        if (lineTotal > num(soItem.qty) - num(soItem.qtyDispatched) + 1e-9) throw new AppError('Dispatch qty exceeds the pending order qty', 400)
        fromRow.set(line.finishedGoodsId, rowTotal)
        onLine.set(line.soItemId, lineTotal)
        resolved.push({ ...line, itemId: soItem.itemId })
      }

      const totalQty = resolved.reduce((s, l) => s + num(l.qty), 0)
      const dnNo = await generateNumber('DISPATCH_NOTE')
      const [dn] = await db.insert(dispatchNotes).values({
        ...header,
        dnNo,
        customerId: so.customerId,
        createdBy,
        dispatchDate: header.dispatchDate ?? new Date(),
        totalQty: String(totalQty),
      }).returning(dnRef)

      if (resolved.length) await db.insert(dispatchItems).values(resolved.map(i => ({ ...i, dnId: dn.id })))
      success(res, dn, 'Dispatch note created', 201)
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [dn] = await db
        .select({
          id: dispatchNotes.id,
          dnNo: dispatchNotes.dnNo,
          soId: dispatchNotes.soId,
          customerId: dispatchNotes.customerId,
          dispatchDate: dispatchNotes.dispatchDate,
          transporter: dispatchNotes.transporter,
          vehicleNo: dispatchNotes.vehicleNo,
          lrNo: dispatchNotes.lrNo,
          ewayBillNo: dispatchNotes.ewayBillNo,
          status: dispatchNotes.status,
          totalQty: dispatchNotes.totalQty,
          notes: dispatchNotes.notes,
          createdAt: dispatchNotes.createdAt,
          soNo: salesOrders.soNo,
          customerName: vendors.name,
        })
        .from(dispatchNotes)
        .leftJoin(salesOrders, eq(dispatchNotes.soId, salesOrders.id))
        .leftJoin(vendors, eq(dispatchNotes.customerId, vendors.id))
        .where(eq(dispatchNotes.id, id))
        .limit(1)
      if (!dn) throw new AppError('Dispatch note not found', 404)

      const lines = await db
        .select({
          id: dispatchItems.id,
          soItemId: dispatchItems.soItemId,
          finishedGoodsId: dispatchItems.finishedGoodsId,
          itemId: dispatchItems.itemId,
          qty: dispatchItems.qty,
          lotNo: finishedGoods.lotNo,
          itemCode: items.code,
          itemName: items.name,
        })
        .from(dispatchItems)
        .leftJoin(finishedGoods, eq(dispatchItems.finishedGoodsId, finishedGoods.id))
        .leftJoin(items, eq(dispatchItems.itemId, items.id))
        .where(eq(dispatchItems.dnId, id))

      const { soNo, customerName, ...rest } = dn
      success(res, {
        ...rest,
        salesOrder: soNo ? { soNo } : null,
        customer: customerName ? { name: customerName } : null,
        items: lines.map(({ itemCode, itemName, ...l }) => ({ ...l, item: itemName ? { code: itemCode, name: itemName } : null })),
      })
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as UpdateDispatchNote
      const [dn] = await db.update(dispatchNotes).set(nonEmpty(data)).where(eq(dispatchNotes.id, req.params.id)).returning(dnRef)
      if (!dn) throw new AppError('Dispatch note not found', 404)
      success(res, dn, 'Dispatch note updated')
    } catch (err) { next(err) }
  },

  dispatch: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const updated = await db.transaction(tx => dispatchNoteTx(tx, id))
      // The customer hears about it on WhatsApp (module "whatsapp"), after the dispatch is saved
      void alertDispatch(id).catch(err => console.error('[whatsapp] dispatch alert:', err))
      success(res, updated, 'Goods dispatched')
    } catch (err) { next(err) }
  },

  deliver: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [dn] = await db.select({ status: dispatchNotes.status }).from(dispatchNotes).where(eq(dispatchNotes.id, id)).limit(1)
      if (!dn) throw new AppError('Dispatch note not found', 404)
      if (dn.status !== 'DISPATCHED') throw new AppError(`Only a DISPATCHED note can be delivered (is ${dn.status})`, 400)
      const [updated] = await db.update(dispatchNotes).set({ status: 'DELIVERED' }).where(eq(dispatchNotes.id, id)).returning(dnRef)
      success(res, updated, 'Marked as delivered')
    } catch (err) { next(err) }
  },
}
