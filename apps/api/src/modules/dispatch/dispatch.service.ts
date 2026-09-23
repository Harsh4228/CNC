import { eq, and, count, desc, ilike, or, ne, sql, SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  finishedGoods, dispatchNotes, dispatchItems, invoices, invoiceItems, payments, soItems, salesOrders,
  customers, items, workOrders,
} from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import type {
  FinishedGoodsListQuery, CreateFinishedGoods, DispatchNoteListQuery, CreateDispatchNote, UpdateDispatchNote,
  InvoiceListQuery, CreateInvoice, UpdateInvoice, RecordPayment,
} from './dispatch.validators'

type FgStatus = typeof finishedGoods.$inferSelect['status']
type DnStatus = typeof dispatchNotes.$inferSelect['status']
type InvoiceStatus = typeof invoices.$inferSelect['status']

// ── Helpers ──────────────────────────────────────────────────────────────────
const DEFAULT_TAX_PCT = 18
const DAY_MS = 24 * 60 * 60 * 1000

const round = (n: number, dp = 2) => Math.round((n + Number.EPSILON) * 10 ** dp) / 10 ** dp
const num = (v: unknown) => Number(v ?? 0) || 0
const money = (n: number) => round(n).toFixed(2)

const pageOf = (params: { page?: number; pageSize?: number }) => {
  const page = params.page ?? 1
  const pageSize = params.pageSize ?? 20
  return { page, pageSize, offset: (page - 1) * pageSize }
}

const whereOf = (conditions: (SQL | undefined)[]) => {
  const list = conditions.filter((c): c is SQL => !!c)
  return list.length ? and(...list) : undefined
}

const nonEmpty = <T extends Record<string, unknown>>(values: T) => {
  const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined)) as T
  if (!Object.keys(clean).length) throw new AppError('Nothing to update', 400)
  return clean
}

/**
 * Invoice money: subtotal = Σ line amounts; discount is capped at the subtotal and
 * spread pro-rata before tax; total = subtotal − discount + tax.
 */
export const computeInvoiceTotals = (lines: { amount: number; taxPct: number }[], discountAmount = 0) => {
  const subtotal = round(lines.reduce((s, l) => s + l.amount, 0))
  const discount = round(Math.min(Math.max(discountAmount, 0), subtotal))
  const taxableRatio = subtotal > 0 ? (subtotal - discount) / subtotal : 0
  const taxAmount = round(lines.reduce((s, l) => s + l.amount * (l.taxPct / 100), 0) * taxableRatio)
  return { subtotal, discountAmount: discount, taxAmount, totalAmount: round(subtotal - discount + taxAmount) }
}

const invoiceComputed = (inv: { totalAmount: string; paidAmount: string; dueDate: Date | null; status: InvoiceStatus }) => ({
  balanceDue: round(num(inv.totalAmount) - num(inv.paidAmount)),
  isOverdue: !!inv.dueDate && inv.dueDate.getTime() < Date.now() && !['PAID', 'CANCELLED'].includes(inv.status),
})

const invoiceRef = { id: invoices.id, invNo: invoices.invNo, status: invoices.status, totalAmount: invoices.totalAmount }
const dnRef = { id: dispatchNotes.id, dnNo: dispatchNotes.dnNo, status: dispatchNotes.status }

export const dispatchService = {
  // ── FINISHED GOODS ─────────────────────────────────────────────────────────
  listFinishedGoods: async (params: FinishedGoodsListQuery) => {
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
    return { items: rows, summary }
  },

  getFinishedGood: async (id: string) => {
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
    return fg
  },

  // Note: the hold reason has no column yet — accepted and validated but not persisted.
  holdFinishedGood: async (id: string, _reason?: string | null) => {
    const [fg] = await db.select({ status: finishedGoods.status }).from(finishedGoods).where(eq(finishedGoods.id, id)).limit(1)
    if (!fg) throw new AppError('Finished goods record not found', 404)
    if (fg.status !== 'AVAILABLE') throw new AppError(`Cannot hold ${fg.status} finished goods`, 400)
    const [updated] = await db.update(finishedGoods).set({ status: 'ON_HOLD' }).where(eq(finishedGoods.id, id))
      .returning({ id: finishedGoods.id, status: finishedGoods.status })
    return updated
  },

  releaseFinishedGood: async (id: string) => {
    const [fg] = await db.select({ status: finishedGoods.status }).from(finishedGoods).where(eq(finishedGoods.id, id)).limit(1)
    if (!fg) throw new AppError('Finished goods record not found', 404)
    if (fg.status !== 'ON_HOLD') throw new AppError(`Cannot release ${fg.status} finished goods`, 400)
    const [updated] = await db.update(finishedGoods).set({ status: 'AVAILABLE' }).where(eq(finishedGoods.id, id))
      .returning({ id: finishedGoods.id, status: finishedGoods.status })
    return updated
  },

  createFinishedGoods: async (data: CreateFinishedGoods) => {
    const [wo] = await db.select({ itemId: workOrders.itemId }).from(workOrders).where(eq(workOrders.id, data.woId)).limit(1)
    if (!wo) throw new AppError('Work order not found', 404)
    if (wo.itemId !== data.itemId) throw new AppError('Item does not match the work order', 400)
    const [fg] = await db.insert(finishedGoods).values(data)
      .returning({ id: finishedGoods.id, lotNo: finishedGoods.lotNo, qty: finishedGoods.qty, status: finishedGoods.status })
    return fg
  },

  // ── DISPATCH NOTES ─────────────────────────────────────────────────────────
  listDispatchNotes: async (params: DispatchNoteListQuery) => {
    const { page, pageSize, offset } = pageOf(params)
    const where = whereOf([
      params.status ? eq(dispatchNotes.status, params.status as DnStatus) : undefined,
      params.soId ? eq(dispatchNotes.soId, params.soId) : undefined,
      params.customerId ? eq(dispatchNotes.customerId, params.customerId) : undefined,
      params.search
        ? or(
          ilike(dispatchNotes.dnNo, `%${params.search}%`),
          ilike(dispatchNotes.vehicleNo, `%${params.search}%`),
          ilike(dispatchNotes.lrNo, `%${params.search}%`),
          ilike(customers.name, `%${params.search}%`),
          ilike(salesOrders.soNo, `%${params.search}%`),
        )
        : undefined,
    ])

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
        customerName: customers.name,
      })
      .from(dispatchNotes)
      .leftJoin(salesOrders, eq(dispatchNotes.soId, salesOrders.id))
      .leftJoin(customers, eq(dispatchNotes.customerId, customers.id))
      .where(where)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(dispatchNotes.createdAt))

    const [{ total }] = await db
      .select({ total: count() })
      .from(dispatchNotes)
      .leftJoin(salesOrders, eq(dispatchNotes.soId, salesOrders.id))
      .leftJoin(customers, eq(dispatchNotes.customerId, customers.id))
      .where(where)

    const itemsOut = rows.map(({ soNo, customerName, ...r }) => ({
      ...r,
      salesOrder: soNo ? { soNo } : null,
      customer: customerName ? { name: customerName } : null,
    }))
    return { items: itemsOut, total: Number(total), page, pageSize }
  },

  getDispatchNote: async (id: string) => {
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
        customerName: customers.name,
      })
      .from(dispatchNotes)
      .leftJoin(salesOrders, eq(dispatchNotes.soId, salesOrders.id))
      .leftJoin(customers, eq(dispatchNotes.customerId, customers.id))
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
    return {
      ...rest,
      salesOrder: soNo ? { soNo } : null,
      customer: customerName ? { name: customerName } : null,
      items: lines.map(({ itemCode, itemName, ...l }) => ({ ...l, item: itemName ? { code: itemCode, name: itemName } : null })),
    }
  },

  createDispatchNote: async (data: CreateDispatchNote, createdBy: string) => {
    // Customer comes from the sales order — never from the client.
    const [so] = await db.select({ id: salesOrders.id, customerId: salesOrders.customerId, status: salesOrders.status })
      .from(salesOrders).where(eq(salesOrders.id, data.soId)).limit(1)
    if (!so) throw new AppError('Sales order not found', 404)
    if (['CANCELLED', 'CLOSED'].includes(so.status)) throw new AppError(`Cannot dispatch against a ${so.status} sales order`, 400)

    const { items: lines = [], ...header } = data
    const resolved = []
    for (const line of lines) {
      const [soItem] = await db.select({ itemId: soItems.itemId, qty: soItems.qty, qtyDispatched: soItems.qtyDispatched })
        .from(soItems).where(and(eq(soItems.id, line.soItemId), eq(soItems.soId, data.soId))).limit(1)
      if (!soItem) throw new AppError('Sales order line not found on this order', 404)
      const [fg] = await db.select({ itemId: finishedGoods.itemId, status: finishedGoods.status })
        .from(finishedGoods).where(eq(finishedGoods.id, line.finishedGoodsId)).limit(1)
      if (!fg) throw new AppError('Finished goods record not found', 404)
      if (fg.status !== 'AVAILABLE') throw new AppError(`Finished goods are ${fg.status}`, 400)
      if (fg.itemId !== soItem.itemId) throw new AppError('Finished goods item does not match the order line', 400)
      if (num(line.qty) > num(soItem.qty) - num(soItem.qtyDispatched)) throw new AppError('Dispatch qty exceeds the pending order qty', 400)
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
    return dn
  },

  updateDispatchNote: async (id: string, data: UpdateDispatchNote) => {
    const [dn] = await db.update(dispatchNotes).set(nonEmpty(data)).where(eq(dispatchNotes.id, id)).returning(dnRef)
    if (!dn) throw new AppError('Dispatch note not found', 404)
    return dn
  },

  dispatch: async (id: string) => {
    const [dn] = await db.select({ status: dispatchNotes.status }).from(dispatchNotes).where(eq(dispatchNotes.id, id)).limit(1)
    if (!dn) throw new AppError('Dispatch note not found', 404)
    if (dn.status !== 'DRAFT') throw new AppError(`Dispatch note is already ${dn.status}`, 400)

    const dnItems = await db.select({ finishedGoodsId: dispatchItems.finishedGoodsId, soItemId: dispatchItems.soItemId, qty: dispatchItems.qty })
      .from(dispatchItems).where(eq(dispatchItems.dnId, id))

    for (const item of dnItems) {
      await db.update(finishedGoods).set({ status: 'DISPATCHED' }).where(eq(finishedGoods.id, item.finishedGoodsId))
      await db.update(soItems)
        .set({ qtyDispatched: sql`${soItems.qtyDispatched} + ${item.qty}` })
        .where(eq(soItems.id, item.soItemId))
    }

    const [updated] = await db.update(dispatchNotes)
      .set({ status: 'DISPATCHED', dispatchDate: new Date() })
      .where(eq(dispatchNotes.id, id))
      .returning(dnRef)
    return updated
  },

  deliver: async (id: string) => {
    const [dn] = await db.select({ status: dispatchNotes.status }).from(dispatchNotes).where(eq(dispatchNotes.id, id)).limit(1)
    if (!dn) throw new AppError('Dispatch note not found', 404)
    if (dn.status !== 'DISPATCHED') throw new AppError(`Only a DISPATCHED note can be delivered (is ${dn.status})`, 400)
    const [updated] = await db.update(dispatchNotes).set({ status: 'DELIVERED' }).where(eq(dispatchNotes.id, id)).returning(dnRef)
    return updated
  },

  // ── INVOICES ───────────────────────────────────────────────────────────────
  createInvoiceFromDispatchNote: async (data: CreateInvoice, createdBy: string) => {
    const [dn] = await db.select({ id: dispatchNotes.id, soId: dispatchNotes.soId, customerId: dispatchNotes.customerId })
      .from(dispatchNotes).where(eq(dispatchNotes.id, data.dnId)).limit(1)
    if (!dn) throw new AppError('Dispatch note not found', 404)

    const [existing] = await db.select({ invNo: invoices.invNo }).from(invoices)
      .where(and(eq(invoices.dnId, data.dnId), ne(invoices.status, 'CANCELLED'))).limit(1)
    if (existing) throw new AppError(`Dispatch note is already invoiced (${existing.invNo})`, 400)

    // Prices come from the sales order lines, not from the client.
    const dnLines = await db
      .select({ soItemId: dispatchItems.soItemId, itemId: dispatchItems.itemId, qty: dispatchItems.qty, unitPrice: soItems.unitPrice })
      .from(dispatchItems)
      .innerJoin(soItems, eq(dispatchItems.soItemId, soItems.id))
      .where(eq(dispatchItems.dnId, data.dnId))
    if (!dnLines.length) throw new AppError('Dispatch note has no items to invoice', 400)

    const taxPct = data.taxPct ?? DEFAULT_TAX_PCT
    const lines = dnLines.map(l => ({ ...l, taxPct, amount: round(num(l.qty) * num(l.unitPrice)) }))
    const totals = computeInvoiceTotals(lines, data.discountAmount ?? 0)

    const [customer] = await db.select({ creditTermsDays: customers.creditTermsDays }).from(customers).where(eq(customers.id, dn.customerId)).limit(1)
    const invoiceDate = data.invoiceDate ?? new Date()
    const dueDate = data.dueDate ?? new Date(invoiceDate.getTime() + (customer?.creditTermsDays ?? 30) * DAY_MS)

    const invNo = await generateNumber('INVOICE')
    const [invoice] = await db.insert(invoices).values({
      invNo,
      soId: dn.soId,
      dnId: data.dnId,
      customerId: dn.customerId,
      invoiceDate,
      dueDate,
      subtotal: money(totals.subtotal),
      taxAmount: money(totals.taxAmount),
      discountAmount: money(totals.discountAmount),
      totalAmount: money(totals.totalAmount),
      notes: data.notes ?? null,
      status: 'DRAFT',
      createdBy,
    }).returning(invoiceRef)

    await db.insert(invoiceItems).values(lines.map(l => ({
      invoiceId: invoice.id,
      soItemId: l.soItemId,
      itemId: l.itemId,
      qty: l.qty,
      unitPrice: l.unitPrice,
      taxPct: String(l.taxPct),
      amount: money(l.amount),
    })))
    return invoice
  },

  listInvoices: async (params: InvoiceListQuery) => {
    const { page, pageSize, offset } = pageOf(params)
    const where = whereOf([
      params.status ? eq(invoices.status, params.status as InvoiceStatus) : undefined,
      params.customerId ? eq(invoices.customerId, params.customerId) : undefined,
      params.search ? or(ilike(invoices.invNo, `%${params.search}%`), ilike(customers.name, `%${params.search}%`)) : undefined,
    ])

    const rows = await db
      .select({
        id: invoices.id,
        invNo: invoices.invNo,
        soId: invoices.soId,
        dnId: invoices.dnId,
        customerId: invoices.customerId,
        invoiceDate: invoices.invoiceDate,
        dueDate: invoices.dueDate,
        subtotal: invoices.subtotal,
        taxAmount: invoices.taxAmount,
        discountAmount: invoices.discountAmount,
        totalAmount: invoices.totalAmount,
        paidAmount: invoices.paidAmount,
        status: invoices.status,
        createdAt: invoices.createdAt,
        customerName: customers.name,
        dnNo: dispatchNotes.dnNo,
      })
      .from(invoices)
      .leftJoin(customers, eq(invoices.customerId, customers.id))
      .leftJoin(dispatchNotes, eq(invoices.dnId, dispatchNotes.id))
      .where(where)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(invoices.createdAt))

    const [{ total }] = await db
      .select({ total: count() })
      .from(invoices)
      .leftJoin(customers, eq(invoices.customerId, customers.id))
      .where(where)

    // KPI cards: computed across all invoices (not just this page)
    const [s] = await db
      .select({
        pending: sql<string>`count(*) filter (where ${invoices.status} in ('DRAFT', 'SENT'))`,
        overdue: sql<string>`count(*) filter (where ${invoices.dueDate} < now() and ${invoices.status} not in ('PAID', 'CANCELLED'))`,
        outstanding: sql<string>`coalesce(sum(${invoices.totalAmount} - ${invoices.paidAmount}) filter (where ${invoices.status} not in ('PAID', 'CANCELLED')), 0)`,
      })
      .from(invoices)

    const itemsOut = rows.map(({ customerName, dnNo, ...r }) => ({
      ...r,
      ...invoiceComputed(r),
      customer: customerName ? { name: customerName } : null,
      dispatchNote: dnNo ? { dnNo } : null,
    }))
    return {
      items: itemsOut,
      total: Number(total),
      page,
      pageSize,
      summary: { pending: num(s?.pending), overdue: num(s?.overdue), outstanding: round(num(s?.outstanding)) },
    }
  },

  getInvoice: async (id: string) => {
    const [invoice] = await db
      .select({
        id: invoices.id,
        invNo: invoices.invNo,
        soId: invoices.soId,
        dnId: invoices.dnId,
        customerId: invoices.customerId,
        invoiceDate: invoices.invoiceDate,
        dueDate: invoices.dueDate,
        subtotal: invoices.subtotal,
        taxAmount: invoices.taxAmount,
        discountAmount: invoices.discountAmount,
        totalAmount: invoices.totalAmount,
        paidAmount: invoices.paidAmount,
        status: invoices.status,
        notes: invoices.notes,
        createdAt: invoices.createdAt,
        customerName: customers.name,
        customerGstNumber: customers.gstNumber,
        dnNo: dispatchNotes.dnNo,
        soNo: salesOrders.soNo,
      })
      .from(invoices)
      .leftJoin(customers, eq(invoices.customerId, customers.id))
      .leftJoin(dispatchNotes, eq(invoices.dnId, dispatchNotes.id))
      .leftJoin(salesOrders, eq(invoices.soId, salesOrders.id))
      .where(eq(invoices.id, id))
      .limit(1)
    if (!invoice) throw new AppError('Invoice not found', 404)

    const lines = await db
      .select({
        id: invoiceItems.id,
        itemId: invoiceItems.itemId,
        description: invoiceItems.description,
        qty: invoiceItems.qty,
        unitPrice: invoiceItems.unitPrice,
        taxPct: invoiceItems.taxPct,
        amount: invoiceItems.amount,
        itemCode: items.code,
        itemName: items.name,
      })
      .from(invoiceItems)
      .leftJoin(items, eq(invoiceItems.itemId, items.id))
      .where(eq(invoiceItems.invoiceId, id))

    const paymentList = await db
      .select({
        id: payments.id,
        paymentDate: payments.paymentDate,
        amount: payments.amount,
        paymentMode: payments.paymentMode,
        referenceNo: payments.referenceNo,
        notes: payments.notes,
      })
      .from(payments)
      .where(eq(payments.invoiceId, id))
      .orderBy(desc(payments.paymentDate))

    const { customerName, customerGstNumber, dnNo, soNo, ...rest } = invoice
    return {
      ...rest,
      ...invoiceComputed(invoice),
      customer: { id: invoice.customerId, name: customerName, gstNumber: customerGstNumber },
      dispatchNote: dnNo ? { dnNo } : null,
      salesOrder: soNo ? { soNo } : null,
      items: lines.map(({ itemCode, itemName, ...l }) => ({ ...l, item: itemName ? { code: itemCode, name: itemName } : null })),
      payments: paymentList,
    }
  },

  updateInvoice: async (id: string, data: UpdateInvoice) => {
    const [current] = await db.select({ status: invoices.status }).from(invoices).where(eq(invoices.id, id)).limit(1)
    if (!current) throw new AppError('Invoice not found', 404)
    const { discountAmount, ...rest } = data

    let totals: Partial<Record<'subtotal' | 'taxAmount' | 'discountAmount' | 'totalAmount', string>> = {}
    if (discountAmount !== undefined) {
      if (current.status !== 'DRAFT') throw new AppError('Discount can only be changed on a DRAFT invoice', 400)
      const lines = await db.select({ amount: invoiceItems.amount, taxPct: invoiceItems.taxPct })
        .from(invoiceItems).where(eq(invoiceItems.invoiceId, id))
      const t = computeInvoiceTotals(lines.map(l => ({ amount: num(l.amount), taxPct: l.taxPct == null ? DEFAULT_TAX_PCT : num(l.taxPct) })), discountAmount)
      totals = { subtotal: money(t.subtotal), taxAmount: money(t.taxAmount), discountAmount: money(t.discountAmount), totalAmount: money(t.totalAmount) }
    }

    const [invoice] = await db.update(invoices).set(nonEmpty({ ...rest, ...totals })).where(eq(invoices.id, id)).returning(invoiceRef)
    return invoice
  },

  sendInvoice: async (id: string) => {
    const [current] = await db.select({ status: invoices.status }).from(invoices).where(eq(invoices.id, id)).limit(1)
    if (!current) throw new AppError('Invoice not found', 404)
    if (current.status !== 'DRAFT') throw new AppError(`Cannot send a ${current.status} invoice`, 400)
    const [invoice] = await db.update(invoices).set({ status: 'SENT' }).where(eq(invoices.id, id)).returning(invoiceRef)
    return invoice
  },

  cancelInvoice: async (id: string, reason?: string | null) => {
    const [current] = await db.select({ status: invoices.status, paidAmount: invoices.paidAmount, notes: invoices.notes })
      .from(invoices).where(eq(invoices.id, id)).limit(1)
    if (!current) throw new AppError('Invoice not found', 404)
    if (current.status === 'CANCELLED') throw new AppError('Invoice is already cancelled', 400)
    if (num(current.paidAmount) > 0) throw new AppError('Cannot cancel an invoice with recorded payments', 400)
    const notes = reason ? [current.notes, `Cancelled: ${reason}`].filter(Boolean).join('\n') : current.notes
    const [invoice] = await db.update(invoices).set({ status: 'CANCELLED', notes }).where(eq(invoices.id, id)).returning(invoiceRef)
    return invoice
  },

  recordPayment: async (invoiceId: string, data: RecordPayment, createdBy: string) => {
    const [invoice] = await db.select({ status: invoices.status, totalAmount: invoices.totalAmount, paidAmount: invoices.paidAmount })
      .from(invoices).where(eq(invoices.id, invoiceId)).limit(1)
    if (!invoice) throw new AppError('Invoice not found', 404)
    if (['CANCELLED', 'PAID'].includes(invoice.status)) throw new AppError(`Cannot record a payment on a ${invoice.status} invoice`, 400)

    const balance = round(num(invoice.totalAmount) - num(invoice.paidAmount))
    if (data.amount > balance + 0.005) throw new AppError(`Payment exceeds the balance due (${balance.toFixed(2)})`, 400)

    const [payment] = await db.insert(payments).values({
      ...data,
      amount: money(data.amount),
      invoiceId,
      createdBy,
      paymentDate: data.paymentDate ?? new Date(),
    }).returning({ id: payments.id, amount: payments.amount, paymentDate: payments.paymentDate, paymentMode: payments.paymentMode })

    const newPaid = round(num(invoice.paidAmount) + data.amount)
    const status: InvoiceStatus = newPaid >= num(invoice.totalAmount) ? 'PAID' : 'PARTIALLY_PAID'
    await db.update(invoices).set({ paidAmount: money(newPaid), status }).where(eq(invoices.id, invoiceId))

    return { ...payment, invoiceStatus: status, balanceDue: round(num(invoice.totalAmount) - newPaid) }
  },
}
