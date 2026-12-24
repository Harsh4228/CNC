import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { balancePaise, creditPaise, duePaise, isBilledInvoice, isOpenInvoice, toPaise } from '@/modules/finance/billMoney'
import { invoiceMoney } from '@/modules/dispatch/invoiceLedger'
import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, asc, sql, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  vendors, items, salesOrders, customerComplaints, invoices, quotations, dispatchNotes, workOrders,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { redact, type RedactRules } from '@/utils/visibility'
import { customerCols, type CustomerInsert } from '../master.types'
import { insertVendor } from '../vendorCode'
import {
  listParams, role, sendPage, paginate, whereAll, searchOn, n, pct, money, daysBetween, agingBucket,
} from '../master.helpers'

// ── Field visibility per role (see utils/visibility) ─────────────────────────
const invoiceRules: RedactRules = { cost: ['totalAmount', 'paidAmount', 'balance'] }
const quotationRules: RedactRules = { cost: ['totalAmount'] }
const summaryRules: RedactRules = { cost: ['totalRevenue', 'totalPaid', 'totalOutstanding', 'creditWithUs', 'overdueAmount', 'aging'] }

/** Invoices with the outstanding balance and overdue flag computed here. */
const findInvoices = async (customerId: string) => {
  const rows = await db.select({
    id: invoices.id, invNo: invoices.invNo, invoiceDate: invoices.invoiceDate, dueDate: invoices.dueDate,
    totalAmount: invoices.totalAmount, paidAmount: invoices.paidAmount, creditedAmount: invoices.creditedAmount, adjustedAmount: invoices.adjustedAmount, status: invoices.status,
  })
    .from(invoices)
    .where(eq(invoices.customerId, customerId))
    .orderBy(desc(invoices.invoiceDate))
  const now = new Date()
  const invoicesWithBalance = rows.map(inv => {
    // below zero: the customer has that much credit with us on this invoice
    const balance = balancePaise(invoiceMoney(inv)) / 100
    const open = isOpenInvoice(inv.status)
    return { ...inv, balance, isOpen: open, isOverdue: open && !!inv.dueDate && inv.dueDate < now }
  })
  return invoicesWithBalance
}

export const customerController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(vendors, ['id', 'code', 'name', 'contactPerson', 'phone', 'email', 'address', 'city', 'state', 'gstNumber', 'creditTermsDays', 'notes', 'isActive']), vendors.id)
      const params = listParams(req)
      const where = tq.whereWith(whereAll([
        searchOn(params.search, vendors.name, vendors.code),
        params.isActive !== undefined ? eq(vendors.isActive, params.isActive) : undefined,
      ]))
      const result = await paginate(params, vendors, where, (limit, offset) =>
        db.select(customerCols).from(vendors).where(where).orderBy(...tq.orderBy(asc(vendors.name))).limit(limit).offset(offset))
      sendPage(res, result)
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [customer] = await db.select(customerCols).from(vendors).where(eq(vendors.id, req.params.id)).limit(1)
      if (!customer) throw new AppError('Customer not found', 404)
      success(res, customer)
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as Omit<CustomerInsert, 'code'> & { code?: string }
      const { id } = await db.transaction(tx => insertVendor(tx, data))
      const [customer] = await db.select(customerCols).from(vendors).where(eq(vendors.id, id)).limit(1)
      success(res, customer, 'Customer created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as Partial<CustomerInsert>
      const [customer] = await db
        .update(vendors)
        .set({ ...data, updatedAt: new Date() })
        .where(eq(vendors.id, req.params.id))
        .returning(customerCols)
      if (!customer) throw new AppError('Customer not found', 404)
      success(res, customer, 'Customer updated')
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await db.update(vendors).set({ isActive: false, updatedAt: new Date() }).where(eq(vendors.id, req.params.id))
      success(res, null, 'Customer deactivated')
    } catch (err) { next(err) }
  },

  getOrders: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const orders = await db.select({
        id: salesOrders.id, soNo: salesOrders.soNo, customerPoNo: salesOrders.customerPoNo,
        soDate: salesOrders.soDate, deliveryDate: salesOrders.deliveryDate, status: salesOrders.status,
      })
        .from(salesOrders)
        .where(eq(salesOrders.customerId, req.params.id))
        .orderBy(desc(salesOrders.soDate))
      success(res, orders)
    } catch (err) { next(err) }
  },

  getComplaints: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const complaints = await db.select({
        id: customerComplaints.id, complaintNo: customerComplaints.complaintNo,
        complaintDate: customerComplaints.complaintDate, severity: customerComplaints.severity,
        status: customerComplaints.status, description: customerComplaints.description,
      })
        .from(customerComplaints)
        .where(eq(customerComplaints.customerId, req.params.id))
        .orderBy(desc(customerComplaints.complaintDate))
      success(res, complaints)
    } catch (err) { next(err) }
  },

  getPayments: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const invoiceRows = await findInvoices(req.params.id)
      success(res, redact(role(req), invoiceRows, invoiceRules))
    } catch (err) { next(err) }
  },

  getItems: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parts = await db.select({
        id: items.id, code: items.code, name: items.name, drawingNo: items.drawingNo,
        materialSpec: items.materialSpec, unit: items.unit, isActive: items.isActive,
      })
        .from(items)
        .where(eq(items.customerId, req.params.id))
        .orderBy(asc(items.code))
      success(res, parts)
    } catch (err) { next(err) }
  },

  getQuotations: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const quotes = await db.select({
        id: quotations.id, quotNo: quotations.quotNo, createdAt: quotations.createdAt,
        validUntil: quotations.validUntil, totalAmount: quotations.totalAmount, status: quotations.status,
      })
        .from(quotations)
        .where(eq(quotations.customerId, req.params.id))
        .orderBy(desc(quotations.createdAt))
      success(res, redact(role(req), quotes, quotationRules))
    } catch (err) { next(err) }
  },

  getDispatchNotes: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const notes = await db.select({
        id: dispatchNotes.id, dnNo: dispatchNotes.dnNo, dispatchDate: dispatchNotes.dispatchDate,
        transporter: dispatchNotes.transporter, vehicleNo: dispatchNotes.vehicleNo,
        totalQty: dispatchNotes.totalQty, status: dispatchNotes.status,
      })
        .from(dispatchNotes)
        .where(eq(dispatchNotes.customerId, req.params.id))
        .orderBy(desc(dispatchNotes.createdAt))
      success(res, notes)
    } catch (err) { next(err) }
  },

  getActiveProduction: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db
        .select({
          id: workOrders.id, woNo: workOrders.woNo, soNo: salesOrders.soNo, itemName: items.name,
          itemCode: items.code, drawingNo: items.drawingNo, qty: workOrders.qty,
          qtyCompleted: workOrders.qtyCompleted, qtyRejected: workOrders.qtyRejected,
          status: workOrders.status, dueDate: workOrders.dueDate, priority: workOrders.priority,
        })
        .from(workOrders)
        .leftJoin(salesOrders, eq(workOrders.soId, salesOrders.id))
        .leftJoin(items, eq(workOrders.itemId, items.id))
        .where(and(
          eq(salesOrders.customerId, req.params.id),
          inArray(workOrders.status, ['PLANNED', 'RELEASED', 'IN_PROGRESS']),
        ))
        .orderBy(asc(workOrders.dueDate))
      const now = new Date()
      const production = rows.map(r => ({
        ...r,
        progressPct: n(r.qty) > 0 ? Math.round((n(r.qtyCompleted) / n(r.qty)) * 100) : 0,
        isOverdue: !!r.dueDate && r.dueDate < now,
      }))
      success(res, production)
    } catch (err) { next(err) }
  },

  /** KPIs for the customer detail page: billing, aging, delivery and quote performance. */
  getSummary: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const customerId = req.params.id
      const [invoiceRows, [orderAgg], [complaintAgg], dispatchRows, [quoteAgg], [woAgg], [itemAgg]] = await Promise.all([
        findInvoices(customerId),
        db.select({ total: count() }).from(salesOrders).where(eq(salesOrders.customerId, customerId)),
        db.select({
          total: count(),
          open: sql<number>`count(*) filter (where ${customerComplaints.status} in ('OPEN', 'IN_PROGRESS'))::int`,
        }).from(customerComplaints).where(eq(customerComplaints.customerId, customerId)),
        db.select({ dispatchDate: dispatchNotes.dispatchDate, status: dispatchNotes.status, deliveryDate: salesOrders.deliveryDate })
          .from(dispatchNotes)
          .leftJoin(salesOrders, eq(dispatchNotes.soId, salesOrders.id))
          .where(eq(dispatchNotes.customerId, customerId)),
        db.select({
          total: count(),
          won: sql<number>`count(*) filter (where ${quotations.status} = 'ACCEPTED')::int`,
        }).from(quotations).where(eq(quotations.customerId, customerId)),
        db.select({ total: count() })
          .from(workOrders)
          .innerJoin(salesOrders, eq(workOrders.soId, salesOrders.id))
          .where(and(eq(salesOrders.customerId, customerId), inArray(workOrders.status, ['PLANNED', 'RELEASED', 'IN_PROGRESS']))),
        db.select({ total: count() }).from(items).where(eq(items.customerId, customerId)),
      ])

      const now = new Date()
      // Real bills only (no drafts, no cancelled ones), less their credit notes; money in paise (billMoney.ts)
      const bills = invoiceRows.filter(i => isBilledInvoice(i.status))
      const sumP = (f: (i: typeof bills[number]) => number) => bills.reduce((s, i) => s + f(i), 0)
      const totalRevenue = sumP(i => toPaise(i.totalAmount) - toPaise(i.creditedAmount)) / 100
      const totalPaid = sumP(i => toPaise(i.paidAmount)) / 100
      const totalOutstanding = sumP(i => (i.isOpen ? duePaise(invoiceMoney(i)) : 0)) / 100
      const creditWithUs = sumP(i => creditPaise(invoiceMoney(i))) / 100
      const overdue = invoiceRows.filter(i => i.isOverdue)
      const aging = { '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 }
      overdue.forEach(i => { aging[agingBucket(daysBetween(i.dueDate!, now))] += i.balance })
      const roundedAging = Object.fromEntries(Object.entries(aging).map(([k, v]) => [k, money(v)]))

      const dispatched = dispatchRows.filter(d => d.status === 'DISPATCHED' || d.status === 'DELIVERED')
      const onTime = dispatched.filter(d => d.dispatchDate && (!d.deliveryDate || d.dispatchDate <= d.deliveryDate)).length
      const quoteTotal = Number(quoteAgg.total)
      const onTimePct = pct(onTime, dispatched.length)
      const conversionRate = pct(Number(quoteAgg.won), quoteTotal)

      const summary = {
        totalOrders: Number(orderAgg.total),
        invoiceCount: invoiceRows.length,
        totalRevenue,
        totalPaid,
        totalOutstanding,
        /** Credit the customer has with us (credit notes issued after they paid), to use on a bill or refund */
        creditWithUs,
        overdueCount: overdue.length,
        overdueAmount: money(overdue.reduce((s, i) => s + i.balance, 0)),
        aging: roundedAging,
        complaintCount: Number(complaintAgg.total),
        openComplaints: Number(complaintAgg.open),
        dispatchCount: dispatchRows.length,
        onTimeDispatches: onTime,
        onTimePct: onTimePct === null ? null : Math.round(onTimePct),
        quotationCount: quoteTotal,
        quotationWonCount: Number(quoteAgg.won),
        conversionRate: conversionRate === null ? null : Math.round(conversionRate),
        activeWorkOrders: Number(woAgg.total),
        partCount: Number(itemAgg.total),
      }
      success(res, redact(role(req), summary, summaryRules))
    } catch (err) { next(err) }
  },
}
