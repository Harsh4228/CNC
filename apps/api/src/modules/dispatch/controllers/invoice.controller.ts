import { gstColumns } from '../gst'
import { getHsnDefaults, hsnFor } from '@/services/hsnDefaults'
import { companyDetails } from '@/modules/sales/controllers/quotation.controller'
import { syncSalesOrderStatus } from '@/modules/sales/salesOrderStatus'
import { tableQueryFor } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, ilike, or, ne, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  dispatchNotes, dispatchItems, invoices, invoiceItems, payments, soItems, salesOrders, vendors, items, creditNotes, scrapSales, scrapTypes,
} from '@/db/schema'
import { auditInTx } from '@/modules/auth/audit'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import type { InvoiceListQuery, CreateInvoice, UpdateInvoice, RecordPayment } from '../dispatch.validation'
import { invoiceRef, type InvoiceStatus } from '../dispatch.types'
import { round, num, money, pageOf, whereOf, nonEmpty } from '../dispatch.helpers'
import { computeInvoiceTotals } from '../invoiceTotals'
import { issuedCreditNotesOn } from './creditNote.controller'
import { invoiceMoney, lockInvoice, recordInvoicePayment } from '../invoiceLedger'
import { activeCreditMovesOn, creditMovesOfInvoice } from '@/modules/finance/controllers/customerCredit.controller'
import { balancePaise, invoiceCancelProblem, isOpenInvoice, toPaise } from '@/modules/finance/billMoney'
import { qrImageOf } from './einvoice.controller'
import { rulesOf } from '@/services/companySettings'
import { cancelScrapSalesOfInvoice } from '../scrapSale'

// Invoice routes are limited to roles with finance.view / finance.edit, so prices and totals
// need no further redaction here.

/** Invoice lines saved before per-line rates existed carry no rate: they were charged 18 % */
const LEGACY_TAX_PCT = 18
const DAY_MS = 24 * 60 * 60 * 1000

/** Balance (below zero = credit the customer has with us on this invoice) and whether it is overdue (drafts never are) */
const invoiceComputed = (inv: { totalAmount: string; paidAmount: string; creditedAmount: string; adjustedAmount: string; dueDate: Date | null; status: InvoiceStatus }) => ({
  balanceDue: balancePaise(invoiceMoney(inv)) / 100,
  isOverdue: !!inv.dueDate && inv.dueDate.getTime() < Date.now() && isOpenInvoice(inv.status),
})
/** SQL: what is still owed on an invoice */
const balanceExpr = sql`(${invoices.totalAmount} - ${invoices.paidAmount} - ${invoices.creditedAmount} - ${invoices.adjustedAmount})`
const openExpr = sql`${invoices.status} in ('SENT', 'PARTIALLY_PAID', 'OVERDUE')`

export { gstColumns }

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
        status: invoices.status, createdAt: invoices.createdAt, 'customer.name': vendors.name, balanceDue: { kind: 'number', expression: balanceExpr },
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
          adjustedAmount: invoices.adjustedAmount,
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
          // drafts are not bills yet: they are neither overdue nor outstanding
          overdue: sql<string>`count(*) filter (where ${invoices.dueDate} < now() and ${openExpr})`,
          outstanding: sql<string>`coalesce(sum(greatest(${balanceExpr}, 0)) filter (where ${openExpr}), 0)`,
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
          adjustedAmount: invoices.adjustedAmount,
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
          scrapTypeId: invoiceItems.scrapTypeId,
          scrapTypeName: scrapTypes.name,
        })
        .from(invoiceItems)
        .leftJoin(items, eq(invoiceItems.itemId, items.id))
        .leftJoin(scrapTypes, eq(invoiceItems.scrapTypeId, scrapTypes.id))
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

      // A scrap sale has no dispatch note: its load (vehicle, transporter, e-way bill) is kept on the sale
      const [scrapLoad] = invoice.dnId ? [] : await db.select({
        vehicleNo: scrapSales.vehicleNo, transporter: scrapSales.transporter, lrNo: scrapSales.lrNo, ewayBillNo: scrapSales.ewayBillNo,
        ewayBillDate: scrapSales.ewayBillDate, ewayBillValidUntil: scrapSales.ewayBillValidUntil,
      }).from(scrapSales).where(eq(scrapSales.invoiceId, id)).limit(1)

      const { customerName, customerGstNumber, dnNo, soNo, signedQrCode, ...rest } = { ...invoice, ...(scrapLoad ?? {}) }
      success(res, {
        ...rest,
        // The signed QR as an image for the print (a live IRN only)
        qrImage: invoice.irnCancelledAt ? null : await qrImageOf(signedQrCode),
        ...invoiceComputed(invoice),
        company: await companyDetails(),
        customer: { id: invoice.customerId, name: customerName, gstNumber: customerGstNumber },
        dispatchNote: dnNo ? { dnNo } : null,
        salesOrder: soNo ? { soNo } : null,
        // A scrap line shows the scrap type as its item and is sold by the kg
        items: lines.map(({ itemCode, itemName, scrapTypeName, scrapTypeId, ...l }) => scrapTypeId
          ? { ...l, unit: 'KG', item: { code: 'SCRAP', name: scrapTypeName ?? 'Scrap' } }
          : { ...l, item: itemName ? { code: itemCode, name: itemName } : null }),
        payments: paymentList,
        // the customer's credit used on this invoice, or taken from it (used elsewhere / refunded)
        creditMoves: await creditMovesOfInvoice(db, id),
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
      const invoice = await db.transaction(async (tx) => {
        // The invoice row lock: no payment, credit note or credit move can land on it while it is being cancelled
        const inv = await lockInvoice(tx, id)
        const [current] = await tx.select({ notes: invoices.notes, irn: invoices.irn, irnCancelledAt: invoices.irnCancelledAt, soId: invoices.soId })
          .from(invoices).where(eq(invoices.id, id)).limit(1)
        // A draft note left on a cancelled invoice could be issued later and reach Tally against a cancelled bill
        const drafts = await tx.select({ noteNo: creditNotes.noteNo }).from(creditNotes)
          .where(and(eq(creditNotes.invoiceId, id), eq(creditNotes.status, 'DRAFT'))).orderBy(creditNotes.noteNo).limit(5)
        const problem = invoiceCancelProblem({
          status: inv.status, paidP: toPaise(inv.paidAmount),
          issuedNotes: await issuedCreditNotesOn(tx, id), draftNoteNos: drafts.map(d => d.noteNo),
          creditMoves: await activeCreditMovesOn(tx, id), irnOpen: !!current?.irn && !current.irnCancelledAt,
        })
        if (problem) throw new AppError(problem, 400)
        const notes = reason ? [current?.notes, `Cancelled: ${reason}`].filter(Boolean).join('\n') : current?.notes ?? null
        const [row] = await tx.update(invoices).set({ status: 'CANCELLED', notes }).where(eq(invoices.id, id)).returning(invoiceRef)
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'INVOICE_CANCELLED', entityType: 'invoice', entityId: id, ipAddress: req.ip ?? null,
          oldValues: { status: inv.status }, newValues: { invNo: inv.invNo, totalAmount: inv.totalAmount, reason: reason ?? null },
        })
        await syncSalesOrderStatus(tx, current?.soId)
        // A scrap invoice: the scrap it sold goes back into stock
        await cancelScrapSalesOfInvoice(tx, { id, invNo: inv.invNo }, { userId: req.user?.userId ?? null }, reason)
        return row
      })
      success(res, invoice, 'Invoice cancelled')
    } catch (err) { next(err) }
  },

  /** Handles both /invoices/:id/record-payment and /invoices/payments (invoiceId in the body). */
  recordPayment: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { invoiceId: bodyInvoiceId, ...data } = req.body as RecordPayment & { invoiceId?: string }
      const invoiceId = req.params.id ?? bodyInvoiceId
      const r = await db.transaction(tx => recordInvoicePayment(tx, invoiceId, data, { userId: req.user?.userId, ip: req.ip ?? null }))
      success(res, { ...r.payment, invoiceStatus: r.invoiceStatus, balanceDue: r.balanceDue }, 'Payment recorded', 201)
    } catch (err) { next(err) }
  },
}
