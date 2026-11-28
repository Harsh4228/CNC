// One invoice with everything a printed copy needs (seller, buyer, lines, payments, e-invoice QR). The invoice
// screen, its print page and the server-made PDF all read it from here, so they can never disagree.
import { eq, desc } from 'drizzle-orm'
import { db } from '@/config/database'
import { dispatchNotes, invoices, invoiceItems, payments, salesOrders, vendors, items } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { companyDetails } from '@/modules/sales/controllers/quotation.controller'
import { qrImageOf } from './controllers/einvoice.controller'
import { round, num } from './dispatch.helpers'
import type { InvoiceStatus } from './dispatch.types'

export const invoiceComputed = (inv: { totalAmount: string; paidAmount: string; creditedAmount: string; dueDate: Date | null; status: InvoiceStatus }) => ({
  balanceDue: round(num(inv.totalAmount) - num(inv.paidAmount) - num(inv.creditedAmount)),
  isOverdue: !!inv.dueDate && inv.dueDate.getTime() < Date.now() && !['PAID', 'CANCELLED'].includes(inv.status),
})

export const loadInvoiceDetail = async (id: string) => {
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
      customerEmail: vendors.email,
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

  const { customerName, customerGstNumber, customerEmail, dnNo, soNo, signedQrCode, ...rest } = invoice
  return {
    ...rest,
    // The signed QR as an image for the print (a live IRN only)
    qrImage: invoice.irnCancelledAt ? null : await qrImageOf(signedQrCode),
    ...invoiceComputed(invoice),
    company: await companyDetails(),
    customer: { id: invoice.customerId, name: customerName, gstNumber: customerGstNumber, email: customerEmail },
    dispatchNote: dnNo ? { dnNo } : null,
    salesOrder: soNo ? { soNo } : null,
    items: lines.map(({ itemCode, itemName, ...l }) => ({ ...l, item: itemName ? { code: itemCode, name: itemName } : null })),
    payments: paymentList,
  }
}

export type InvoiceDetail = Awaited<ReturnType<typeof loadInvoiceDetail>>
