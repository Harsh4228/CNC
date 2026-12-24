// Every change to what a customer owes on an invoice goes through here: payments, issued / cancelled credit notes,
// and the customer's credit moved between invoices. Each one locks the invoice row first, so two people acting at
// the same moment cannot overpay or over-credit it, and the status always follows from the money
// (modules/finance/billMoney.ts).
import { eq } from 'drizzle-orm'
import { invoices, payments } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { auditInTx } from '@/modules/auth/audit'
import type { Db } from '@/modules/engineering/drawingLinks'
import { balancePaise, creditNoteIssueProblem, invoiceStatusFor, paiseText, paymentProblem, toPaise, type InvoiceStatus } from '@/modules/finance/billMoney'

export const lockInvoice = async (tx: Db, id: string) => {
  const [inv] = await tx.select({
    id: invoices.id, invNo: invoices.invNo, customerId: invoices.customerId, status: invoices.status, dueDate: invoices.dueDate,
    totalAmount: invoices.totalAmount, paidAmount: invoices.paidAmount, creditedAmount: invoices.creditedAmount, adjustedAmount: invoices.adjustedAmount,
  }).from(invoices).where(eq(invoices.id, id)).for('update').limit(1)
  if (!inv) throw new AppError('Invoice not found', 404)
  return inv
}
export type LockedInvoice = Awaited<ReturnType<typeof lockInvoice>>

export const invoiceMoney = (inv: Pick<LockedInvoice, 'totalAmount' | 'paidAmount' | 'creditedAmount' | 'adjustedAmount'>) =>
  ({ total: inv.totalAmount, paid: inv.paidAmount, notes: inv.creditedAmount, adjusted: inv.adjustedAmount })

/** Saves the new amounts (paise) of a locked invoice and the status that follows from them */
export const saveInvoiceMoney = async (tx: Db, inv: LockedInvoice, next: { paidP?: number; creditedP?: number; adjustedP?: number }) => {
  const m = {
    total: inv.totalAmount,
    paid: paiseText(next.paidP ?? toPaise(inv.paidAmount)),
    notes: paiseText(next.creditedP ?? toPaise(inv.creditedAmount)),
    adjusted: paiseText(next.adjustedP ?? toPaise(inv.adjustedAmount)),
  }
  const status = invoiceStatusFor(inv.status as InvoiceStatus, m)
  await tx.update(invoices).set({ paidAmount: m.paid, creditedAmount: m.notes, adjustedAmount: m.adjusted, status }).where(eq(invoices.id, inv.id))
  return { status, balanceP: balancePaise(m) }
}

export interface PaymentInput {
  amount: number
  paymentDate?: Date | null
  paymentMode: 'CASH' | 'CHEQUE' | 'NEFT' | 'RTGS' | 'UPI'
  referenceNo?: string | null
  notes?: string | null
}

/** Money received against one invoice (Dispatch → Invoices and Finance → Receivables both use this) */
export const recordInvoicePayment = async (tx: Db, invoiceId: string, p: PaymentInput, by: { userId?: string; ip?: string | null }) => {
  const inv = await lockInvoice(tx, invoiceId)
  if (inv.status === 'CANCELLED') throw new AppError('A cancelled invoice cannot be paid', 400)
  const amountP = toPaise(p.amount)
  const problem = paymentProblem(amountP, invoiceMoney(inv), 'invoice')
  if (problem) throw new AppError(problem, 400)

  const [payment] = await tx.insert(payments).values({
    invoiceId: inv.id, paymentDate: p.paymentDate ?? new Date(), amount: paiseText(amountP), paymentMode: p.paymentMode,
    referenceNo: p.referenceNo ?? null, notes: p.notes ?? null, createdBy: by.userId ?? null,
  }).returning({ id: payments.id, invoiceId: payments.invoiceId, paymentDate: payments.paymentDate, amount: payments.amount, paymentMode: payments.paymentMode, referenceNo: payments.referenceNo })

  // Money received on a draft makes it a real bill: from SENT the status follows the money
  const base: LockedInvoice = inv.status === 'DRAFT' ? { ...inv, status: 'SENT' } : inv
  const r = await saveInvoiceMoney(tx, base, { paidP: toPaise(inv.paidAmount) + amountP })
  await auditInTx(tx, {
    userId: by.userId, action: 'PAYMENT_RECORDED', entityType: 'invoice', entityId: inv.id, ipAddress: by.ip ?? null,
    newValues: { invNo: inv.invNo, amount: payment.amount, mode: p.paymentMode, referenceNo: p.referenceNo ?? null },
  })
  return { payment, invoiceStatus: r.status, paidAmount: (toPaise(inv.paidAmount) + amountP) / 100, balanceDue: r.balanceP / 100 }
}

/** An issued (+) or cancelled (−) credit note changes what the invoice is credited with */
export const shiftInvoiceCredit = async (tx: Db, invoiceId: string, deltaP: number) => {
  const inv = await lockInvoice(tx, invoiceId)
  const blocked = creditNoteIssueProblem(inv.status, deltaP)
  if (blocked) throw new AppError(blocked, 400)
  const creditedP = toPaise(inv.creditedAmount) + deltaP
  if (creditedP < 0) throw new AppError('The invoice would be credited below zero — reload and try again', 409)
  if (creditedP > toPaise(inv.totalAmount)) throw new AppError('Credit notes cannot add up to more than the invoice total', 400)
  const r = await saveInvoiceMoney(tx, inv, { creditedP })
  return { status: r.status, balanceDue: r.balanceP / 100 }
}
