import { Request, Response, NextFunction } from 'express'
import { eq, and, desc, notInArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { salesOrders, invoices } from '@/db/schema'
import { success } from '@/utils/response'
import { num, round, customerOf } from '../portal.helpers'

export const invoiceController = {
  /** Issued invoices only (no drafts / cancelled), with the customer-facing amounts. */
  getInvoices: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const customerId = await customerOf(req)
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
          creditedAmount: invoices.creditedAmount,
          adjustedAmount: invoices.adjustedAmount,
          status: invoices.status,
        })
        .from(invoices)
        .leftJoin(salesOrders, eq(invoices.soId, salesOrders.id))
        .where(and(eq(invoices.customerId, customerId), notInArray(invoices.status, ['DRAFT', 'CANCELLED'])))
        .orderBy(desc(invoices.invoiceDate))
      success(res, rows.map(r => ({ ...r, balanceDue: round(num(r.totalAmount) - num(r.paidAmount) - num(r.creditedAmount) - num(r.adjustedAmount)) })))
    } catch (err) { next(err) }
  },
}
