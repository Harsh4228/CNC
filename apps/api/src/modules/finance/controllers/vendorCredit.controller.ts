// Credit vendors have with us... the other way round: what a vendor owes us (Finance → Payables). A debit note issued
// on a bill we had already paid leaves that bill's balance below zero. That credit is used on the vendor's next bill
// (APPLIED: we pay that much less) or the vendor pays it back to us (REFUNDED); either can be undone. Credit is taken
// from the oldest bills first. Same rules as customer credit (customerCredit.controller.ts).
import { randomUUID } from 'node:crypto'
import { Request, Response, NextFunction } from 'express'
import { and, asc, desc, eq, isNull, lt, ne, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { vendorBills, vendorCreditMoves, vendors } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { auditInTx } from '@/modules/auth/audit'
import type { Db } from '@/modules/engineering/drawingLinks'
import { creditPaise, duePaise, isOpenBill, paiseText, rupees, takeCredit, toPaise, type VendorBillStatus } from '../billMoney'
import { billMoney, lockBill, saveBillMoney, type LockedBill } from '../vendorBillLedger'
import type { ApplyVendorCreditInput, RefundVendorCreditInput } from '../finance.validation'

const balanceExpr = sql`(${vendorBills.totalAmount} - ${vendorBills.paidAmount} - ${vendorBills.debitedAmount} - ${vendorBills.adjustedAmount})`
const live = ne(vendorBills.status, 'CANCELLED')

/** The vendor's bills holding credit (balance below zero), oldest first, locked for this transaction */
const lockCreditSources = async (tx: Db, vendorId: string) => {
  const rows = await tx.select({ id: vendorBills.id }).from(vendorBills)
    .where(and(eq(vendorBills.vendorId, vendorId), live, lt(balanceExpr, sql`0`)))
    .orderBy(asc(vendorBills.billDate), asc(vendorBills.id))
  const locked: LockedBill[] = []
  for (const r of rows) locked.push(await lockBill(tx, r.id))
  return locked.filter(b => creditPaise(billMoney(b)) > 0)
}

const takeFrom = (sources: LockedBill[], amountP: number) => {
  const total = sources.reduce((s, b) => s + creditPaise(billMoney(b)), 0)
  const parts = takeCredit(sources.map(b => ({ id: b.id, creditP: creditPaise(billMoney(b)) })), amountP)
  if (!parts) throw new AppError(total > 0 ? `The vendor owes us only ${rupees(total)}` : 'The vendor owes us nothing', 400)
  return parts
}

export const vendorCreditController = {
  /** GET /finance/ap/credits — every vendor that owes us money back */
  list: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db.select({
        vendorId: vendorBills.vendorId, vendorName: vendors.name, credit: sql<string>`sum(-${balanceExpr})`, billCount: sql<number>`count(*)::int`,
      }).from(vendorBills).innerJoin(vendors, eq(vendorBills.vendorId, vendors.id))
        .where(and(live, lt(balanceExpr, sql`0`)))
        .groupBy(vendorBills.vendorId, vendors.name).orderBy(desc(sql`sum(-${balanceExpr})`)).limit(500)
      const items = rows.map(r => ({ ...r, credit: toPaise(r.credit) / 100 }))
      success(res, { items, total: items.reduce((s, r) => s + toPaise(r.credit), 0) / 100 })
    } catch (err) { next(err) }
  },

  /** GET /finance/ap/credits/:vendorId — what the vendor owes us, where it sits, their open bills, recent moves */
  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { vendorId } = req.params
      const [v] = await db.select({ name: vendors.name }).from(vendors).where(eq(vendors.id, vendorId)).limit(1)
      if (!v) throw new AppError('Vendor not found', 404)
      const mine = await db.select({
        id: vendorBills.id, billNo: vendorBills.billNo, vendorBillNo: vendorBills.vendorBillNo, billDate: vendorBills.billDate,
        dueDate: vendorBills.dueDate, status: vendorBills.status, totalAmount: vendorBills.totalAmount, paidAmount: vendorBills.paidAmount,
        debitedAmount: vendorBills.debitedAmount, adjustedAmount: vendorBills.adjustedAmount,
      }).from(vendorBills).where(and(eq(vendorBills.vendorId, vendorId), live, sql`${balanceExpr} <> 0`))
        .orderBy(asc(vendorBills.billDate)).limit(500)
      const sources = mine.filter(b => creditPaise(billMoney(b)) > 0)
        .map(b => ({ billId: b.id, billNo: b.billNo, vendorBillNo: b.vendorBillNo, billDate: b.billDate, credit: creditPaise(billMoney(b)) / 100 }))
      const openBills = mine.filter(b => isOpenBill(b.status as VendorBillStatus) && duePaise(billMoney(b)) > 0)
        .map(b => ({ id: b.id, billNo: b.billNo, vendorBillNo: b.vendorBillNo, billDate: b.billDate, dueDate: b.dueDate, balanceDue: duePaise(billMoney(b)) / 100 }))
      const moves = await db.select({
        id: vendorCreditMoves.id, batchId: vendorCreditMoves.batchId, kind: vendorCreditMoves.kind, amount: vendorCreditMoves.amount,
        moveDate: vendorCreditMoves.moveDate, paymentMode: vendorCreditMoves.paymentMode, referenceNo: vendorCreditMoves.referenceNo,
        notes: vendorCreditMoves.notes, cancelledAt: vendorCreditMoves.cancelledAt,
        fromNo: sql<string>`(select vendor_bill_no from vendor_bills where id = ${vendorCreditMoves.fromBillId})`,
        toNo: sql<string | null>`(select vendor_bill_no from vendor_bills where id = ${vendorCreditMoves.toBillId})`,
      }).from(vendorCreditMoves).where(eq(vendorCreditMoves.vendorId, vendorId))
        .orderBy(desc(vendorCreditMoves.createdAt)).limit(50)
      success(res, { vendorId, vendorName: v.name, credit: sources.reduce((s, b) => s + toPaise(b.credit), 0) / 100, sources, openBills, moves })
    } catch (err) { next(err) }
  },

  /** POST /finance/ap/credits/apply — take what the vendor owes us off one of their open bills */
  apply: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const d = req.body as ApplyVendorCreditInput
      const amountP = toPaise(d.amount)
      const result = await db.transaction(async (tx) => {
        const to = await lockBill(tx, d.toBillId)
        if (to.vendorId !== d.vendorId) throw new AppError('That bill is from another vendor', 400)
        if (!isOpenBill(to.status as VendorBillStatus)) throw new AppError(`Credit cannot be used on a ${to.status.toLowerCase().replace('_', ' ')} bill`, 400)
        const due = duePaise(billMoney(to))
        if (amountP > due) throw new AppError(`${rupees(amountP)} is more than the ${rupees(due)} still to be paid on bill ${to.vendorBillNo}`, 400)
        const sources = await lockCreditSources(tx, d.vendorId)
        const parts = takeFrom(sources, amountP)
        const byId = new Map(sources.map(b => [b.id, b]))
        const batchId = randomUUID()
        const moveDate = d.moveDate ?? new Date()
        for (const p of parts) {
          const from = byId.get(p.id)!
          await saveBillMoney(tx, from, { adjustedP: toPaise(from.adjustedAmount) - p.amountP })
          await tx.insert(vendorCreditMoves).values({
            batchId, vendorId: d.vendorId, fromBillId: from.id, toBillId: to.id, kind: 'APPLIED',
            amount: paiseText(p.amountP), moveDate, notes: d.notes ?? null, createdBy: req.user?.userId ?? null,
          })
        }
        const r = await saveBillMoney(tx, to, { adjustedP: toPaise(to.adjustedAmount) + amountP })
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'VENDOR_CREDIT_APPLIED', entityType: 'vendor_bill', entityId: to.id, ipAddress: req.ip ?? null,
          newValues: { batchId, billNo: to.billNo, amount: paiseText(amountP), from: parts.map(p => ({ billId: p.id, amount: paiseText(p.amountP) })) },
        })
        return { batchId, billNo: to.billNo, billStatus: r.status, balanceDue: r.balanceP / 100 }
      })
      success(res, result, `${rupees(amountP)} taken off ${result.billNo}`)
    } catch (err) { next(err) }
  },

  /** POST /finance/ap/credits/refund — the vendor paid us back what they owed */
  refund: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const d = req.body as RefundVendorCreditInput
      const amountP = toPaise(d.amount)
      const result = await db.transaction(async (tx) => {
        const sources = await lockCreditSources(tx, d.vendorId)
        const parts = takeFrom(sources, amountP)
        const byId = new Map(sources.map(b => [b.id, b]))
        const batchId = randomUUID()
        for (const p of parts) {
          const from = byId.get(p.id)!
          await saveBillMoney(tx, from, { adjustedP: toPaise(from.adjustedAmount) - p.amountP })
          await tx.insert(vendorCreditMoves).values({
            batchId, vendorId: d.vendorId, fromBillId: from.id, kind: 'REFUNDED', amount: paiseText(p.amountP),
            moveDate: d.moveDate, paymentMode: d.paymentMode, referenceNo: d.referenceNo ?? null, notes: d.notes ?? null,
            createdBy: req.user?.userId ?? null,
          })
        }
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'VENDOR_CREDIT_REFUNDED', entityType: 'vendor', entityId: d.vendorId, ipAddress: req.ip ?? null,
          newValues: { batchId, amount: paiseText(amountP), mode: d.paymentMode, referenceNo: d.referenceNo ?? null },
        })
        return { batchId }
      })
      success(res, result, `${rupees(amountP)} received back from the vendor`)
    } catch (err) { next(err) }
  },

  /** POST /finance/ap/credits/moves/:batchId/cancel — undo one use or refund */
  cancel: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { batchId } = req.params
      const reason = (req.body as { reason?: string | null }).reason ?? null
      const result = await db.transaction(async (tx) => {
        const rows = await tx.select().from(vendorCreditMoves)
          .where(and(eq(vendorCreditMoves.batchId, batchId), isNull(vendorCreditMoves.cancelledAt))).for('update')
        if (!rows.length) throw new AppError('Nothing to undo: it was undone already, or it does not exist', 404)
        const ids = [...new Set(rows.flatMap(r => [r.fromBillId, r.toBillId]).filter((x): x is string => !!x))].sort()
        const bills = new Map<string, LockedBill>()
        for (const id of ids) bills.set(id, await lockBill(tx, id))
        const delta = new Map<string, number>()
        for (const r of rows) {
          const a = toPaise(r.amount)
          delta.set(r.fromBillId, (delta.get(r.fromBillId) ?? 0) + a)
          if (r.toBillId) delta.set(r.toBillId, (delta.get(r.toBillId) ?? 0) - a)
        }
        for (const [id, dl] of delta) {
          const b = bills.get(id)!
          if (b.status === 'CANCELLED') throw new AppError(`Bill ${b.vendorBillNo} is cancelled: this cannot be undone`, 409)
          await saveBillMoney(tx, b, { adjustedP: toPaise(b.adjustedAmount) + dl })
        }
        await tx.update(vendorCreditMoves).set({ cancelledAt: new Date(), cancelledBy: req.user?.userId ?? null, notes: sql`concat_ws(E'\\n', ${vendorCreditMoves.notes}, ${reason ? `Undone: ${reason}` : 'Undone'}::text)` })
          .where(and(eq(vendorCreditMoves.batchId, batchId), isNull(vendorCreditMoves.cancelledAt)))
        const total = rows.reduce((s, r) => s + toPaise(r.amount), 0)
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'VENDOR_CREDIT_UNDONE', entityType: 'vendor', entityId: rows[0].vendorId, ipAddress: req.ip ?? null,
          oldValues: { batchId, kind: rows[0].kind, amount: paiseText(total) }, newValues: { reason },
        })
        return { amount: total / 100, kind: rows[0].kind }
      })
      success(res, result, 'Undone: the vendor owes that amount again')
    } catch (err) { next(err) }
  },
}
