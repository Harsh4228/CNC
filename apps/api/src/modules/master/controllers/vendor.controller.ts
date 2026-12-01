import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, count, desc, asc, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { vendors, purchaseOrders, goodsReceipts } from '@/db/schema'
import { insertVendor } from '@/modules/master/vendorCode'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { redact, type RedactRules } from '@/utils/visibility'
import { vendorCols, type VendorInsert } from '../master.types'
import { listParams, role, sendPage, paginate, whereAll, searchOn, n, money, DAY_MS } from '../master.helpers'

// ── Field visibility per role (see utils/visibility) ─────────────────────────
const purchaseOrderRules: RedactRules = { cost: ['totalAmount'] }
const summaryRules: RedactRules = { cost: ['totalSpend', 'pendingValue'] }

/** POs with days to expected delivery (negative = late) for open orders. */
const findPurchaseOrders = async (vendorId: string) => {
  const rows = await db.select({
    id: purchaseOrders.id, poNo: purchaseOrders.poNo, poDate: purchaseOrders.poDate,
    expectedDelivery: purchaseOrders.expectedDelivery, poType: purchaseOrders.poType,
    totalAmount: purchaseOrders.totalAmount, status: purchaseOrders.status,
  })
    .from(purchaseOrders)
    .where(eq(purchaseOrders.vendorId, vendorId))
    .orderBy(desc(purchaseOrders.poDate))
  const today = new Date(new Date().toDateString())
  const orders = rows.map(p => {
    const isPending = p.status === 'SENT' || p.status === 'PARTIAL'
    const daysToDelivery = p.expectedDelivery ? Math.ceil((p.expectedDelivery.getTime() - today.getTime()) / DAY_MS) : null
    return { ...p, isPending, daysToDelivery, isOverdue: isPending && daysToDelivery !== null && daysToDelivery < 0 }
  })
  return orders
}

export const vendorController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(vendors, ['id', 'code', 'name', 'contactPerson', 'phone', 'email', 'address', 'city', 'state', 'pincode', 'gstNumber', 'prefix', 'vendorType', 'rating', 'leadTimeDays', 'paymentTerms', 'creditTermsDays', 'isActive']), vendors.id)
      const params = listParams(req)
      const where = tq.whereWith(whereAll([
        searchOn(params.search, vendors.name, vendors.code),
        params.isActive !== undefined ? eq(vendors.isActive, params.isActive) : undefined,
      ]))
      const result = await paginate(params, vendors, where, (limit, offset) =>
        db.select(vendorCols).from(vendors).where(where).orderBy(...tq.orderBy(asc(vendors.name))).limit(limit).offset(offset))
      sendPage(res, result)
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [vendor] = await db.select(vendorCols).from(vendors).where(eq(vendors.id, req.params.id)).limit(1)
      if (!vendor) throw new AppError('Vendor not found', 404)
      success(res, vendor)
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as Omit<VendorInsert, 'code'> & { code?: string }
      const { id } = await db.transaction(tx => insertVendor(tx, data))
      const [vendor] = await db.select(vendorCols).from(vendors).where(eq(vendors.id, id)).limit(1)
      success(res, vendor, 'Vendor created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as Partial<VendorInsert>
      const [vendor] = await db.update(vendors).set({ ...data, updatedAt: new Date() }).where(eq(vendors.id, req.params.id)).returning(vendorCols)
      if (!vendor) throw new AppError('Vendor not found', 404)
      success(res, vendor, 'Vendor updated')
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await db.update(vendors).set({ isActive: false }).where(eq(vendors.id, req.params.id))
      success(res, null, 'Vendor deactivated')
    } catch (err) { next(err) }
  },

  getPurchaseOrders: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const orders = await findPurchaseOrders(req.params.id)
      success(res, redact(role(req), orders, purchaseOrderRules))
    } catch (err) { next(err) }
  },

  getGRNs: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const grns = await db.select({
        id: goodsReceipts.id, grnNo: goodsReceipts.grnNo, receivedDate: goodsReceipts.receivedDate,
        challanNo: goodsReceipts.challanNo, vehicleNo: goodsReceipts.vehicleNo, notes: goodsReceipts.notes,
      })
        .from(goodsReceipts)
        .where(eq(goodsReceipts.vendorId, req.params.id))
        .orderBy(desc(goodsReceipts.receivedDate))
      success(res, grns)
    } catch (err) { next(err) }
  },

  /** Spend, pending value and on-time delivery (first GRN on or before the expected date). */
  getSummary: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const vendorId = req.params.id
      const [pos, grns, [grnCount]] = await Promise.all([
        findPurchaseOrders(vendorId),
        db.select({ poId: goodsReceipts.poId, firstReceived: sql<Date>`min(${goodsReceipts.receivedDate})` })
          .from(goodsReceipts)
          .where(eq(goodsReceipts.vendorId, vendorId))
          .groupBy(goodsReceipts.poId),
        db.select({ total: count() }).from(goodsReceipts).where(eq(goodsReceipts.vendorId, vendorId)),
      ])
      const firstGrn = new Map(grns.map(g => [g.poId, g.firstReceived ? new Date(g.firstReceived) : null]))

      const delivered = pos.filter(p => p.status === 'RECEIVED' || p.status === 'CLOSED')
      const onTimeCount = delivered.filter(p => {
        const received = firstGrn.get(p.id)
        return !!p.expectedDelivery && !!received && received <= p.expectedDelivery
      }).length
      const pending = pos.filter(p => p.isPending)
      const statusCounts = pos.reduce<Record<string, number>>((acc, p) => ({ ...acc, [p.status]: (acc[p.status] ?? 0) + 1 }), {})

      const summary = {
        totalOrders: pos.length,
        totalSpend: money(pos.reduce((s, p) => s + n(p.totalAmount), 0)),
        pendingCount: pending.length,
        pendingValue: money(pending.reduce((s, p) => s + n(p.totalAmount), 0)),
        overdueCount: pending.filter(p => p.isOverdue).length,
        deliveredCount: delivered.length,
        onTimeCount,
        onTimeDeliveryPct: delivered.length ? Math.round((onTimeCount / delivered.length) * 100) : 0,
        grnCount: Number(grnCount.total),
        statusCounts,
      }
      success(res, redact(role(req), summary, summaryRules))
    } catch (err) { next(err) }
  },
}
