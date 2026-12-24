// Credit customers have with us (Finance → Receivables). A credit note issued on an invoice the customer had already
// paid leaves that invoice's balance below zero: the customer has that much credit. It is used on another of the
// customer's invoices (APPLIED) or paid back (REFUNDED); either can be undone. Credit is taken from the oldest
// invoices first. Money rules: ../billMoney.ts; the invoice side: dispatch/invoiceLedger.ts.
import { randomUUID } from 'node:crypto'
import { Request, Response, NextFunction } from 'express'
import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { customerCreditMoves, invoices, vendors } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { auditInTx } from '@/modules/auth/audit'
import type { Db } from '@/modules/engineering/drawingLinks'
import { invoiceMoney, lockInvoice, saveInvoiceMoney, type LockedInvoice } from '@/modules/dispatch/invoiceLedger'
import { BILLED_INVOICE_STATUSES, creditPaise, duePaise, isOpenInvoice, paiseText, rupees, takeCredit, toPaise } from '../billMoney'
import type { ApplyCreditInput, RefundCreditInput } from '../finance.validation'

const balanceExpr = sql`(${invoices.totalAmount} - ${invoices.paidAmount} - ${invoices.creditedAmount} - ${invoices.adjustedAmount})`
const billed = inArray(invoices.status, [...BILLED_INVOICE_STATUSES])

/** Credit moves on an invoice that are not undone (the invoice cannot be cancelled while it has any) */
export const activeCreditMovesOn = async (tx: Db, invoiceId: string) => {
  const [r] = await tx.select({ n: sql<number>`count(*)::int` }).from(customerCreditMoves)
    .where(and(isNull(customerCreditMoves.cancelledAt), or(eq(customerCreditMoves.fromInvoiceId, invoiceId), eq(customerCreditMoves.toInvoiceId, invoiceId))))
  return Number(r?.n ?? 0)
}

/** The moves that touch one invoice (shown on the invoice), newest first */
export const creditMovesOfInvoice = async (tx: Db, invoiceId: string) => {
  const rows = await tx.select({
    id: customerCreditMoves.id, batchId: customerCreditMoves.batchId, kind: customerCreditMoves.kind, amount: customerCreditMoves.amount,
    moveDate: customerCreditMoves.moveDate, fromInvoiceId: customerCreditMoves.fromInvoiceId, toInvoiceId: customerCreditMoves.toInvoiceId,
    paymentMode: customerCreditMoves.paymentMode, referenceNo: customerCreditMoves.referenceNo,
  }).from(customerCreditMoves)
    .where(and(isNull(customerCreditMoves.cancelledAt), or(eq(customerCreditMoves.fromInvoiceId, invoiceId), eq(customerCreditMoves.toInvoiceId, invoiceId))))
    .orderBy(desc(customerCreditMoves.createdAt)).limit(50)
  const ids = [...new Set(rows.flatMap(r => [r.fromInvoiceId, r.toInvoiceId]).filter((x): x is string => !!x))]
  const nos = ids.length ? new Map((await tx.select({ id: invoices.id, invNo: invoices.invNo }).from(invoices).where(inArray(invoices.id, ids))).map(i => [i.id, i.invNo])) : new Map<string, string>()
  return rows.map(r => ({
    ...r,
    // seen from this invoice: credit that came in (used here) or went out (used elsewhere / refunded)
    direction: r.toInvoiceId === invoiceId ? 'IN' as const : 'OUT' as const,
    fromInvNo: nos.get(r.fromInvoiceId) ?? null, toInvNo: r.toInvoiceId ? nos.get(r.toInvoiceId) ?? null : null,
  }))
}

/** The customer's invoices holding credit (balance below zero), oldest first, locked for this transaction */
const lockCreditSources = async (tx: Db, customerId: string) => {
  const rows = await tx.select({ id: invoices.id }).from(invoices)
    .where(and(eq(invoices.customerId, customerId), billed, lt(balanceExpr, sql`0`)))
    .orderBy(asc(invoices.invoiceDate), asc(invoices.id))
  const locked: LockedInvoice[] = []
  for (const r of rows) locked.push(await lockInvoice(tx, r.id))
  return locked.filter(i => creditPaise(invoiceMoney(i)) > 0)
}

const takeFrom = (sources: LockedInvoice[], amountP: number) => {
  const total = sources.reduce((s, i) => s + creditPaise(invoiceMoney(i)), 0)
  const parts = takeCredit(sources.map(i => ({ id: i.id, creditP: creditPaise(invoiceMoney(i)) })), amountP)
  if (!parts) throw new AppError(total > 0 ? `The customer has only ${rupees(total)} credit` : 'The customer has no credit with us', 400)
  return parts
}

const customerName = async (customerId: string) => {
  const [c] = await db.select({ name: vendors.name }).from(vendors).where(eq(vendors.id, customerId)).limit(1)
  if (!c) throw new AppError('Customer not found', 404)
  return c.name
}

export const customerCreditController = {
  /** GET /finance/ar/credits — every customer that has credit with us */
  list: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db.select({
        customerId: invoices.customerId, customerName: vendors.name,
        credit: sql<string>`sum(-${balanceExpr})`, invoiceCount: sql<number>`count(*)::int`,
      }).from(invoices).innerJoin(vendors, eq(invoices.customerId, vendors.id))
        .where(and(billed, lt(balanceExpr, sql`0`)))
        .groupBy(invoices.customerId, vendors.name)
        .orderBy(desc(sql`sum(-${balanceExpr})`))
        .limit(500)
      const items = rows.map(r => ({ ...r, credit: toPaise(r.credit) / 100 }))
      success(res, { items, total: items.reduce((s, r) => s + toPaise(r.credit), 0) / 100 })
    } catch (err) { next(err) }
  },

  /** GET /finance/ar/credits/:customerId — the credit, where it sits, the invoices it can go on, recent moves */
  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { customerId } = req.params
      const name = await customerName(customerId)
      const mine = await db.select({
        id: invoices.id, invNo: invoices.invNo, invoiceDate: invoices.invoiceDate, dueDate: invoices.dueDate, status: invoices.status,
        totalAmount: invoices.totalAmount, paidAmount: invoices.paidAmount, creditedAmount: invoices.creditedAmount, adjustedAmount: invoices.adjustedAmount,
      }).from(invoices)
        .where(and(eq(invoices.customerId, customerId), billed, sql`${balanceExpr} <> 0`))
        .orderBy(asc(invoices.invoiceDate)).limit(500)
      const sources = mine.filter(i => creditPaise(invoiceMoney(i)) > 0)
        .map(i => ({ invoiceId: i.id, invNo: i.invNo, invoiceDate: i.invoiceDate, credit: creditPaise(invoiceMoney(i)) / 100 }))
      const openInvoices = mine.filter(i => isOpenInvoice(i.status) && duePaise(invoiceMoney(i)) > 0)
        .map(i => ({ id: i.id, invNo: i.invNo, invoiceDate: i.invoiceDate, dueDate: i.dueDate, balanceDue: duePaise(invoiceMoney(i)) / 100 }))
      const moves = await db.select({
        id: customerCreditMoves.id, batchId: customerCreditMoves.batchId, kind: customerCreditMoves.kind, amount: customerCreditMoves.amount,
        moveDate: customerCreditMoves.moveDate, paymentMode: customerCreditMoves.paymentMode, referenceNo: customerCreditMoves.referenceNo,
        notes: customerCreditMoves.notes, cancelledAt: customerCreditMoves.cancelledAt,
        fromInvNo: sql<string>`(select inv_no from invoices where id = ${customerCreditMoves.fromInvoiceId})`,
        toInvNo: sql<string | null>`(select inv_no from invoices where id = ${customerCreditMoves.toInvoiceId})`,
      }).from(customerCreditMoves).where(eq(customerCreditMoves.customerId, customerId))
        .orderBy(desc(customerCreditMoves.createdAt)).limit(50)
      success(res, {
        customerId, customerName: name,
        credit: sources.reduce((s, i) => s + toPaise(i.credit), 0) / 100,
        sources, openInvoices, moves,
      })
    } catch (err) { next(err) }
  },

  /** POST /finance/ar/credits/apply — use the customer's credit on one of their open invoices */
  apply: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const d = req.body as ApplyCreditInput
      const amountP = toPaise(d.amount)
      const result = await db.transaction(async (tx) => {
        // the invoice the credit goes on is locked first, then the invoices it comes from
        const to = await lockInvoice(tx, d.toInvoiceId)
        if (to.customerId !== d.customerId) throw new AppError('That invoice belongs to another customer', 400)
        if (to.status === 'DRAFT') throw new AppError('This invoice is still a draft: send it first, then use the credit on it', 400)
        if (!isOpenInvoice(to.status)) throw new AppError(`Credit cannot be used on a ${to.status.toLowerCase().replace('_', ' ')} invoice`, 400)
        const due = duePaise(invoiceMoney(to))
        if (amountP > due) throw new AppError(`${rupees(amountP)} is more than the ${rupees(due)} still to be paid on ${to.invNo}`, 400)
        const sources = await lockCreditSources(tx, d.customerId)
        const parts = takeFrom(sources, amountP)
        const byId = new Map(sources.map(i => [i.id, i]))
        const batchId = randomUUID()
        const moveDate = d.moveDate ?? new Date()
        for (const p of parts) {
          const from = byId.get(p.id)!
          await saveInvoiceMoney(tx, from, { adjustedP: toPaise(from.adjustedAmount) - p.amountP })
          await tx.insert(customerCreditMoves).values({
            batchId, customerId: d.customerId, fromInvoiceId: from.id, toInvoiceId: to.id, kind: 'APPLIED',
            amount: paiseText(p.amountP), moveDate, notes: d.notes ?? null, createdBy: req.user?.userId ?? null,
          })
        }
        const r = await saveInvoiceMoney(tx, to, { adjustedP: toPaise(to.adjustedAmount) + amountP })
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'CUSTOMER_CREDIT_APPLIED', entityType: 'invoice', entityId: to.id, ipAddress: req.ip ?? null,
          newValues: { batchId, invNo: to.invNo, amount: paiseText(amountP), from: parts.map(p => ({ invoiceId: p.id, amount: paiseText(p.amountP) })) },
        })
        return { batchId, invNo: to.invNo, invoiceStatus: r.status, balanceDue: r.balanceP / 100 }
      })
      success(res, result, `${rupees(amountP)} credit used on ${result.invNo}`)
    } catch (err) { next(err) }
  },

  /** POST /finance/ar/credits/refund — the customer's credit paid back to them */
  refund: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const d = req.body as RefundCreditInput
      const amountP = toPaise(d.amount)
      const result = await db.transaction(async (tx) => {
        const sources = await lockCreditSources(tx, d.customerId)
        const parts = takeFrom(sources, amountP)
        const byId = new Map(sources.map(i => [i.id, i]))
        const batchId = randomUUID()
        for (const p of parts) {
          const from = byId.get(p.id)!
          await saveInvoiceMoney(tx, from, { adjustedP: toPaise(from.adjustedAmount) - p.amountP })
          await tx.insert(customerCreditMoves).values({
            batchId, customerId: d.customerId, fromInvoiceId: from.id, kind: 'REFUNDED', amount: paiseText(p.amountP),
            moveDate: d.moveDate, paymentMode: d.paymentMode, referenceNo: d.referenceNo ?? null, notes: d.notes ?? null,
            createdBy: req.user?.userId ?? null,
          })
        }
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'CUSTOMER_CREDIT_REFUNDED', entityType: 'customer', entityId: d.customerId, ipAddress: req.ip ?? null,
          newValues: { batchId, amount: paiseText(amountP), mode: d.paymentMode, referenceNo: d.referenceNo ?? null },
        })
        return { batchId }
      })
      success(res, result, `${rupees(amountP)} refunded`)
    } catch (err) { next(err) }
  },

  /** POST /finance/ar/credits/moves/:batchId/cancel — undo one use or refund of credit */
  cancel: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { batchId } = req.params
      const reason = (req.body as { reason?: string | null }).reason ?? null
      const result = await db.transaction(async (tx) => {
        const rows = await tx.select().from(customerCreditMoves)
          .where(and(eq(customerCreditMoves.batchId, batchId), isNull(customerCreditMoves.cancelledAt))).for('update')
        if (!rows.length) throw new AppError('Nothing to undo: it was undone already, or it does not exist', 404)
        // lock every invoice involved in one fixed order (no two undo / apply calls can wait on each other)
        const ids = [...new Set(rows.flatMap(r => [r.fromInvoiceId, r.toInvoiceId]).filter((x): x is string => !!x))].sort()
        const inv = new Map<string, LockedInvoice>()
        for (const id of ids) inv.set(id, await lockInvoice(tx, id))
        const delta = new Map<string, number>()
        for (const r of rows) {
          const a = toPaise(r.amount)
          delta.set(r.fromInvoiceId, (delta.get(r.fromInvoiceId) ?? 0) + a)
          if (r.toInvoiceId) delta.set(r.toInvoiceId, (delta.get(r.toInvoiceId) ?? 0) - a)
        }
        for (const [id, d] of delta) {
          const i = inv.get(id)!
          if (i.status === 'CANCELLED') throw new AppError(`${i.invNo} is cancelled: this cannot be undone`, 409)
          await saveInvoiceMoney(tx, i, { adjustedP: toPaise(i.adjustedAmount) + d })
        }
        await tx.update(customerCreditMoves).set({ cancelledAt: new Date(), cancelledBy: req.user?.userId ?? null, notes: sql`concat_ws(E'\\n', ${customerCreditMoves.notes}, ${reason ? `Undone: ${reason}` : 'Undone'}::text)` })
          .where(and(eq(customerCreditMoves.batchId, batchId), isNull(customerCreditMoves.cancelledAt)))
        const total = rows.reduce((s, r) => s + toPaise(r.amount), 0)
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'CUSTOMER_CREDIT_UNDONE', entityType: 'customer', entityId: rows[0].customerId, ipAddress: req.ip ?? null,
          oldValues: { batchId, kind: rows[0].kind, amount: paiseText(total) }, newValues: { reason },
        })
        return { amount: total / 100, kind: rows[0].kind }
      })
      success(res, result, result.kind === 'REFUNDED' ? 'Refund undone: the credit is back' : 'Undone: the credit is back')
    } catch (err) { next(err) }
  },
}

/** Credit a customer has with us now (for the customer page) */
export const creditOfCustomer = async (tx: Db, customerId: string) => {
  const [r] = await tx.select({ credit: sql<string>`coalesce(sum(-${balanceExpr}) filter (where ${balanceExpr} < 0), 0)` })
    .from(invoices).where(and(eq(invoices.customerId, customerId), billed))
  return toPaise(r?.credit) / 100
}

