import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, asc, sql, ilike, or, ne, lte } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import { invoices, vendors } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import type { ArListQuery, RecordPaymentInput } from '../finance.validation'
import { round2, whereOf, balanceSql } from '../finance.helpers'
import { balancePaise, isOpenInvoice } from '../billMoney'
import { invoiceMoney, recordInvoicePayment } from '@/modules/dispatch/invoiceLedger'

// Every finance route is restricted to finance.view / finance.edit in finance.routes.ts,
// so revenue / margin / receivable figures need no per-field redaction here.

const DAY_MS = 24 * 60 * 60 * 1000

// Bills still being paid. A DRAFT is not a bill yet (it is not in GST, Tally or the customer portal either)
const isOpen = sql`${invoices.status} in ('SENT', 'PARTIALLY_PAID', 'OVERDUE')`
const owed = sql`greatest(${balanceSql}, 0)`
const isPastDue = sql`${invoices.dueDate} is not null and ${invoices.dueDate} < now()`
const pastDueBetween = (fromDays: number, toDays?: number) => (toDays === undefined
  ? sql`${invoices.dueDate} < now() - make_interval(days => ${fromDays})`
  : sql`${invoices.dueDate} < now() - make_interval(days => ${fromDays}) and ${invoices.dueDate} >= now() - make_interval(days => ${toDays})`)
const sumBalanceWhere = (cond: SQL) =>
  sql<string>`coalesce(sum(${owed}) filter (where ${isOpen} and ${cond}), 0)`

/** Receivable totals + ageing buckets (outstanding balance by days past due). */
const receivableAggregates = {
  totalReceivable: sql<string>`coalesce(sum(${owed}) filter (where ${isOpen}), 0)`,
  openCount: sql<number>`count(*) filter (where ${isOpen})::int`,
  overdueCount: sql<number>`count(*) filter (where ${isOpen} and ${isPastDue})::int`,
  overdueAmount: sumBalanceWhere(isPastDue),
  paidCount: sql<number>`count(*) filter (where ${invoices.status} = 'PAID')::int`,
  notDue: sumBalanceWhere(sql`(${invoices.dueDate} is null or ${invoices.dueDate} >= now())`),
  d1to30: sumBalanceWhere(sql`${invoices.dueDate} < now() and ${invoices.dueDate} >= now() - interval '30 days'`),
  d31to60: sumBalanceWhere(pastDueBetween(30, 60)),
  d61to90: sumBalanceWhere(pastDueBetween(60, 90)),
  d90plus: sumBalanceWhere(pastDueBetween(90)),
}

type ReceivableAgg = { [K in keyof typeof receivableAggregates]: string | number }
const shapeReceivables = (a?: ReceivableAgg) => ({
  totalReceivable: round2(Number(a?.totalReceivable ?? 0)),
  openCount: Number(a?.openCount ?? 0),
  overdueCount: Number(a?.overdueCount ?? 0),
  overdueAmount: round2(Number(a?.overdueAmount ?? 0)),
  paidCount: Number(a?.paidCount ?? 0),
  ageing: [
    { bucket: 'NOT_DUE', label: 'Not due', amount: round2(Number(a?.notDue ?? 0)) },
    { bucket: '1_30', label: '1–30 days', amount: round2(Number(a?.d1to30 ?? 0)) },
    { bucket: '31_60', label: '31–60 days', amount: round2(Number(a?.d31to60 ?? 0)) },
    { bucket: '61_90', label: '61–90 days', amount: round2(Number(a?.d61to90 ?? 0)) },
    { bucket: '90_PLUS', label: '90+ days', amount: round2(Number(a?.d90plus ?? 0)) },
  ],
})

/** Per-invoice computed fields the AR pages display. */
const withBalance = <T extends { totalAmount: string; paidAmount: string; creditedAmount: string; adjustedAmount: string; dueDate: Date | null; status: string }>(inv: T, now = new Date()) => {
  // below zero: the customer has that much credit with us on this invoice
  const balanceDue = balancePaise(invoiceMoney(inv)) / 100
  const open = isOpenInvoice(inv.status)
  const isOverdue = open && !!inv.dueDate && inv.dueDate < now
  const daysOverdue = isOverdue ? Math.floor((now.getTime() - inv.dueDate!.getTime()) / DAY_MS) : 0
  return { ...inv, balanceDue, isOverdue, daysOverdue }
}

export const receivableController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, {
        ...tableColumns(invoices, ['id', 'invNo', 'invoiceDate', 'dueDate', 'totalAmount', 'paidAmount', 'status']),
        customerName: vendors.name, balanceDue: { kind: 'number', expression: balanceSql },
      }, invoices.id)
      const params = req.query as unknown as ArListQuery
      const page = params.page ?? 1
      const pageSize = params.pageSize ?? 20
      const offset = (page - 1) * pageSize
      const s = params.search ? `%${params.search}%` : undefined

      const filters = tq.whereWith(whereOf([
        params.status ? eq(invoices.status, params.status) : undefined,
        params.customerId ? eq(invoices.customerId, params.customerId) : undefined,
        s ? or(ilike(invoices.invNo, s), ilike(vendors.name, s)) : undefined,
      ]))

      const rows = await db
        .select({
          id: invoices.id,
          invNo: invoices.invNo,
          invoiceDate: invoices.invoiceDate,
          dueDate: invoices.dueDate,
          totalAmount: invoices.totalAmount,
          paidAmount: invoices.paidAmount,
          creditedAmount: invoices.creditedAmount,
          adjustedAmount: invoices.adjustedAmount,
          status: invoices.status,
          customerName: vendors.name,
        })
        .from(invoices)
        .leftJoin(vendors, eq(invoices.customerId, vendors.id))
        .where(filters)
        .orderBy(...tq.orderBy(desc(invoices.invoiceDate)))
        .limit(pageSize)
        .offset(offset)

      const [agg] = await db
        .select({ total: count(), ...receivableAggregates })
        .from(invoices)
        .leftJoin(vendors, eq(invoices.customerId, vendors.id))
        .where(filters)

      const now = new Date()
      const result = {
        items: rows.map(r => withBalance(r, now)),
        total: Number(agg?.total ?? 0),
        page,
        pageSize,
        summary: shapeReceivables(agg),
      }
      success(res, { ...result, limit: result.pageSize, totalPages: Math.ceil(result.total / result.pageSize) })
    } catch (err) { next(err) }
  },

  /** Ageing of all open receivables (not filtered). */
  getAgeing: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const [agg] = await db.select(receivableAggregates).from(invoices)
      success(res, shapeReceivables(agg))
    } catch (err) { next(err) }
  },

  recordPayment: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const d = req.body as RecordPaymentInput
      const result = await db.transaction(tx => recordInvoicePayment(tx, d.invoiceId, d, { userId: req.user?.userId, ip: req.ip ?? null }))
      success(res, result, 'Payment recorded')
    } catch (err) { next(err) }
  },

  getOverdue: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const overdueWhere = and(isOpen, lte(invoices.dueDate, new Date()))
      // Flag overdue invoices in one statement (was one UPDATE per invoice)
      await db.update(invoices)
        .set({ status: 'OVERDUE' })
        .where(and(overdueWhere, ne(invoices.status, 'OVERDUE')))

      const rows = await db
        .select({
          id: invoices.id,
          invNo: invoices.invNo,
          customerId: invoices.customerId,
          customerName: vendors.name,
          invoiceDate: invoices.invoiceDate,
          dueDate: invoices.dueDate,
          totalAmount: invoices.totalAmount,
          paidAmount: invoices.paidAmount,
          creditedAmount: invoices.creditedAmount,
          adjustedAmount: invoices.adjustedAmount,
          status: invoices.status,
        })
        .from(invoices)
        .leftJoin(vendors, eq(invoices.customerId, vendors.id))
        .where(overdueWhere)
        .orderBy(asc(invoices.dueDate))
      const now = new Date()
      success(res, rows.map(r => withBalance(r, now)))
    } catch (err) { next(err) }
  },
}
