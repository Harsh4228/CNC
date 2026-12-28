// Credit notes to customers (Dispatch → Credit notes). A note is made against one invoice, from its lines, as a
// DRAFT; issuing it lowers what the customer owes on that invoice (invoices.credited_amount) and can turn the
// invoice PAID. Cancelling an issued note puts the amount back. Maths and limits: ../gstNoteMaths.ts; the invoice's
// money: ../invoiceLedger.ts. A note issued after the customer paid leaves credit with us (Finance → Receivables).
import { Request, Response, NextFunction } from 'express'
import { and, count, desc, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  creditNotes, creditNoteItems, invoices, invoiceItems, vendors, items, customerReturns,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { generateNumber } from '@/utils/numberSequence'
import { tableQueryFor } from '@/utils/tableQuery'
import { auditInTx } from '@/modules/auth/audit'
import { companyDetails } from '@/modules/sales/controllers/quotation.controller'
import type { Db } from '@/modules/engineering/drawingLinks'
import { creditLineProblem, isGoodsReason, lineAmount, noteTotals } from '../gstNoteMaths'
import { shiftInvoiceCredit } from '../invoiceLedger'
import { toPaise } from '@/modules/finance/billMoney'
import { money, num, pageOf, round, whereOf } from '../dispatch.helpers'
import type { CreateCreditNote, CreditNoteListQuery } from '../dispatch.validation'
import { creditRoomOfReturn } from './customerReturn.controller'
import { assertReturnCredit, assertLossCredit, lossDraftForBatch, lossBatches, creditDraftForReturn } from '@/modules/finance/returnNotes'
import { qrImageOf } from './einvoice.controller'
import { rulesOf } from '@/services/companySettings'

/** Per invoice line: what was invoiced and what notes that are not cancelled already credit */
const invoiceLinesWithRoom = async (tx: Db, invoiceId: string, exceptNoteId?: string) => {
  const lines = await tx
    .select({
      id: invoiceItems.id, itemId: invoiceItems.itemId, hsnCode: invoiceItems.hsnCode, description: invoiceItems.description,
      qty: invoiceItems.qty, unitPrice: invoiceItems.unitPrice, taxPct: invoiceItems.taxPct, amount: invoiceItems.amount,
      itemCode: items.code, itemName: items.name, unit: items.unit,
    })
    .from(invoiceItems)
    .leftJoin(items, eq(invoiceItems.itemId, items.id))
    .where(eq(invoiceItems.invoiceId, invoiceId))
  const ids = lines.map(l => l.id)
  const used = ids.length
    ? await tx
      .select({
        invoiceItemId: creditNoteItems.invoiceItemId,
        goodsQty: sql<string>`coalesce(sum(${creditNoteItems.qty}) filter (where ${creditNotes.reason} in ('GOODS_RETURNED', 'QUALITY_REJECTION', 'SHORT_SUPPLY')), 0)`,
        amount: sql<string>`coalesce(sum(${creditNoteItems.amount}), 0)`,
      })
      .from(creditNoteItems)
      .innerJoin(creditNotes, eq(creditNoteItems.creditNoteId, creditNotes.id))
      .where(and(
        inArray(creditNoteItems.invoiceItemId, ids),
        ne(creditNotes.status, 'CANCELLED'),
        exceptNoteId ? ne(creditNotes.id, exceptNoteId) : undefined,
      ))
      .groupBy(creditNoteItems.invoiceItemId)
    : []
  const usedOf = new Map(used.map(u => [u.invoiceItemId, u]))
  return lines.map(l => {
    const u = usedOf.get(l.id)
    // A scrap sale is weighed and billed once; a wrong weight is put right by cancelling it (the scrap goes back to stock)
    if (!l.itemId) throw new AppError('A scrap invoice cannot take a credit note. Cancel it (the scrap goes back to stock) and make the sale again with the right weight.', 400)
    return {
      ...l,
      itemId: l.itemId,
      // Invoices made before per-line tax existed carry null: they were charged the 18 % default
      taxPct: l.taxPct == null ? 18 : num(l.taxPct),
      creditedQty: num(u?.goodsQty),
      creditedAmount: round(num(u?.amount)),
    }
  })
}

const noteHeader = {
  id: creditNotes.id, noteNo: creditNotes.noteNo, invoiceId: creditNotes.invoiceId, customerId: creditNotes.customerId,
  customerReturnId: creditNotes.customerReturnId, noteDate: creditNotes.noteDate, reason: creditNotes.reason,
  subtotal: creditNotes.subtotal, taxAmount: creditNotes.taxAmount, cgstAmount: creditNotes.cgstAmount,
  sgstAmount: creditNotes.sgstAmount, igstAmount: creditNotes.igstAmount, totalAmount: creditNotes.totalAmount,
  placeOfSupply: creditNotes.placeOfSupply, status: creditNotes.status, notes: creditNotes.notes,
  issuedAt: creditNotes.issuedAt, cancelledAt: creditNotes.cancelledAt, createdAt: creditNotes.createdAt,
  irn: creditNotes.irn, ackNo: creditNotes.ackNo, ackDate: creditNotes.ackDate,
  invNo: invoices.invNo, invoiceDate: invoices.invoiceDate, invoiceStatus: invoices.status, customerName: vendors.name,
}

export const creditNoteController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, {
        id: creditNotes.id, noteNo: creditNotes.noteNo, noteDate: creditNotes.noteDate, reason: creditNotes.reason,
        totalAmount: creditNotes.totalAmount, status: creditNotes.status, invNo: invoices.invNo, customerName: vendors.name,
      }, creditNotes.id)
      const q = req.query as unknown as CreditNoteListQuery
      const { page, pageSize, offset } = pageOf(q)
      const where = tq.whereWith(whereOf([
        q.status ? eq(creditNotes.status, q.status) : undefined,
        q.invoiceId ? eq(creditNotes.invoiceId, q.invoiceId) : undefined,
        q.customerId ? eq(creditNotes.customerId, q.customerId) : undefined,
        q.search ? or(ilike(creditNotes.noteNo, `%${q.search}%`), ilike(invoices.invNo, `%${q.search}%`), ilike(vendors.name, `%${q.search}%`)) : undefined,
      ]))
      const base = () => db.select(noteHeader).from(creditNotes)
        .innerJoin(invoices, eq(creditNotes.invoiceId, invoices.id))
        .innerJoin(vendors, eq(creditNotes.customerId, vendors.id))
      const rows = await base().where(where).orderBy(...tq.orderBy(desc(creditNotes.createdAt))).limit(pageSize).offset(offset)
      const [{ total }] = await db.select({ total: count() }).from(creditNotes)
        .innerJoin(invoices, eq(creditNotes.invoiceId, invoices.id))
        .innerJoin(vendors, eq(creditNotes.customerId, vendors.id))
        .where(where)
      const t = Number(total)
      const { einvoiceMode } = await rulesOf('invoicing')
      success(res, { items: rows, total: t, page, pageSize, limit: pageSize, totalPages: Math.ceil(t / pageSize), einvoiceMode })
    } catch (err) { next(err) }
  },

  /** GET /credit-notes/invoice-lines?invoiceId= — the invoice's lines and how much of each can still be credited */
  invoiceLines: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const invoiceId = String(req.query.invoiceId)
      const [inv] = await db.select({
        id: invoices.id, invNo: invoices.invNo, status: invoices.status, totalAmount: invoices.totalAmount,
        creditedAmount: invoices.creditedAmount, customerName: vendors.name, igstAmount: invoices.igstAmount,
      }).from(invoices).innerJoin(vendors, eq(invoices.customerId, vendors.id)).where(eq(invoices.id, invoiceId)).limit(1)
      if (!inv) throw new AppError('Invoice not found', 404)
      const lines = await invoiceLinesWithRoom(db, invoiceId)
      success(res, { invoice: { ...inv, interState: num(inv.igstAmount) > 0 }, lines })
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [note] = await db.select({
        ...noteHeader,
        customerGstNumber: vendors.gstNumber, customerAddress: vendors.address, customerCity: vendors.city, customerState: vendors.state,
      }).from(creditNotes)
        .innerJoin(invoices, eq(creditNotes.invoiceId, invoices.id))
        .innerJoin(vendors, eq(creditNotes.customerId, vendors.id))
        .where(eq(creditNotes.id, req.params.id)).limit(1)
      if (!note) throw new AppError('Credit note not found', 404)
      const lines = await db.select({
        id: creditNoteItems.id, invoiceItemId: creditNoteItems.invoiceItemId, itemId: creditNoteItems.itemId,
        hsnCode: creditNoteItems.hsnCode, description: creditNoteItems.description, qty: creditNoteItems.qty,
        unitPrice: creditNoteItems.unitPrice, taxPct: creditNoteItems.taxPct, amount: creditNoteItems.amount,
        itemCode: items.code, itemName: items.name, unit: items.unit,
      }).from(creditNoteItems).leftJoin(items, eq(creditNoteItems.itemId, items.id))
        .where(eq(creditNoteItems.creditNoteId, note.id)).orderBy(creditNoteItems.lineNo)
      const [qr] = await db.select({ signedQrCode: creditNotes.signedQrCode }).from(creditNotes).where(eq(creditNotes.id, note.id)).limit(1)
      success(res, { ...note, company: await companyDetails(), items: lines, qrImage: await qrImageOf(qr?.signedQrCode ?? null) })
    } catch (err) { next(err) }
  },

  /** POST /credit-notes — a DRAFT against one invoice */
  /** GET /credit-notes/from-return?returnId= — invoices and pieces left, for a note made from a batch return */
  /** GET /credit-notes/from-loss?woId= — case 3: the customer's material we spoilt in a batch, to pay back */
  fromLoss: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await lossDraftForBatch(String(req.query.woId))) } catch (err) { next(err) }
  },
  /** GET /credit-notes/loss-batches?customerId= — batches with spoilt customer material not fully paid back */
  lossBatches: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await lossBatches(req.query.customerId ? String(req.query.customerId) : undefined)) } catch (err) { next(err) }
  },

  fromReturn: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await creditDraftForReturn(String(req.query.returnId))) } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CreateCreditNote
      const created = await db.transaction(async (tx) => {
        // The invoice row lock serialises two people crediting the same invoice
        const [inv] = await tx.select({
          id: invoices.id, status: invoices.status, customerId: invoices.customerId, igstAmount: invoices.igstAmount,
          placeOfSupply: invoices.placeOfSupply, dnId: invoices.dnId,
        }).from(invoices).where(eq(invoices.id, data.invoiceId)).for('update').limit(1)
        if (!inv) throw new AppError('Invoice not found', 404)
        if (inv.status === 'DRAFT') throw new AppError('This invoice is still a draft: change or cancel it instead of crediting it', 400)
        if (inv.status === 'CANCELLED') throw new AppError('A cancelled invoice cannot be credited', 400)

        const room = new Map((await invoiceLinesWithRoom(tx, inv.id)).map(l => [l.id, l]))
        const goods = isGoodsReason(data.reason)
        const lines = data.lines.map((l, i) => {
          const r = room.get(l.invoiceItemId)
          if (!r) throw new AppError(`Line ${i + 1} is not on this invoice`, 400)
          const line = { qty: l.qty, unitPrice: l.unitPrice, taxPct: r.taxPct }
          const problem = creditLineProblem(line, { qty: num(r.qty), amount: num(r.amount), creditedQty: r.creditedQty, creditedAmount: r.creditedAmount },
            goods, `${r.itemCode ?? 'Line'} ${r.itemName ?? i + 1}`)
          if (problem) throw new AppError(problem, 400)
          return { ...line, src: r }
        })
        // Credit for returned goods: only pieces of that return that are not being replaced or credited already
        if (data.customerReturnId) {
          const [ret] = await tx.select({ id: customerReturns.id, dnId: customerReturns.dnId }).from(customerReturns)
            .where(eq(customerReturns.id, data.customerReturnId)).for('update').limit(1)
          if (!ret) throw new AppError('Customer return not found', 404)
          if (ret.dnId !== inv.dnId) throw new AppError('That return is for another dispatch note than this invoice', 400)
          const room = await creditRoomOfReturn(tx, ret.id)
          const asked = new Map<string, number>()
          for (const l of lines) asked.set(l.src.itemId, (asked.get(l.src.itemId) ?? 0) + l.qty)
          for (const [itemId, qty] of asked) {
            const left = room.get(itemId) ?? 0
            const code = lines.find(l => l.src.itemId === itemId)?.src.itemCode ?? 'An item'
            if (qty > left + 1e-9) throw new AppError(`${code}: only ${left} returned pieces are left to credit (the rest are replaced or credited already)`, 400)
          }
        }
        // Made from our return challan of a batch: same customer, that item only, never more than went back
        // Case 3: paying the customer back for their material we spoilt in a batch
        if (data.lossForWoId) {
          await assertLossCredit(tx, { woId: data.lossForWoId, customerId: inv.customerId, lines: lines.map(l => ({ itemId: l.src.itemId, qty: l.qty })) })
        }
        if (data.materialReturnId) {
          await assertReturnCredit(tx, { returnId: data.materialReturnId, customerId: inv.customerId, lines: lines.map(l => ({ itemId: l.src.itemId, qty: l.qty })) })
        }
        const totals = noteTotals(lines, num(inv.igstAmount) > 0)
        const noteNo = await generateNumber('CREDIT_NOTE', tx)
        const [note] = await tx.insert(creditNotes).values({
          noteNo, invoiceId: inv.id, customerId: inv.customerId, customerReturnId: data.customerReturnId ?? null,
          materialReturnId: data.materialReturnId ?? null, lossForWoId: data.lossForWoId ?? null,
          noteDate: data.noteDate ?? new Date(), reason: data.reason, placeOfSupply: inv.placeOfSupply,
          subtotal: money(totals.subtotal), taxAmount: money(totals.taxAmount), cgstAmount: money(totals.cgst),
          sgstAmount: money(totals.sgst), igstAmount: money(totals.igst), totalAmount: money(totals.totalAmount),
          notes: data.notes ?? null, createdBy: req.user?.userId ?? null,
        }).returning({ id: creditNotes.id, noteNo: creditNotes.noteNo, totalAmount: creditNotes.totalAmount })
        await tx.insert(creditNoteItems).values(lines.map((l, i) => ({
          creditNoteId: note.id, lineNo: i + 1, invoiceItemId: l.src.id, itemId: l.src.itemId, hsnCode: l.src.hsnCode,
          description: l.src.description, qty: String(l.qty), unitPrice: String(l.unitPrice), taxPct: String(l.taxPct),
          amount: money(lineAmount(l)),
        })))
        return note
      })
      success(res, created, `Credit note ${created.noteNo} saved as a draft`, 201)
    } catch (err) { next(err) }
  },

  /** POST /credit-notes/:id/issue — the customer now owes less on the invoice */
  issue: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await db.transaction(async (tx) => {
        const [note] = await tx.select({ id: creditNotes.id, noteNo: creditNotes.noteNo, status: creditNotes.status, invoiceId: creditNotes.invoiceId, totalAmount: creditNotes.totalAmount })
          .from(creditNotes).where(eq(creditNotes.id, req.params.id)).for('update').limit(1)
        if (!note) throw new AppError('Credit note not found', 404)
        if (note.status !== 'DRAFT') throw new AppError(`This credit note is already ${note.status.toLowerCase()}`, 409)
        const inv = await shiftInvoiceCredit(tx, note.invoiceId, toPaise(note.totalAmount))
        await tx.update(creditNotes).set({ status: 'ISSUED', issuedAt: new Date() }).where(eq(creditNotes.id, note.id))
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'CREDIT_NOTE_ISSUED', entityType: 'credit_note', entityId: note.id,
          newValues: { noteNo: note.noteNo, invoiceId: note.invoiceId, amount: note.totalAmount }, ipAddress: req.ip ?? null,
        })
        return { noteNo: note.noteNo, invoiceStatus: inv.status, balanceDue: inv.balanceDue }
      })
      success(res, result, `Credit note ${result.noteNo} issued`)
    } catch (err) { next(err) }
  },

  /** POST /credit-notes/:id/cancel — a draft is dropped; an issued note gives the amount back to the invoice */
  cancel: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const reason = (req.body as { reason?: string | null }).reason ?? null
      const result = await db.transaction(async (tx) => {
        const [note] = await tx.select({ id: creditNotes.id, noteNo: creditNotes.noteNo, status: creditNotes.status, invoiceId: creditNotes.invoiceId, totalAmount: creditNotes.totalAmount, notes: creditNotes.notes })
          .from(creditNotes).where(eq(creditNotes.id, req.params.id)).for('update').limit(1)
        if (!note) throw new AppError('Credit note not found', 404)
        if (note.status === 'CANCELLED') throw new AppError('This credit note is already cancelled', 409)
        if (note.status === 'ISSUED') await shiftInvoiceCredit(tx, note.invoiceId, -toPaise(note.totalAmount))
        await tx.update(creditNotes).set({
          status: 'CANCELLED', cancelledAt: new Date(),
          notes: reason ? [note.notes, `Cancelled: ${reason}`].filter(Boolean).join('\n') : note.notes,
        }).where(eq(creditNotes.id, note.id))
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'CREDIT_NOTE_CANCELLED', entityType: 'credit_note', entityId: note.id,
          oldValues: { status: note.status }, newValues: { noteNo: note.noteNo, reason }, ipAddress: req.ip ?? null,
        })
        return note.noteNo
      })
      success(res, { noteNo: result }, `Credit note ${result} cancelled`)
    } catch (err) { next(err) }
  },
}

/** Issued credit notes on an invoice (the invoice cannot be cancelled while it has any) */
export const issuedCreditNotesOn = async (tx: Db, invoiceId: string) => {
  const [row] = await tx.select({ n: count() }).from(creditNotes)
    .where(and(eq(creditNotes.invoiceId, invoiceId), eq(creditNotes.status, 'ISSUED')))
  return Number(row?.n ?? 0)
}
