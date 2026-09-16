import { eq, and } from 'drizzle-orm'
import crypto from 'crypto'
import { db } from '../config/database'
import { portalAccess, salesOrders, soItems, jobCards, workOrders, customers, invoices, customerComplaints } from '../db/schema'
import { AppError } from '../middleware/errorHandler'
import { generateNumber } from '../utils/numberSequence'

export const portalService = {
  async authenticate(customerId: string, token: string) {
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex')

    const [access] = await db
      .select()
      .from(portalAccess)
      .where(and(
        eq(portalAccess.customerId, customerId),
        eq(portalAccess.tokenHash, tokenHash)
      ))
      .limit(1)

    if (!access || access.expiresAt < new Date()) {
      throw new AppError('Invalid or expired portal token', 401)
    }

    const [customer] = await db.select().from(customers).where(eq(customers.id, customerId)).limit(1)
    return { customerId, customerName: customer?.name }
  },

  async getCustomerOrders(customerId: string, params: { page?: number; pageSize?: number }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const orders = await db
      .select()
      .from(salesOrders)
      .where(eq(salesOrders.customerId, customerId))
      .limit(pageSize)
      .offset(offset)

    return orders
  },

  async getOrderDetails(customerId: string, soId: string) {
    const [so] = await db
      .select()
      .from(salesOrders)
      .where(and(eq(salesOrders.id, soId), eq(salesOrders.customerId, customerId)))
      .limit(1)

    if (!so) throw new AppError('Order not found', 404)

    const items = await db.select().from(soItems).where(eq(soItems.soId, soId))

    // Get work orders and job cards for each SO item
    const wos = await db.select().from(workOrders).where(eq(workOrders.soId, soId))
    const woWithJCs = []
    for (const wo of wos) {
      const jcs = await db.select().from(jobCards).where(eq(jobCards.woId, wo.id))
      woWithJCs.push({ ...wo, jobCards: jcs })
    }

    return { ...so, items, workOrders: woWithJCs }
  },

  async getCustomerInvoices(customerId: string) {
    return db.select().from(invoices).where(eq(invoices.customerId, customerId))
  },

  async raiseComplaint(customerId: string, data: Record<string, unknown>) {
    const { description, soId, severity } = data as { description: string; soId?: string; severity?: string }
    if (!description) throw new AppError('Description is required', 400)
    const complaintNo = await generateNumber('COMPLAINT')
    const [complaint] = await db.insert(customerComplaints).values({
      customerId,
      soId: soId ?? null,
      complaintDate: new Date(),
      description,
      severity: (severity as 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL') ?? 'LOW',
      complaintNo,
    }).returning()
    return complaint
  },

  async getOrderTracking(customerId: string, soId: string) {
    const [so] = await db
      .select()
      .from(salesOrders)
      .where(and(eq(salesOrders.id, soId), eq(salesOrders.customerId, customerId)))
      .limit(1)

    if (!so) throw new AppError('Order not found', 404)

    const wos = await db.select().from(workOrders).where(eq(workOrders.soId, soId))
    const totalQty = wos.reduce((sum, wo) => sum + Number(wo.qty), 0)
    const completedQty = wos.reduce((sum, wo) => sum + Number(wo.qtyCompleted), 0)
    const progressPct = totalQty > 0 ? Math.round((completedQty / totalQty) * 100) : 0

    return {
      soNo: so.soNo,
      status: so.status,
      deliveryDate: so.deliveryDate,
      progressPct,
      completedQty,
      totalQty,
      workOrders: wos.map(wo => ({
        woNo: wo.woNo,
        status: wo.status,
        qty: wo.qty,
        qtyCompleted: wo.qtyCompleted,
      })),
    }
  },
}
