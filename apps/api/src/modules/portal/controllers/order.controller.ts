import { Request, Response, NextFunction } from 'express'
import { eq, and, desc, count, notInArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { salesOrders, workOrders } from '@/db/schema'
import { success } from '@/utils/response'
import type { PortalQuery } from '../portal.validation'
import { num, pct, customerOf, buildOrders, orderColumns, findOwnOrder } from '../portal.helpers'

export const orderController = {
  getOrders: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const customerId = await customerOf(req)
      const params = req.query as unknown as PortalQuery
      const page = params.page ?? 1
      const pageSize = params.pageSize ?? 20
      const where = and(eq(salesOrders.customerId, customerId), notInArray(salesOrders.status, ['CANCELLED']))

      const orders = await db.select(orderColumns).from(salesOrders).where(where)
        .orderBy(desc(salesOrders.soDate)).limit(pageSize).offset((page - 1) * pageSize)
      const [{ total }] = await db.select({ total: count() }).from(salesOrders).where(where)

      success(res, { items: await buildOrders(orders), total: Number(total), page, pageSize })
    } catch (err) { next(err) }
  },

  getOrderDetails: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const customerId = await customerOf(req)
      const so = await findOwnOrder(customerId, req.params.soId)
      const [order] = await buildOrders([so])
      success(res, order)
    } catch (err) { next(err) }
  },

  getOrderTracking: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const customerId = await customerOf(req)
      const soId = req.params.soId
      const so = await findOwnOrder(customerId, soId)
      const wos = await db.select({ woNo: workOrders.woNo, status: workOrders.status, qty: workOrders.qty, qtyCompleted: workOrders.qtyCompleted })
        .from(workOrders).where(eq(workOrders.soId, soId))
      const totalQty = wos.reduce((s, wo) => s + num(wo.qty), 0)
      const completedQty = wos.reduce((s, wo) => s + num(wo.qtyCompleted), 0)
      success(res, {
        soNo: so.soNo,
        status: so.status,
        deliveryDate: so.deliveryDate,
        progressPct: pct(completedQty, totalQty),
        completedQty,
        totalQty,
        workOrders: wos.map(wo => ({ woNo: wo.woNo, status: wo.status, qty: num(wo.qty), qtyCompleted: num(wo.qtyCompleted) })),
      })
    } catch (err) { next(err) }
  },
}
