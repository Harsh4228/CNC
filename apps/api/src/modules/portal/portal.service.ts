import { eq, and, desc, count, inArray, notInArray, sql } from 'drizzle-orm'
import crypto from 'crypto'
import { db } from '@/config/database'
import {
  portalAccess, salesOrders, soItems, jobCards, workOrders, customers, invoices, customerComplaints,
  items, operations, dispatchNotes,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { generateNumber } from '@/utils/numberSequence'
import { generatePortalToken, JwtPayload } from '@/utils/jwt'
import type { PortalComplaint } from './portal.validators'

/** JWT issued by /portal/auth carries the customer id, signed by the server. */
export type PortalJwt = JwtPayload & { customerId?: string; portal?: boolean }

const num = (v: unknown) => Number(v ?? 0) || 0
const round = (n: number, dp = 2) => Math.round((n + Number.EPSILON) * 10 ** dp) / 10 ** dp
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0)
const INVALID_LOGIN = 'Invalid customer code or access token'

// ── Portal tokens have no session: they stay valid only while their portal_access row does ──────────
const ACCESS_CACHE_MS = 15_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const accessCache = new Map<string, { live: boolean; checkedAt: number }>()

/**
 * Is the portal access behind a CUSTOMER token (its userId = portal_access.id) still there and not expired?
 * Deleting / expiring the access row ends the tokens issued from it (checked again every ~15 s).
 */
export const portalAccessLive = async (accessId: string | undefined, customerId?: string): Promise<boolean> => {
  if (!accessId || !UUID.test(accessId)) return false
  const key = `${accessId}|${customerId ?? ''}`
  const cached = accessCache.get(key)
  if (cached && Date.now() - cached.checkedAt < ACCESS_CACHE_MS) return cached.live
  const [row] = await db.select({ customerId: portalAccess.customerId, expiresAt: portalAccess.expiresAt })
    .from(portalAccess).where(eq(portalAccess.id, accessId)).limit(1)
  const live = !!row && row.expiresAt > new Date() && (!customerId || row.customerId === customerId)
  if (accessCache.size > 5_000) accessCache.clear()
  accessCache.set(key, { live, checkedAt: Date.now() })
  return live
}

const findActiveCustomer = async (customerId: string) => {
  const [c] = await db.select({ id: customers.id, isActive: customers.isActive })
    .from(customers).where(eq(customers.id, customerId)).limit(1)
  return c?.isActive ? c.id : null
}

/** Customer-safe order cards: order no, PO, dates, status, lines with the customer's own price, progress, dispatches. */
const buildOrders = async (orders: {
  id: string; soNo: string; customerPoNo: string | null; soDate: Date; deliveryDate: Date | null; status: string
}[]) => {
  const ids = orders.map(o => o.id)
  if (!ids.length) return []

  const [lines, ops, dns] = await Promise.all([
    db.select({
      id: soItems.id,
      soId: soItems.soId,
      itemCode: items.code,
      itemName: items.name,
      qty: soItems.qty,
      qtyDispatched: soItems.qtyDispatched,
      unitPrice: soItems.unitPrice,
      deliveryDate: soItems.deliveryDate,
    }).from(soItems).leftJoin(items, eq(soItems.itemId, items.id)).where(inArray(soItems.soId, ids)),

    db.select({
      soId: workOrders.soId,
      name: operations.name,
      sequence: jobCards.sequence,
      status: jobCards.status,
      completedQty: jobCards.goodQty,
      plannedQty: jobCards.plannedQty,
    }).from(jobCards)
      .innerJoin(workOrders, eq(jobCards.woId, workOrders.id))
      .leftJoin(operations, eq(jobCards.operationId, operations.id))
      .where(inArray(workOrders.soId, ids))
      .orderBy(jobCards.sequence),

    db.select({
      soId: dispatchNotes.soId,
      dnNo: dispatchNotes.dnNo,
      date: dispatchNotes.dispatchDate,
      qty: dispatchNotes.totalQty,
      transporter: dispatchNotes.transporter,
    }).from(dispatchNotes)
      .where(and(inArray(dispatchNotes.soId, ids), inArray(dispatchNotes.status, ['DISPATCHED', 'DELIVERED'])))
      .orderBy(desc(dispatchNotes.dispatchDate)),
  ])

  return orders.map(o => {
    const orderLines = lines.filter(l => l.soId === o.id).map(({ soId: _s, ...l }) => ({
      ...l,
      qty: num(l.qty),
      qtyDispatched: num(l.qtyDispatched),
      unitPrice: num(l.unitPrice),
      lineTotal: round(num(l.qty) * num(l.unitPrice)),
    }))
    const totalQty = orderLines.reduce((s, l) => s + l.qty, 0)
    const dispatchedQty = orderLines.reduce((s, l) => s + l.qtyDispatched, 0)
    return {
      id: o.id,
      soNo: o.soNo,
      poNumber: o.customerPoNo,
      soDate: o.soDate,
      deliveryDate: o.deliveryDate,
      status: o.status,
      items: orderLines,
      totalQty,
      dispatchedQty,
      dispatchPct: pct(dispatchedQty, totalQty),
      orderValue: round(orderLines.reduce((s, l) => s + l.lineTotal, 0)),
      operations: ops.filter(op => op.soId === o.id).map(op => ({
        name: op.name ?? 'Operation',
        status: op.status,
        completedQty: num(op.completedQty),
        plannedQty: num(op.plannedQty),
      })),
      dispatchHistory: dns.filter(d => d.soId === o.id).map(d => ({
        dnNo: d.dnNo, date: d.date, qty: num(d.qty), transporter: d.transporter,
      })),
    }
  })
}

const orderColumns = {
  id: salesOrders.id,
  soNo: salesOrders.soNo,
  customerPoNo: salesOrders.customerPoNo,
  soDate: salesOrders.soDate,
  deliveryDate: salesOrders.deliveryDate,
  status: salesOrders.status,
}

const findOwnOrder = async (customerId: string, soId: string) => {
  const [so] = await db.select(orderColumns).from(salesOrders)
    .where(and(eq(salesOrders.id, soId), eq(salesOrders.customerId, customerId))).limit(1)
  if (!so) throw new AppError('Order not found', 404)
  return so
}

export const portalService = {
  /** customerCode + access token (from portal_access) → a CUSTOMER JWT bound to that customer. */
  authenticate: async (customerCode: string, accessToken: string) => {
    const [customer] = await db
      .select({ id: customers.id, code: customers.code, name: customers.name, email: customers.email, isActive: customers.isActive })
      .from(customers)
      .where(sql`upper(${customers.code}) = ${customerCode.toUpperCase()}`)
      .limit(1)
    if (!customer || !customer.isActive) throw new AppError(INVALID_LOGIN, 401)

    const tokenHash = crypto.createHash('sha256').update(accessToken).digest('hex')
    const [access] = await db
      .select({ id: portalAccess.id, expiresAt: portalAccess.expiresAt, createdAt: portalAccess.createdAt })
      .from(portalAccess)
      .where(and(eq(portalAccess.customerId, customer.id), eq(portalAccess.tokenHash, tokenHash)))
      .limit(1)
    if (!access || access.expiresAt < new Date()) throw new AppError(INVALID_LOGIN, 401)

    const email = customer.email ?? `${customer.code.toLowerCase()}@portal`
    const claims: PortalJwt = { userId: access.id, email, role: 'CUSTOMER', customerId: customer.id, portal: true }
    const token = generatePortalToken(claims)
    return {
      token,
      accessToken: token,
      customer: { id: customer.id, code: customer.code, name: customer.name },
      user: { id: access.id, email, role: 'CUSTOMER' as const, name: customer.name, isActive: true, createdAt: access.createdAt },
    }
  },

  /**
   * Which customer's data may this caller see?
   * CUSTOMER — the customerId claim of a portal token, else the customer whose email matches the login email.
   * ADMIN    — preview mode: must name the customer explicitly (?customerId=).
   */
  resolveCustomerId: async (user: PortalJwt | undefined, previewCustomerId?: string) => {
    if (!user) throw new AppError('Authentication required', 401)
    if (user.role === 'ADMIN') {
      if (!previewCustomerId) throw new AppError('customerId is required to preview the portal as admin', 400)
      return previewCustomerId
    }
    if (user.role !== 'CUSTOMER') throw new AppError('Insufficient permissions', 403)

    if (user.customerId) {
      const id = await findActiveCustomer(user.customerId)
      if (!id) throw new AppError('Customer account is inactive', 403)
      return id
    }
    if (!user.email) throw new AppError('No customer account is linked to this login', 403)
    const matches = await db.select({ id: customers.id }).from(customers)
      .where(and(sql`lower(${customers.email}) = ${user.email.toLowerCase()}`, eq(customers.isActive, true)))
      .limit(2)
    if (matches.length !== 1) throw new AppError('No customer account is linked to this login', 403)
    return matches[0].id
  },

  getCustomerOrders: async (customerId: string, params: { page?: number; pageSize?: number }) => {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const where = and(eq(salesOrders.customerId, customerId), notInArray(salesOrders.status, ['CANCELLED']))

    const orders = await db.select(orderColumns).from(salesOrders).where(where)
      .orderBy(desc(salesOrders.soDate)).limit(pageSize).offset((page - 1) * pageSize)
    const [{ total }] = await db.select({ total: count() }).from(salesOrders).where(where)

    return { items: await buildOrders(orders), total: Number(total), page, pageSize }
  },

  getOrderDetails: async (customerId: string, soId: string) => {
    const so = await findOwnOrder(customerId, soId)
    const [order] = await buildOrders([so])
    return order
  },

  getOrderTracking: async (customerId: string, soId: string) => {
    const so = await findOwnOrder(customerId, soId)
    const wos = await db.select({ woNo: workOrders.woNo, status: workOrders.status, qty: workOrders.qty, qtyCompleted: workOrders.qtyCompleted })
      .from(workOrders).where(eq(workOrders.soId, soId))
    const totalQty = wos.reduce((s, wo) => s + num(wo.qty), 0)
    const completedQty = wos.reduce((s, wo) => s + num(wo.qtyCompleted), 0)
    return {
      soNo: so.soNo,
      status: so.status,
      deliveryDate: so.deliveryDate,
      progressPct: pct(completedQty, totalQty),
      completedQty,
      totalQty,
      workOrders: wos.map(wo => ({ woNo: wo.woNo, status: wo.status, qty: num(wo.qty), qtyCompleted: num(wo.qtyCompleted) })),
    }
  },

  /** Issued invoices only (no drafts / cancelled), with the customer-facing amounts. */
  getCustomerInvoices: async (customerId: string) => {
    const rows = await db
      .select({
        id: invoices.id,
        invNo: invoices.invNo,
        soNo: salesOrders.soNo,
        invoiceDate: invoices.invoiceDate,
        dueDate: invoices.dueDate,
        subtotal: invoices.subtotal,
        discountAmount: invoices.discountAmount,
        taxAmount: invoices.taxAmount,
        totalAmount: invoices.totalAmount,
        paidAmount: invoices.paidAmount,
        status: invoices.status,
      })
      .from(invoices)
      .leftJoin(salesOrders, eq(invoices.soId, salesOrders.id))
      .where(and(eq(invoices.customerId, customerId), notInArray(invoices.status, ['DRAFT', 'CANCELLED'])))
      .orderBy(desc(invoices.invoiceDate))
    return rows.map(r => ({ ...r, balanceDue: round(num(r.totalAmount) - num(r.paidAmount)) }))
  },

  raiseComplaint: async (customerId: string, data: PortalComplaint) => {
    if (data.soId) await findOwnOrder(customerId, data.soId)
    const complaintNo = await generateNumber('COMPLAINT')
    const [complaint] = await db.insert(customerComplaints).values({
      customerId,
      soId: data.soId ?? null,
      complaintDate: new Date(),
      description: data.description,
      severity: data.severity ?? 'LOW',
      complaintNo,
    }).returning({
      id: customerComplaints.id,
      complaintNo: customerComplaints.complaintNo,
      status: customerComplaints.status,
      complaintDate: customerComplaints.complaintDate,
    })
    return complaint
  },
}
