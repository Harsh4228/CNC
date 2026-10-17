import { Request, Response, NextFunction } from 'express'
import { eq, count, desc } from 'drizzle-orm'
import { db } from '@/config/database'
import { finishedGoods, items, workOrders } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import type { FinishedGoodsListQuery, CreateFinishedGoods } from '../dispatch.validation'
import type { FgStatus } from '../dispatch.types'
import { whereOf } from '../dispatch.helpers'

// Finished goods carry no money fields.

export const finishedGoodsController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const params = req.query as unknown as FinishedGoodsListQuery
      const status = params.status ?? 'AVAILABLE'
      const where = whereOf([
        status !== 'ALL' ? eq(finishedGoods.status, status as FgStatus) : undefined,
        params.itemId ? eq(finishedGoods.itemId, params.itemId) : undefined,
      ])

      const rows = await db
        .select({
          id: finishedGoods.id,
          woId: finishedGoods.woId,
          itemId: finishedGoods.itemId,
          lotNo: finishedGoods.lotNo,
          qty: finishedGoods.qty,
          storageLocation: finishedGoods.storageLocation,
          receivedAt: finishedGoods.receivedAt,
          status: finishedGoods.status,
          woNo: workOrders.woNo,
          itemCode: items.code,
          itemName: items.name,
        })
        .from(finishedGoods)
        .leftJoin(workOrders, eq(finishedGoods.woId, workOrders.id))
        .leftJoin(items, eq(finishedGoods.itemId, items.id))
        .where(where)
        .orderBy(desc(finishedGoods.receivedAt))

      // KPI counts across every status, independent of the list filter
      const byStatus = await db.select({ status: finishedGoods.status, n: count() }).from(finishedGoods).groupBy(finishedGoods.status)
      const countOf = (s: FgStatus) => Number(byStatus.find(r => r.status === s)?.n ?? 0)
      const summary = {
        total: byStatus.reduce((s, r) => s + Number(r.n), 0),
        available: countOf('AVAILABLE'),
        onHold: countOf('ON_HOLD'),
        dispatched: countOf('DISPATCHED'),
        scrapped: countOf('SCRAPPED'),
      }
      success(res, { items: rows, summary })
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [fg] = await db
        .select({
          id: finishedGoods.id,
          woId: finishedGoods.woId,
          jobCardId: finishedGoods.jobCardId,
          itemId: finishedGoods.itemId,
          lotNo: finishedGoods.lotNo,
          qty: finishedGoods.qty,
          inspectionId: finishedGoods.inspectionId,
          storageLocation: finishedGoods.storageLocation,
          receivedAt: finishedGoods.receivedAt,
          status: finishedGoods.status,
          woNo: workOrders.woNo,
          itemCode: items.code,
          itemName: items.name,
        })
        .from(finishedGoods)
        .leftJoin(workOrders, eq(finishedGoods.woId, workOrders.id))
        .leftJoin(items, eq(finishedGoods.itemId, items.id))
        .where(eq(finishedGoods.id, id))
        .limit(1)
      if (!fg) throw new AppError('Finished goods record not found', 404)
      success(res, fg)
    } catch (err) { next(err) }
  },

  // Note: the hold reason (req.body.reason) has no column yet — accepted and validated but not persisted.
  hold: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [fg] = await db.select({ status: finishedGoods.status }).from(finishedGoods).where(eq(finishedGoods.id, id)).limit(1)
      if (!fg) throw new AppError('Finished goods record not found', 404)
      if (fg.status !== 'AVAILABLE') throw new AppError(`Cannot hold ${fg.status} finished goods`, 400)
      const [updated] = await db.update(finishedGoods).set({ status: 'ON_HOLD' }).where(eq(finishedGoods.id, id))
        .returning({ id: finishedGoods.id, status: finishedGoods.status })
      success(res, updated, 'Finished goods put on hold')
    } catch (err) { next(err) }
  },

  release: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [fg] = await db.select({ status: finishedGoods.status }).from(finishedGoods).where(eq(finishedGoods.id, id)).limit(1)
      if (!fg) throw new AppError('Finished goods record not found', 404)
      if (fg.status !== 'ON_HOLD') throw new AppError(`Cannot release ${fg.status} finished goods`, 400)
      const [updated] = await db.update(finishedGoods).set({ status: 'AVAILABLE' }).where(eq(finishedGoods.id, id))
        .returning({ id: finishedGoods.id, status: finishedGoods.status })
      success(res, updated, 'Finished goods released')
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CreateFinishedGoods
      const [wo] = await db.select({ itemId: workOrders.itemId }).from(workOrders).where(eq(workOrders.id, data.woId)).limit(1)
      if (!wo) throw new AppError('Work order not found', 404)
      if (wo.itemId !== data.itemId) throw new AppError('Item does not match the work order', 400)
      const [fg] = await db.insert(finishedGoods).values(data)
        .returning({ id: finishedGoods.id, lotNo: finishedGoods.lotNo, qty: finishedGoods.qty, status: finishedGoods.status })
      success(res, fg, 'Finished goods received', 201)
    } catch (err) { next(err) }
  },
}
