import { eq, and, count, desc } from 'drizzle-orm'
import { db } from '../config/database'
import {
  finishedGoods, dispatchNotes, dispatchItems, invoices, invoiceItems, payments, soItems
} from '../db/schema'
import { generateNumber } from '../utils/numberSequence'
import { AppError } from '../middleware/errorHandler'
import { toDate } from '../utils/dateUtils'

export const dispatchService = {
  async listFinishedGoods(status?: string) {
    const conditions = status
      ? [eq(finishedGoods.status, status as typeof finishedGoods.$inferSelect['status'])]
      : [eq(finishedGoods.status, 'AVAILABLE')]
    return db.select().from(finishedGoods).where(and(...conditions)).orderBy(desc(finishedGoods.receivedAt))
  },

  async getFinishedGood(id: string) {
    const [fg] = await db.select().from(finishedGoods).where(eq(finishedGoods.id, id)).limit(1)
    if (!fg) throw new AppError('Finished goods record not found', 404)
    return fg
  },

  async holdFinishedGood(id: string, reason?: string) {
    const [fg] = await db
      .update(finishedGoods)
      .set({ status: 'ON_HOLD' })
      .where(eq(finishedGoods.id, id))
      .returning()
    if (!fg) throw new AppError('Finished goods record not found', 404)
    return fg
  },

  async releaseFinishedGood(id: string) {
    const [fg] = await db
      .update(finishedGoods)
      .set({ status: 'AVAILABLE' })
      .where(eq(finishedGoods.id, id))
      .returning()
    if (!fg) throw new AppError('Finished goods record not found', 404)
    return fg
  },

  async createFinishedGoods(data: typeof finishedGoods.$inferInsert) {
    const [fg] = await db.insert(finishedGoods).values(data).returning()
    return fg
  },

  async listDispatchNotes(params: { page?: number; pageSize?: number }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize
    const dns = await db.select().from(dispatchNotes).limit(pageSize).offset(offset).orderBy(desc(dispatchNotes.createdAt))
    const [{ total }] = await db.select({ total: count() }).from(dispatchNotes)
    return { items: dns, total: Number(total), page, pageSize }
  },

  async createDispatchNote(data: typeof dispatchNotes.$inferInsert & { items?: typeof dispatchItems.$inferInsert[] }, createdBy: string) {
    const dnNo = await generateNumber('DISPATCH_NOTE')
    const [dn] = await db.insert(dispatchNotes).values({
      ...data,
      dnNo,
      createdBy,
      dispatchDate: toDate(data.dispatchDate) ?? new Date(),
    }).returning()

    if (data.items?.length) {
      await db.insert(dispatchItems).values(data.items.map(i => ({ ...i, dnId: dn.id })))
    }
    return dn
  },

  async getDispatchNote(id: string) {
    const [dn] = await db.select().from(dispatchNotes).where(eq(dispatchNotes.id, id)).limit(1)
    if (!dn) throw new AppError('Dispatch note not found', 404)
    const items = await db.select().from(dispatchItems).where(eq(dispatchItems.dnId, id))
    return { ...dn, items }
  },

  async updateDispatchNote(id: string, data: Partial<typeof dispatchNotes.$inferInsert>) {
    const [dn] = await db.update(dispatchNotes).set(data).where(eq(dispatchNotes.id, id)).returning()
    if (!dn) throw new AppError('Dispatch note not found', 404)
    return dn
  },

  async dispatch(id: string) {
    const [dn] = await db.select().from(dispatchNotes).where(eq(dispatchNotes.id, id)).limit(1)
    if (!dn) throw new AppError('Dispatch note not found', 404)

    const dnItems = await db.select().from(dispatchItems).where(eq(dispatchItems.dnId, id))

    // Update FG status to DISPATCHED
    for (const item of dnItems) {
      await db.update(finishedGoods).set({ status: 'DISPATCHED' }).where(eq(finishedGoods.id, item.finishedGoodsId))

      // Update SO item qty_dispatched
      const soItem = await db.select().from(soItems).where(eq(soItems.id, item.soItemId)).limit(1)
      if (soItem.length) {
        const newQty = Number(soItem[0].qtyDispatched) + Number(item.qty)
        await db.update(soItems).set({ qtyDispatched: String(newQty) }).where(eq(soItems.id, item.soItemId))
      }
    }

    const [updated] = await db
      .update(dispatchNotes)
      .set({ status: 'DISPATCHED', dispatchDate: new Date() })
      .where(eq(dispatchNotes.id, id))
      .returning()

    return updated
  },

  async createInvoiceFromDispatchNote(dnId: string, createdBy: string) {
    const [dn] = await db.select().from(dispatchNotes).where(eq(dispatchNotes.id, dnId)).limit(1)
    if (!dn) throw new AppError('Dispatch note not found', 404)

    const dnItemList = await db.select().from(dispatchItems).where(eq(dispatchItems.dnId, dnId))

    let subtotal = 0
    const invItems = []
    for (const dnItem of dnItemList) {
      const [soItem] = await db.select().from(soItems).where(eq(soItems.id, dnItem.soItemId)).limit(1)
      if (soItem) {
        const amount = Number(dnItem.qty) * Number(soItem.unitPrice)
        subtotal += amount
        invItems.push({
          soItemId: dnItem.soItemId,
          itemId: dnItem.itemId,
          qty: dnItem.qty,
          unitPrice: soItem.unitPrice,
          taxPct: '18',
          amount: String(amount.toFixed(2)),
        })
      }
    }

    const taxAmount = subtotal * 0.18
    const totalAmount = subtotal + taxAmount
    const invNo = await generateNumber('INVOICE')

    const [invoice] = await db
      .insert(invoices)
      .values({
        invNo,
        soId: dn.soId,
        dnId,
        customerId: dn.customerId,
        invoiceDate: new Date(),
        dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        subtotal: String(subtotal.toFixed(2)),
        taxAmount: String(taxAmount.toFixed(2)),
        discountAmount: '0',
        totalAmount: String(totalAmount.toFixed(2)),
        status: 'DRAFT',
        createdBy,
      })
      .returning()

    await db.insert(invoiceItems).values(invItems.map(i => ({ ...i, invoiceId: invoice.id })))

    return invoice
  },

  async listInvoices(params: { page?: number; pageSize?: number; status?: string }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const conditions = params.status ? [eq(invoices.status, params.status as typeof invoices.$inferSelect['status'])] : []

    const invList = await db
      .select()
      .from(invoices)
      .where(conditions.length ? and(...conditions) : undefined)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(invoices.createdAt))

    const [{ total }] = await db
      .select({ total: count() })
      .from(invoices)
      .where(conditions.length ? and(...conditions) : undefined)

    return { items: invList, total: Number(total), page, pageSize }
  },

  async getInvoice(id: string) {
    const [invoice] = await db.select().from(invoices).where(eq(invoices.id, id)).limit(1)
    if (!invoice) throw new AppError('Invoice not found', 404)
    const items = await db.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, id))
    const paymentList = await db.select().from(payments).where(eq(payments.invoiceId, id))
    return { ...invoice, items, payments: paymentList }
  },

  async updateInvoice(id: string, data: Partial<typeof invoices.$inferInsert>) {
    const [invoice] = await db.update(invoices).set(data).where(eq(invoices.id, id)).returning()
    if (!invoice) throw new AppError('Invoice not found', 404)
    return invoice
  },

  async sendInvoice(id: string) {
    const [invoice] = await db.update(invoices).set({ status: 'SENT' }).where(eq(invoices.id, id)).returning()
    if (!invoice) throw new AppError('Invoice not found', 404)
    return invoice
  },

  async cancelInvoice(id: string, reason?: string) {
    const [invoice] = await db.update(invoices).set({ status: 'CANCELLED' }).where(eq(invoices.id, id)).returning()
    if (!invoice) throw new AppError('Invoice not found', 404)
    return invoice
  },

  async recordPayment(invoiceId: string, data: typeof payments.$inferInsert, createdBy: string) {
    const [invoice] = await db.select().from(invoices).where(eq(invoices.id, invoiceId)).limit(1)
    if (!invoice) throw new AppError('Invoice not found', 404)

    const [payment] = await db.insert(payments).values({
      ...data,
      invoiceId,
      createdBy,
      paymentDate: toDate(data.paymentDate) ?? new Date(),
    }).returning()

    const newPaidAmount = Number(invoice.paidAmount) + Number(data.amount)
    const newStatus: typeof invoices.$inferSelect['status'] =
      newPaidAmount >= Number(invoice.totalAmount) ? 'PAID' : 'PARTIALLY_PAID'

    await db
      .update(invoices)
      .set({ paidAmount: String(newPaidAmount.toFixed(2)), status: newStatus })
      .where(eq(invoices.id, invoiceId))

    return payment
  },
}
