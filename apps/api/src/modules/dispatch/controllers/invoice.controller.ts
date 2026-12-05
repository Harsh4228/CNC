import { splitGst } from '../gst'
import { getHsnDefaults, hsnFor } from '@/services/hsnDefaults'
import { companyDetails } from '@/modules/sales/controllers/quotation.controller'
import { syncSalesOrderStatus } from '@/modules/sales/salesOrderStatus'
import { tableQueryFor } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, ilike, or, ne, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  dispatchNotes, dispatchItems, invoices, invoiceItems, payments, soItems, salesOrders, vendors, items,
} from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import type { InvoiceListQuery, CreateInvoice, UpdateInvoice, RecordPayment } from '../dispatch.validation'
import { invoiceRef, type InvoiceStatus } from '../dispatch.types'
import { round, num, money, pageOf, whereOf, nonEmpty } from '../dispatch.helpers'
import { computeInvoiceTotals } from '../invoiceTotals'
import { issuedCreditNotesOn } from './creditNote.controller'
import { qrImageOf } from './einvoice.controller'
import { rulesOf } from '@/services/companySettings'

// Invoice routes are limited to roles with finance.view / finance.edit, so prices and totals
// need no further redaction here.

/** Invoice lines saved before per-line rates existed carry no rate: they were charged 18 % */
const LEGACY_TAX_PCT = 18
const DAY_MS = 24 * 60 * 60 * 1000

const invoiceComputed = (inv: { totalAmount: string; paidAmount: string; creditedAmount: string; dueDate: Date | null; status: InvoiceStatus }) => ({
  balanceDue: round(num(inv.totalAmount) - num(inv.paidAmount) - num(inv.creditedAmount)),
  isOverdue: !!inv.dueDate && inv.dueDate.getTime() < Date.now() && !['PAID', 'CANCELLED'].includes(inv.status),
})

/** The invoice's tax columns; they always add up to the tax. */
export const gstColumns = (tax: number, seller: string | null | undefined, buyer: string | null | undefined, buyerState?: string | null) => {
  const s = splitGst(tax, seller, buyer, buyerState)
  return { cgstAmount: s.cgst.toFixed(2), sgstAmount: s.sgst.toFixed(2), igstAmount: s.igst.toFixed(2) }
}

export const invoiceController = {
  /** Creates an invoice from a dispatch note. */
  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CreateInvoice
      const createdBy = req.user!.userId
      const [dn] = await db.select({ id: dispatchNotes.id, soId: dispatchNotes.soId, customerId: dispatchNotes.customerId, status: dispatchNotes.status })
        .from(dispatchNotes).where(eq(dispatchNotes.id, data.dnId)).limit(1)
      if (!dn) throw new AppError('Dispatch note not found', 404)
      if (dn.status === 'DRAFT') throw new AppError('Dispatch the goods before invoicing them', 400)

      const [existing] = await db.select({ invNo: invoices.invNo }).from(invoices)
        .where(and(eq(invoices.dnId, data.dnId), ne(invoices.status, 'CANCELLED'))).limit(1)
      if (existing) throw new AppError(`Dispatch note is already invoiced (${existing.invNo})`, 400)

      // Prices come from the sales order lines, not from the client.
      const dnLines = await db
        .select({ hsnCode: items.hsnCode, itemType: items.itemType, soItemId: dispatchItems.soItemId, itemId: dispatchItems.itemId, qty: dispatchItems.qty, unitPrice: soItems.unitPrice })
        .from(dispatchItems)
        .innerJoin(soItems, eq(dispatchItems.soItemId, soItems.id))
        .leftJoin(items, eq(dispatchItems.itemId, items.id))
        .where(eq(dispatchItems.dnId, data.dnId))
      if (!dnLines.length) throw new AppError('Dispatch note has no items to invoice', 400)
      // HSN / SAC: the item's own (older items), else the company default for in-house parts / job work
      const hsnDefaults = await getHsnDefaults()

      // Nobody chose a rate: the company's default (Company rules → Invoicing)
      const taxPct = data.taxPct ?? (await rulesOf('invoicing')).defaultGstRate
      const lines = dnLines.map(l => ({ ...l, taxPct, amount: round(num(l.qty) * num(l.unitPrice)) }))
      const totals = computeInvoiceTotals(lines, data.discountAmount ?? 0)

      const [customer] = await db.select({ creditTermsDays: vendors.creditTermsDays, gstNumber: vendors.gstNumber, state: vendors.state }).from(vendors).where(eq(vendors.id, dn.customerId)).limit(1)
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
        ...gstColumns(totals.taxAmount, (await companyDetails()).gstNumber, customer?.gstNumber, customer?.state),
        placeOfSupply: customer?.state ?? null,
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
        hsnCode: hsnFor(l, hsnDefaults),
        qty: l.qty,
        unitPrice: l.unitPrice,
        taxPct: String(l.taxPct),
        amount: money(l.amount),
      })))
      await syncSalesOrderStatus(db, dn.soId)
      success(res, invoice, 'Invoice created', 201)
    } catch (err) { next(err) }
  },

  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, {
        id: invoices.id, invNo: invoices.invNo, soId: invoices.soId, dnId: invoices.dnId, customerId: invoices.customerId,
        invoiceDate: invoices.invoiceDate, dueDate: invoices.dueDate, subtotal: invoices.subtotal, taxAmount: invoices.taxAmount,
        discountAmount: invoices.discountAmount, totalAmount: invoices.totalAmount, paidAmount: invoices.paidAmount, creditedAmount: invoices.creditedAmount,
        status: invoices.status, createdAt: invoices.createdAt, 'customer.name': vendors.name,
      }, invoices.id)
      const params = req.query as unknown as InvoiceListQuery
      const { page, pageSize, offset } = pageOf(params)
      const where = tq.whereWith(whereOf([
        params.status ? eq(invoices.status, params.status as InvoiceStatus) : undefined,
        params.customerId ? eq(invoices.customerId, params.customerId) : undefined,
        params.search ? or(ilike(invoices.invNo, `%${params.search}%`), ilike(vendors.name, `%${params.search}%`)) : undefined,
      ]))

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
          creditedAmount: invoices.creditedAmount,
          irn: invoices.irn,
          irnCancelledAt: invoices.irnCancelledAt,
          status: invoices.status,
          createdAt: invoices.createdAt,
          customerName: vendors.name,
          dnNo: dispatchNotes.dnNo,
        })
        .from(invoices)
        .leftJoin(vendors, eq(invoices.customerId, vendors.id))
        .leftJoin(dispatchNotes, eq(invoices.dnId, dispatchNotes.id))
        .where(where)
        .limit(pageSize)
        .offset(offset)
        .orderBy(...tq.orderBy(desc(invoices.createdAt)))

      const [{ total: totalRows }] = await db
        .select({ total: count() })
        .from(invoices)
        .leftJoin(vendors, eq(invoices.customerId, vendors.id))
        .where(where)

      // KPI cards: computed across all invoices (not just this page)
      const [s] = await db
        .select({
          pending: sql<string>`count(*) filter (where ${invoices.status} in ('DRAFT', 'SENT'))`,
          overdue: sql<string>`count(*) filter (where ${invoices.dueDate} < now() and ${invoices.status} not in ('PAID', 'CANCELLED'))`,
          outstanding: sql<string>`coalesce(sum(${invoices.totalAmount} - ${invoices.paidAmount} - ${invoices.creditedAmount}) filter (where ${invoices.status} not in ('PAID', 'CANCELLED')), 0)`,
        })
        .from(invoices)

      const itemsOut = rows.map(({ customerName, dnNo, ...r }) => ({
        ...r,
        ...invoiceComputed(r),
        customer: customerName ? { name: customerName } : null,
        dispatchNote: dnNo ? { dnNo } : null,
      }))
      const total = Number(totalRows)
      const summary = { pending: num(s?.pending), overdue: num(s?.overdue), outstanding: round(num(s?.outstanding)) }
      // Whether the e-invoice buttons show (Company rules → Invoicing)
      const { einvoiceMode } = await rulesOf('invoicing')
      success(res, { items: itemsOut, total, page, pageSize, limit: pageSize, totalPages: Math.ceil(total / pageSize), summary, einvoiceMode })
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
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
          cgstAmount: invoices.cgstAmount, sgstAmount: invoices.sgstAmount, igstAmount: invoices.igstAmount, placeOfSupply: invoices.placeOfSupply,
          discountAmount: invoices.discountAmount,
          totalAmount: invoices.totalAmount,
          paidAmount: invoices.paidAmount,
          creditedAmount: invoices.creditedAmount,
          irn: invoices.irn, ackNo: invoices.ackNo, ackDate: invoices.ackDate, signedQrCode: invoices.signedQrCode, irnCancelledAt: invoices.irnCancelledAt,
          ewayBillDate: dispatchNotes.ewayBillDate, ewayBillValidUntil: dispatchNotes.ewayBillValidUntil,
          status: invoices.status,
          notes: invoices.notes,
          createdAt: invoices.createdAt,
          customerName: vendors.name,
          customerAddress: vendors.address, customerCity: vendors.city, customerState: vendors.state,
          vehicleNo: dispatchNotes.vehicleNo, transporter: dispatchNotes.transporter, lrNo: dispatchNotes.lrNo, ewayBillNo: dispatchNotes.ewayBillNo,
          customerGstNumber: vendors.gstNumber,
          dnNo: dispatchNotes.dnNo,
          soNo: salesOrders.soNo,
        })
        .from(invoices)
        .leftJoin(vendors, eq(invoices.customerId, vendors.id))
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
          hsnCode: invoiceItems.hsnCode,
          unit: items.unit,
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

      const { customerName, customerGstNumber, dnNo, soNo, signedQrCode, ...rest } = invoice
      success(res, {
        ...rest,
        // The signed QR as an image for the print (a live IRN only)
        qrImage: invoice.irnCancelledAt ? null : await qrImageOf(signedQrCode),
        ...invoiceComputed(invoice),
        company: await companyDetails(),
        customer: { id: invoice.customerId, name: customerName, gstNumber: customerGstNumber },
        dispatchNote: dnNo ? { dnNo } : null,
        salesOrder: soNo ? { soNo } : null,
        items: lines.map(({ itemCode, itemName, ...l }) => ({ ...l, item: itemName ? { code: itemCode, name: itemName } : null })),
        payments: paymentList,
      })
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const data = req.body as UpdateInvoice
      const [current] = await db.select({ status: invoices.status }).from(invoices).where(eq(invoices.id, id)).limit(1)
      if (!current) throw new AppError('Invoice not found', 404)
      const { discountAmount, ...rest } = data

      let totals: Partial<Record<'subtotal' | 'taxAmount' | 'discountAmount' | 'totalAmount' | 'cgstAmount' | 'sgstAmount' | 'igstAmount', string>> = {}
      if (discountAmount !== undefined) {
        if (current.status !== 'DRAFT') throw new AppError('Discount can only be changed on a DRAFT invoice', 400)
        const lines = await db.select({ amount: invoiceItems.amount, taxPct: invoiceItems.taxPct })
          .from(invoiceItems).where(eq(invoiceItems.invoiceId, id))
        const t = computeInvoiceTotals(lines.map(l => ({ amount: num(l.amount), taxPct: l.taxPct == null ? LEGACY_TAX_PCT : num(l.taxPct) })), discountAmount)
        const [buyer] = await db.select({ gstNumber: vendors.gstNumber, state: vendors.state }).from(invoices).innerJoin(vendors, eq(invoices.customerId, vendors.id)).where(eq(invoices.id, id)).limit(1)
        totals = { ...gstColumns(t.taxAmount, (await companyDetails()).gstNumber, buyer?.gstNumber, buyer?.state), subtotal: money(t.subtotal), taxAmount: money(t.taxAmount), discountAmount: money(t.discountAmount), totalAmount: money(t.totalAmount) }
      }

      const [invoice] = await db.update(invoices).set(nonEmpty({ ...rest, ...totals })).where(eq(invoices.id, id)).returning(invoiceRef)
      success(res, invoice, 'Invoice updated')
    } catch (err) { next(err) }
  },

  send: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [current] = await db.select({ status: invoices.status }).from(invoices).where(eq(invoices.id, id)).limit(1)
      if (!current) throw new AppError('Invoice not found', 404)
      if (current.status !== 'DRAFT') throw new AppError(`Cannot send a ${current.status} invoice`, 400)
      const [invoice] = await db.update(invoices).set({ status: 'SENT' }).where(eq(invoices.id, id)).returning(invoiceRef)
      success(res, invoice, 'Invoice sent')
    } catch (err) { next(err) }
  },

  cancel: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const reason = req.body.reason as string | null | undefined
      const [current] = await db.select({ status: invoices.status, paidAmount: invoices.paidAmount, notes: invoices.notes })
        .from(invoices).where(eq(invoices.id, id)).limit(1)
      if (!current) throw new AppError('Invoice not found', 404)
      if (current.status === 'CANCELLED') throw new AppError('Invoice is already cancelled', 400)
      if (num(current.paidAmount) > 0) throw new AppError('Cannot cancel an invoice with recorded payments', 400)
      if (await issuedCreditNotesOn(db, id)) throw new AppError('This invoice has issued credit notes: cancel them first', 400)
      const [e] = await db.select({ irn: invoices.irn, irnCancelledAt: invoices.irnCancelledAt }).from(invoices).where(eq(invoices.id, id)).limit(1)
      if (e?.irn && !e.irnCancelledAt) throw new AppError('This invoice has an IRN. Cancel it on the e-invoice portal (within 24 hours), mark it cancelled here, then cancel the invoice.', 400)
      const notes = reason ? [current.notes, `Cancelled: ${reason}`].filter(Boolean).join('\n') : current.notes
      const [invoice] = await db.update(invoices).set({ status: 'CANCELLED', notes }).where(eq(invoices.id, id)).returning(invoiceRef)
      const [billed] = await db.select({ soId: invoices.soId }).from(invoices).where(eq(invoices.id, id)).limit(1)
      await syncSalesOrderStatus(db, billed?.soId)
      success(res, invoice, 'Invoice cancelled')
    } catch (err) { next(err) }
  },

  /** Handles both /invoices/:id/record-payment and /invoices/payments (invoiceId in the body). */
  recordPayment: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { invoiceId: bodyInvoiceId, ...data } = req.body as RecordPayment & { invoiceId?: string }
      const invoiceId = req.params.id ?? bodyInvoiceId
      const createdBy = req.user!.userId
      const [invoice] = await db.select({ status: invoices.status, totalAmount: invoices.totalAmount, paidAmount: invoices.paidAmount, creditedAmount: invoices.creditedAmount })
        .from(invoices).where(eq(invoices.id, invoiceId)).limit(1)
      if (!invoice) throw new AppError('Invoice not found', 404)
      if (['CANCELLED', 'PAID'].includes(invoice.status)) throw new AppError(`Cannot record a payment on a ${invoice.status} invoice`, 400)

      const balance = round(num(invoice.totalAmount) - num(invoice.paidAmount) - num(invoice.creditedAmount))
      if (data.amount > balance + 0.005) throw new AppError(`Payment exceeds the balance due (${balance.toFixed(2)})`, 400)

      const [payment] = await db.insert(payments).values({
        ...data,
        amount: money(data.amount),
        invoiceId,
        createdBy,
        paymentDate: data.paymentDate ?? new Date(),
      }).returning({ id: payments.id, amount: payments.amount, paymentDate: payments.paymentDate, paymentMode: payments.paymentMode })

      const newPaid = round(num(invoice.paidAmount) + data.amount)
      const status: InvoiceStatus = newPaid + num(invoice.creditedAmount) >= num(invoice.totalAmount) - 0.005 ? 'PAID' : 'PARTIALLY_PAID'
      await db.update(invoices).set({ paidAmount: money(newPaid), status }).where(eq(invoices.id, invoiceId))

      success(res, { ...payment, invoiceStatus: status, balanceDue: round(num(invoice.totalAmount) - newPaid - num(invoice.creditedAmount)) }, 'Payment recorded', 201)
    } catch (err) { next(err) }
  },
}
