// Every change to what we owe on a vendor bill goes through here: payments to the vendor, issued / cancelled debit
// notes, and the vendor's credit moved between bills. Each locks the bill row first (two people paying at the same
// moment cannot overpay it) and the status follows from the money (billMoney.ts).
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm'
import { debitNotes, vendorBills, vendorPayments } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { auditInTx } from '@/modules/auth/audit'
import type { Db } from '@/modules/engineering/drawingLinks'
import type { PaymentInput } from '@/modules/dispatch/invoiceLedger'
import { balancePaise, paiseText, paymentProblem, toPaise, vendorBillStatusFor, type VendorBillStatus } from './billMoney'

export const lockBill = async (tx: Db, id: string) => {
  const [b] = await tx.select({
    id: vendorBills.id, billNo: vendorBills.billNo, vendorBillNo: vendorBills.vendorBillNo, vendorId: vendorBills.vendorId,
    status: vendorBills.status, dueDate: vendorBills.dueDate, totalAmount: vendorBills.totalAmount, paidAmount: vendorBills.paidAmount,
    debitedAmount: vendorBills.debitedAmount, adjustedAmount: vendorBills.adjustedAmount,
  }).from(vendorBills).where(eq(vendorBills.id, id)).for('update').limit(1)
  if (!b) throw new AppError('Vendor bill not found', 404)
  return b
}
export type LockedBill = Awaited<ReturnType<typeof lockBill>>

export const billMoney = (b: Pick<LockedBill, 'totalAmount' | 'paidAmount' | 'debitedAmount' | 'adjustedAmount'>) =>
  ({ total: b.totalAmount, paid: b.paidAmount, notes: b.debitedAmount, adjusted: b.adjustedAmount })

export const saveBillMoney = async (tx: Db, b: LockedBill, next: { paidP?: number; debitedP?: number; adjustedP?: number }) => {
  const m = {
    total: b.totalAmount,
    paid: paiseText(next.paidP ?? toPaise(b.paidAmount)),
    notes: paiseText(next.debitedP ?? toPaise(b.debitedAmount)),
    adjusted: paiseText(next.adjustedP ?? toPaise(b.adjustedAmount)),
  }
  const status = vendorBillStatusFor(b.status as VendorBillStatus, m)
  await tx.update(vendorBills).set({ paidAmount: m.paid, debitedAmount: m.notes, adjustedAmount: m.adjusted, status }).where(eq(vendorBills.id, b.id))
  return { status, balanceP: balancePaise(m) }
}

/** Money paid to the vendor against one bill */
export const recordBillPayment = async (tx: Db, billId: string, p: PaymentInput, by: { userId?: string; ip?: string | null }) => {
  const b = await lockBill(tx, billId)
  if (b.status === 'CANCELLED') throw new AppError('A cancelled bill cannot be paid', 400)
  const amountP = toPaise(p.amount)
  const problem = paymentProblem(amountP, billMoney(b), 'bill')
  if (problem) throw new AppError(problem, 400)
  const [payment] = await tx.insert(vendorPayments).values({
    billId: b.id, paymentDate: p.paymentDate ?? new Date(), amount: paiseText(amountP), paymentMode: p.paymentMode,
    referenceNo: p.referenceNo ?? null, notes: p.notes ?? null, createdBy: by.userId ?? null,
  }).returning({ id: vendorPayments.id, amount: vendorPayments.amount, paymentDate: vendorPayments.paymentDate, paymentMode: vendorPayments.paymentMode })
  const r = await saveBillMoney(tx, b, { paidP: toPaise(b.paidAmount) + amountP })
  await auditInTx(tx, {
    userId: by.userId, action: 'VENDOR_PAYMENT_RECORDED', entityType: 'vendor_bill', entityId: b.id, ipAddress: by.ip ?? null,
    newValues: { billNo: b.billNo, vendorBillNo: b.vendorBillNo, amount: payment.amount, mode: p.paymentMode, referenceNo: p.referenceNo ?? null },
  })
  return { payment, billStatus: r.status, balanceDue: r.balanceP / 100 }
}

/** An issued (+) or cancelled (−) debit note changes what the bill is debited with */
export const shiftBillDebit = async (tx: Db, billId: string, deltaP: number) => {
  const b = await lockBill(tx, billId)
  if (b.status === 'CANCELLED' && deltaP > 0) throw new AppError('That vendor bill is cancelled: pick another bill or none', 400)
  const debitedP = toPaise(b.debitedAmount) + deltaP
  if (debitedP < 0) throw new AppError('The bill would be debited below zero — reload and try again', 409)
  if (debitedP > toPaise(b.totalAmount)) throw new AppError(`Debit notes cannot add up to more than bill ${b.vendorBillNo}'s total`, 400)
  const r = await saveBillMoney(tx, b, { debitedP })
  return { status: r.status, balanceDue: r.balanceP / 100 }
}

/** The vendor's bills a debit note can be made against (not cancelled), newest first, with room left for notes */
export const debitableBillsOf = async (tx: Db, vendorId: string) => {
  const bills = await tx.select({
    id: vendorBills.id, billNo: vendorBills.billNo, vendorBillNo: vendorBills.vendorBillNo, billDate: vendorBills.billDate,
    status: vendorBills.status, totalAmount: vendorBills.totalAmount, paidAmount: vendorBills.paidAmount,
    debitedAmount: vendorBills.debitedAmount, adjustedAmount: vendorBills.adjustedAmount,
  }).from(vendorBills).where(and(eq(vendorBills.vendorId, vendorId), ne(vendorBills.status, 'CANCELLED')))
    .orderBy(desc(vendorBills.billDate)).limit(200)
  const onNotes = bills.length ? await tx.select({ billId: debitNotes.vendorBillId, total: sql<string>`coalesce(sum(${debitNotes.totalAmount}), 0)` })
    .from(debitNotes).where(and(inArray(debitNotes.vendorBillId, bills.map(b => b.id)), ne(debitNotes.status, 'CANCELLED'))).groupBy(debitNotes.vendorBillId) : []
  const used = new Map(onNotes.map(n => [n.billId as string, toPaise(n.total)]))
  return bills.map(b => ({
    id: b.id, billNo: b.billNo, vendorBillNo: b.vendorBillNo, billDate: b.billDate, status: b.status, totalAmount: b.totalAmount,
    balanceDue: balancePaise(billMoney(b)) / 100,
    /** What debit notes (drafts too) can still add up to on this bill */
    debitRoom: Math.max(0, toPaise(b.totalAmount) - (used.get(b.id) ?? 0)) / 100,
  }))
}
