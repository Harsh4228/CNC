import { Request, Response, NextFunction } from 'express'
import { eq, count, desc, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { purchaseOrders, vendors } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'

export const vendorAnalyticsController = {
  poHistory: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const vendorId = req.params.id
      const history = await db
        .select({
          id: purchaseOrders.id,
          poNo: purchaseOrders.poNo,
          poType: purchaseOrders.poType,
          status: purchaseOrders.status,
          poDate: purchaseOrders.poDate,
          expectedDelivery: purchaseOrders.expectedDelivery,
          totalAmount: purchaseOrders.totalAmount,
        })
        .from(purchaseOrders)
        .where(eq(purchaseOrders.vendorId, vendorId))
        .orderBy(desc(purchaseOrders.poDate))
      success(res, history)
    } catch (err) { next(err) }
  },

  performance: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const vendorId = req.params.id
      const [vendor] = await db
        .select({ id: vendors.id, name: vendors.name, code: vendors.code, rating: vendors.rating })
        .from(vendors)
        .where(eq(vendors.id, vendorId))
        .limit(1)
      if (!vendor) throw new AppError('Vendor not found', 404)

      const [agg] = await db
        .select({
          totalOrders: count(),
          receivedOrders: sql<number>`count(*) filter (where ${purchaseOrders.status} = 'RECEIVED')::int`,
        })
        .from(purchaseOrders)
        .where(eq(purchaseOrders.vendorId, vendorId))

      const totalOrders = Number(agg?.totalOrders ?? 0)
      const receivedOrders = Number(agg?.receivedOrders ?? 0)
      success(res, {
        vendor,
        totalOrders,
        receivedOrders,
        deliveryReliabilityPct: totalOrders > 0 ? Math.round((receivedOrders / totalOrders) * 100) : 0,
      })
    } catch (err) { next(err) }
  },
}
