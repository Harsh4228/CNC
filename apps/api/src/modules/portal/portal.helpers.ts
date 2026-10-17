import { Request } from 'express'
import { eq, and, desc, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { salesOrders, soItems, jobCards, workOrders, items, operations, dispatchNotes } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import type { PortalQuery } from './portal.validation'
import { resolveCustomerId, type PortalJwt } from './portalAccess'

export const num = (v: unknown) => Number(v ?? 0) || 0
export const round = (n: number, dp = 2) => Math.round((n + Number.EPSILON) * 10 ** dp) / 10 ** dp
export const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0)

// The customer is always resolved server-side from the signed token (see resolveCustomerId).
export const customerOf = (req: Request) =>
  resolveCustomerId(req.user as PortalJwt | undefined, (req.query as unknown as PortalQuery).customerId)

/** Customer-safe order cards: order no, PO, dates, status, lines with the customer's own price, progress, dispatches. */
export const buildOrders = async (orders: {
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

export const orderColumns = {
  id: salesOrders.id,
  soNo: salesOrders.soNo,
  customerPoNo: salesOrders.customerPoNo,
  soDate: salesOrders.soDate,
  deliveryDate: salesOrders.deliveryDate,
  status: salesOrders.status,
}

export const findOwnOrder = async (customerId: string, soId: string) => {
  const [so] = await db.select(orderColumns).from(salesOrders)
    .where(and(eq(salesOrders.id, soId), eq(salesOrders.customerId, customerId))).limit(1)
  if (!so) throw new AppError('Order not found', 404)
  return so
}
