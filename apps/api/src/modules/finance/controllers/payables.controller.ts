// Accounts payable (Finance → Payables): the vendors' bills as we receive them, payments to vendors, and what we
// still owe. A bill is typed from the vendor's paper bill, or picked from a goods receipt (its lines at the PO
// price, editable). Issued debit notes lower the bill they are made against (procurement/debitNote.controller.ts).
// Money rules: ../billMoney.ts; the bill's money: ../vendorBillLedger.ts; line limits: ../vendorBillMaths.ts.
import { Request, Response, NextFunction } from 'express'
import { and, count, desc, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm'
import { absorbedOnGrLines } from '@/modules/stores/rejectScrap'
import { db } from '@/config/database'
import {
  vendorBills, vendorBillItems, vendorPayments, vendorCreditMoves, vendors, goodsReceipts, grItems, poItems, purchaseOrders,
  materials, items, debitNotes,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { generateNumber } from '@/utils/numberSequence'
import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { auditInTx } from '@/modules/auth/audit'
import { companyDetails } from '@/modules/sales/controllers/quotation.controller'
import { isInterState } from '@/modules/procurement/controllers/debitNote.controller'
import { lineAmount } from '@/modules/dispatch/gstNoteMaths'
import type { Db } from '@/modules/engineering/drawingLinks'
import { round2, whereOf } from '../finance.helpers'
import { balancePaise, paiseText, toPaise } from '../billMoney'
import { billLineProblem, billTotals } from '../vendorBillMaths'
import { billMoney, lockBill, recordBillPayment } from '../vendorBillLedger'
import type { ApListQuery, CreateVendorBillInput, VendorPaymentInput } from '../finance.validation'
import { debitedOnGrLines } from '@/modules/finance/returnNotes'

const DAY_MS = 86_400_000
const balanceSql = sql`(${vendorBills.totalAmount} - ${vendorBills.paidAmount} - ${vendorBills.debitedAmount} - ${vendorBills.adjustedAmount})`
const owed = sql`greatest(${balanceSql}, 0)`
const isOpen = sql`${vendorBills.status} in ('OPEN', 'PARTIALLY_PAID')`
const pastDueBetween = (fromDays: number, toDays?: number) => (toDays === undefined
  ? sql`${vendorBills.dueDate} < now() - make_interval(days => ${fromDays})`
  : sql`${vendorBills.dueDate} < now() - make_interval(days => ${fromDays}) and ${vendorBills.dueDate} >= now() - make_interval(days => ${toDays})`)
const owedWhere = (cond: ReturnType<typeof sql>) => sql<string>`coalesce(sum(${owed}) filter (where ${isOpen} and ${cond}), 0)`

const payableAggregates = {
  totalPayable: sql<string>`coalesce(sum(${owed}) filter (where ${isOpen}), 0)`,
  openCount: sql<number>`count(*) filter (where ${isOpen})::int`,
  overdueCount: sql<number>`count(*) filter (where ${isOpen} and ${vendorBills.dueDate} < now())::int`,
  overdueAmount: owedWhere(sql`${vendorBills.dueDate} < now()`),
  vendorCredit: sql<string>`coalesce(sum(greatest(-${balanceSql}, 0)) filter (where ${vendorBills.status} <> 'CANCELLED'), 0)`,
  notDue: owedWhere(sql`(${vendorBills.dueDate} is null or ${vendorBills.dueDate} >= now())`),
  d1to30: owedWhere(sql`${vendorBills.dueDate} < now() and ${vendorBills.dueDate} >= now() - interval '30 days'`),
  d31to60: owedWhere(pastDueBetween(30, 60)),
  d61to90: owedWhere(pastDueBetween(60, 90)),
  d90plus: owedWhere(pastDueBetween(90)),
}

/** How much of each goods receipt line is on bills that are not cancelled (optionally leaving one bill out) */
const billedQtyOf = async (tx: Db, grItemIds: string[]) => {
  if (!grItemIds.length) return new Map<string, number>()
  const rows = await tx.select({ grItemId: vendorBillItems.grItemId, qty: sql<string>`coalesce(sum(${vendorBillItems.qty}), 0)` })
    .from(vendorBillItems).innerJoin(vendorBills, eq(vendorBillItems.billId, vendorBills.id))
    .where(and(inArray(vendorBillItems.grItemId, grItemIds), ne(vendorBills.status, 'CANCELLED')))
    .groupBy(vendorBillItems.grItemId)
  return new Map(rows.map(r => [r.grItemId as string, Number(r.qty)]))
}

const grLines = async (tx: Db, grId: string) => {
  const lines = await tx.select({
    id: grItems.id, poItemId: grItems.poItemId, materialId: grItems.materialId, itemId: grItems.itemId, unit: grItems.unit,
    qtyReceived: grItems.qtyReceived, qtyRejected: grItems.qtyRejected,
    unitPrice: poItems.unitPrice, taxPct: poItems.taxPct, poDescription: poItems.description,
    materialCode: materials.code, materialName: materials.name, itemCode: items.code, itemName: items.name, itemHsn: items.hsnCode,
  }).from(grItems)
    .leftJoin(poItems, eq(grItems.poItemId, poItems.id))
    .leftJoin(materials, eq(grItems.materialId, materials.id))
    .leftJoin(items, eq(grItems.itemId, items.id))
    .where(eq(grItems.grId, grId))
  const billed = await billedQtyOf(tx, lines.map(l => l.id))
  // Rejected at the gate but not on any debit note yet: the bill form warns ("make a debit note")
  const debited = await debitedOnGrLines(tx, lines.map(l => l.id))
  const absorbed = await absorbedOnGrLines(tx, lines.map(l => l.id))
  return lines.map(l => {
    const billedQty = billed.get(l.id) ?? 0
    // Kept as our scrap with the loss borne by us: nothing to debit for those
    const rejectedNotDebited = Math.max(0, Math.round((Number(l.qtyRejected ?? 0) - (debited.get(l.id)?.qty ?? 0) - (absorbed.get(l.id) ?? 0)) * 1000) / 1000)
    return {
      id: l.id, poItemId: l.poItemId, materialId: l.materialId, itemId: l.itemId, unit: l.unit, hsnCode: l.itemHsn ?? null,
      description: [l.materialCode ?? l.itemCode, l.materialName ?? l.itemName ?? l.poDescription].filter(Boolean).join(' ') || 'Material',
      qtyReceived: Number(l.qtyReceived), qtyRejected: Number(l.qtyRejected ?? 0), rejectedNotDebited, billedQty,
      billableQty: Math.max(0, Math.round((Number(l.qtyReceived) - billedQty) * 1000) / 1000),
      unitPrice: l.unitPrice == null ? null : Number(l.unitPrice),
      taxPct: l.taxPct == null ? 18 : Number(l.taxPct),
    }
  })
}

export const payablesController = {
  /** GET /finance/ap — vendor bills with what is still owed, and the totals / ageing of all open bills */
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, {
        ...tableColumns(vendorBills, ['id', 'billNo', 'vendorBillNo', 'billDate', 'dueDate', 'totalAmount', 'paidAmount', 'status']),
        vendorName: vendors.name, balanceDue: { kind: 'number', expression: balanceSql },
      }, vendorBills.id)
      const q = req.query as unknown as ApListQuery
      const page = q.page ?? 1, pageSize = q.pageSize ?? 20
      const s = q.search ? `%${q.search}%` : undefined
      const where = tq.whereWith(whereOf([
        q.status ? eq(vendorBills.status, q.status) : undefined,
        q.vendorId ? eq(vendorBills.vendorId, q.vendorId) : undefined,
        s ? or(ilike(vendorBills.billNo, s), ilike(vendorBills.vendorBillNo, s), ilike(vendors.name, s)) : undefined,
      ]))
      const rows = await db.select({
        id: vendorBills.id, billNo: vendorBills.billNo, vendorBillNo: vendorBills.vendorBillNo, vendorId: vendorBills.vendorId,
        vendorName: vendors.name, billDate: vendorBills.billDate, dueDate: vendorBills.dueDate, status: vendorBills.status,
        totalAmount: vendorBills.totalAmount, paidAmount: vendorBills.paidAmount, debitedAmount: vendorBills.debitedAmount, adjustedAmount: vendorBills.adjustedAmount,
      }).from(vendorBills).innerJoin(vendors, eq(vendorBills.vendorId, vendors.id))
        .where(where).orderBy(...tq.orderBy(desc(vendorBills.billDate))).limit(pageSize).offset((page - 1) * pageSize)
      const [{ total }] = await db.select({ total: count() }).from(vendorBills).innerJoin(vendors, eq(vendorBills.vendorId, vendors.id)).where(where)
      const [a] = await db.select(payableAggregates).from(vendorBills)
      const now = Date.now()
      const items = rows.map(r => {
        const open = r.status === 'OPEN' || r.status === 'PARTIALLY_PAID'
        const isOverdue = open && !!r.dueDate && r.dueDate.getTime() < now
        return { ...r, balanceDue: balancePaise(billMoney(r)) / 100, isOverdue, daysOverdue: isOverdue ? Math.floor((now - r.dueDate!.getTime()) / DAY_MS) : 0 }
      })
      const t = Number(total)
      success(res, {
        items, total: t, page, pageSize, limit: pageSize, totalPages: Math.ceil(t / pageSize),
        summary: {
          totalPayable: round2(Number(a?.totalPayable ?? 0)), openCount: Number(a?.openCount ?? 0),
          overdueCount: Number(a?.overdueCount ?? 0), overdueAmount: round2(Number(a?.overdueAmount ?? 0)),
          vendorCredit: round2(Number(a?.vendorCredit ?? 0)),
          ageing: [
            { bucket: 'NOT_DUE', label: 'Not due', amount: round2(Number(a?.notDue ?? 0)) },
            { bucket: '1_30', label: '1–30 days', amount: round2(Number(a?.d1to30 ?? 0)) },
            { bucket: '31_60', label: '31–60 days', amount: round2(Number(a?.d31to60 ?? 0)) },
            { bucket: '61_90', label: '61–90 days', amount: round2(Number(a?.d61to90 ?? 0)) },
            { bucket: '90_PLUS', label: '90+ days', amount: round2(Number(a?.d90plus ?? 0)) },
          ],
        },
      })
    } catch (err) { next(err) }
  },

  /** GET /finance/ap/grns?vendorId= — the vendor's recent goods receipts, with how many lines are still to be billed */
  grns: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const vendorId = String(req.query.vendorId)
      const grns = await db.select({
        id: goodsReceipts.id, grnNo: goodsReceipts.grnNo, receivedDate: goodsReceipts.receivedDate, challanNo: goodsReceipts.challanNo,
        poId: goodsReceipts.poId, poNo: purchaseOrders.poNo,
      }).from(goodsReceipts).leftJoin(purchaseOrders, eq(goodsReceipts.poId, purchaseOrders.id))
        .where(eq(goodsReceipts.vendorId, vendorId)).orderBy(desc(goodsReceipts.receivedDate)).limit(100)
      const lines = grns.length ? await db.select({ id: grItems.id, grId: grItems.grId, qty: grItems.qtyReceived }).from(grItems).where(inArray(grItems.grId, grns.map(g => g.id))) : []
      const billed = await billedQtyOf(db, lines.map(l => l.id))
      const open = new Map<string, number>()
      for (const l of lines) if (Number(l.qty) - (billed.get(l.id) ?? 0) > 1e-9) open.set(l.grId, (open.get(l.grId) ?? 0) + 1)
      success(res, grns.map(g => ({ ...g, linesToBill: open.get(g.id) ?? 0 })))
    } catch (err) { next(err) }
  },

  /** GET /finance/ap/grn-lines?grId= — a goods receipt's lines: received, already billed, PO price and tax */
  grnLines: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const grId = String(req.query.grId)
      const [gr] = await db.select({
        id: goodsReceipts.id, grnNo: goodsReceipts.grnNo, vendorId: goodsReceipts.vendorId, poId: goodsReceipts.poId,
        poNo: purchaseOrders.poNo, challanNo: goodsReceipts.challanNo, receivedDate: goodsReceipts.receivedDate,
      }).from(goodsReceipts).leftJoin(purchaseOrders, eq(goodsReceipts.poId, purchaseOrders.id)).where(eq(goodsReceipts.id, grId)).limit(1)
      if (!gr) throw new AppError('Goods receipt not found', 404)
      success(res, { grn: gr, lines: await grLines(db, grId) })
    } catch (err) { next(err) }
  },

  /** POST /finance/ap/bills — enter a vendor's bill */
  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const d = req.body as CreateVendorBillInput
      const created = await db.transaction(async (tx) => {
        // the vendor row lock serialises two people entering bills of the same vendor (duplicate bill numbers)
        const [vendor] = await tx.select({ id: vendors.id, gstNumber: vendors.gstNumber, creditTermsDays: vendors.creditTermsDays })
          .from(vendors).where(eq(vendors.id, d.vendorId)).for('update').limit(1)
        if (!vendor) throw new AppError('Vendor not found', 404)
        const [dup] = await tx.select({ billNo: vendorBills.billNo }).from(vendorBills)
          .where(and(eq(vendorBills.vendorId, vendor.id), sql`lower(${vendorBills.vendorBillNo}) = lower(${d.vendorBillNo})`, ne(vendorBills.status, 'CANCELLED'))).limit(1)
        if (dup) throw new AppError(`This vendor's bill ${d.vendorBillNo} is already entered (${dup.billNo})`, 409)

        let poId = d.poId ?? null
        if (d.grId) {
          const [gr] = await tx.select({ vendorId: goodsReceipts.vendorId, poId: goodsReceipts.poId }).from(goodsReceipts).where(eq(goodsReceipts.id, d.grId)).limit(1)
          if (!gr) throw new AppError('Goods receipt not found', 404)
          if (gr.vendorId !== vendor.id) throw new AppError('That goods receipt is from another vendor', 400)
          poId = poId ?? gr.poId
        }
        if (poId) {
          const [po] = await tx.select({ vendorId: purchaseOrders.vendorId }).from(purchaseOrders).where(eq(purchaseOrders.id, poId)).limit(1)
          if (!po) throw new AppError('Purchase order not found', 404)
          if (po.vendorId !== vendor.id) throw new AppError('That purchase order is for another vendor', 400)
        }
        // Lines picked from the goods receipt: on it, and not billed twice
        const grLineIds = d.lines.map(l => l.grItemId).filter((x): x is string => !!x)
        if (grLineIds.length) {
          if (!d.grId) throw new AppError('Pick the goods receipt of these lines', 400)
          const own = await tx.select({ id: grItems.id, qtyReceived: grItems.qtyReceived }).from(grItems).where(eq(grItems.grId, d.grId)).for('update')
          const received = new Map(own.map(o => [o.id, Number(o.qtyReceived)]))
          const billed = await billedQtyOf(tx, grLineIds)
          const asked = new Map<string, number>()
          d.lines.forEach((l, i) => {
            if (!l.grItemId) return
            if (!received.has(l.grItemId)) throw new AppError(`Line ${i + 1} is not on that goods receipt`, 400)
            asked.set(l.grItemId, (asked.get(l.grItemId) ?? 0) + l.qty)
          })
          for (const [id, qty] of asked) {
            const label = d.lines.find(l => l.grItemId === id)?.description ?? 'A line'
            const problem = billLineProblem(qty, { qtyReceived: received.get(id) ?? 0, billedQty: billed.get(id) ?? 0 }, label)
            if (problem) throw new AppError(problem, 400)
          }
        }
        const poLineIds = d.lines.map(l => l.poItemId).filter((x): x is string => !!x)
        if (poLineIds.length) {
          if (!poId) throw new AppError('Pick the purchase order of these lines', 400)
          const own = new Set((await tx.select({ id: poItems.id }).from(poItems).where(eq(poItems.poId, poId))).map(o => o.id))
          if (poLineIds.some(id => !own.has(id))) throw new AppError('A line is not on that purchase order', 400)
        }

        const totals = billTotals(d.lines, isInterState((await companyDetails()).gstNumber, vendor.gstNumber), d.roundOff)
        if (totals.totalAmount <= 0) throw new AppError('The bill total must be more than 0', 400)
        const billNo = await generateNumber('VENDOR_BILL', tx)
        const dueDate = d.dueDate ?? new Date(d.billDate.getTime() + (vendor.creditTermsDays ?? 30) * DAY_MS)
        const [bill] = await tx.insert(vendorBills).values({
          billNo, vendorId: vendor.id, vendorBillNo: d.vendorBillNo.trim(), billDate: d.billDate, dueDate, poId, grId: d.grId ?? null,
          subtotal: paiseText(toPaise(totals.subtotal)), taxAmount: paiseText(toPaise(totals.taxAmount)),
          cgstAmount: paiseText(toPaise(totals.cgst)), sgstAmount: paiseText(toPaise(totals.sgst)), igstAmount: paiseText(toPaise(totals.igst)),
          roundOff: paiseText(toPaise(totals.roundOff)), totalAmount: paiseText(toPaise(totals.totalAmount)),
          notes: d.notes ?? null, createdBy: req.user?.userId ?? null,
        }).returning({ id: vendorBills.id, billNo: vendorBills.billNo, totalAmount: vendorBills.totalAmount })
        await tx.insert(vendorBillItems).values(d.lines.map((l, i) => ({
          billId: bill.id, lineNo: i + 1, grItemId: l.grItemId ?? null, poItemId: l.poItemId ?? null, materialId: l.materialId ?? null,
          itemId: l.itemId ?? null, description: l.description, hsnCode: l.hsnCode ?? null, unit: l.unit ?? null,
          qty: String(l.qty), unitPrice: String(l.unitPrice), taxPct: String(l.taxPct), amount: paiseText(toPaise(lineAmount(l))),
        })))
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'VENDOR_BILL_CREATED', entityType: 'vendor_bill', entityId: bill.id, ipAddress: req.ip ?? null,
          newValues: { billNo, vendorId: vendor.id, vendorBillNo: d.vendorBillNo, total: bill.totalAmount },
        })
        return bill
      })
      success(res, created, `Vendor bill ${created.billNo} saved`, 201)
    } catch (err) { next(err) }
  },

  /** GET /finance/ap/bills/:id — the bill, its lines, payments, debit notes and vendor credit moves */
  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [bill] = await db.select({
        id: vendorBills.id, billNo: vendorBills.billNo, vendorBillNo: vendorBills.vendorBillNo, vendorId: vendorBills.vendorId,
        vendorName: vendors.name, vendorGstNumber: vendors.gstNumber, billDate: vendorBills.billDate, dueDate: vendorBills.dueDate,
        poId: vendorBills.poId, poNo: purchaseOrders.poNo, grId: vendorBills.grId, grnNo: goodsReceipts.grnNo,
        subtotal: vendorBills.subtotal, taxAmount: vendorBills.taxAmount, cgstAmount: vendorBills.cgstAmount, sgstAmount: vendorBills.sgstAmount,
        igstAmount: vendorBills.igstAmount, roundOff: vendorBills.roundOff, totalAmount: vendorBills.totalAmount,
        paidAmount: vendorBills.paidAmount, debitedAmount: vendorBills.debitedAmount, adjustedAmount: vendorBills.adjustedAmount,
        status: vendorBills.status, notes: vendorBills.notes, createdAt: vendorBills.createdAt, cancelledAt: vendorBills.cancelledAt,
      }).from(vendorBills).innerJoin(vendors, eq(vendorBills.vendorId, vendors.id))
        .leftJoin(purchaseOrders, eq(vendorBills.poId, purchaseOrders.id))
        .leftJoin(goodsReceipts, eq(vendorBills.grId, goodsReceipts.id))
        .where(eq(vendorBills.id, id)).limit(1)
      if (!bill) throw new AppError('Vendor bill not found', 404)
      const [lines, payments, notes, moves] = await Promise.all([
        db.select().from(vendorBillItems).where(eq(vendorBillItems.billId, id)).orderBy(vendorBillItems.lineNo),
        db.select({ id: vendorPayments.id, paymentDate: vendorPayments.paymentDate, amount: vendorPayments.amount, paymentMode: vendorPayments.paymentMode, referenceNo: vendorPayments.referenceNo, notes: vendorPayments.notes })
          .from(vendorPayments).where(eq(vendorPayments.billId, id)).orderBy(desc(vendorPayments.paymentDate)),
        db.select({ id: debitNotes.id, noteNo: debitNotes.noteNo, noteDate: debitNotes.noteDate, reason: debitNotes.reason, totalAmount: debitNotes.totalAmount, status: debitNotes.status })
          .from(debitNotes).where(eq(debitNotes.vendorBillId, id)).orderBy(desc(debitNotes.noteDate)),
        db.select({
          id: vendorCreditMoves.id, batchId: vendorCreditMoves.batchId, kind: vendorCreditMoves.kind, amount: vendorCreditMoves.amount,
          moveDate: vendorCreditMoves.moveDate, fromBillId: vendorCreditMoves.fromBillId, toBillId: vendorCreditMoves.toBillId,
          fromNo: sql<string>`(select vendor_bill_no from vendor_bills where id = ${vendorCreditMoves.fromBillId})`,
          toNo: sql<string | null>`(select vendor_bill_no from vendor_bills where id = ${vendorCreditMoves.toBillId})`,
        }).from(vendorCreditMoves)
          .where(and(sql`${vendorCreditMoves.cancelledAt} is null`, or(eq(vendorCreditMoves.fromBillId, id), eq(vendorCreditMoves.toBillId, id))))
          .orderBy(desc(vendorCreditMoves.createdAt)).limit(50),
      ])
      success(res, {
        ...bill, balanceDue: balancePaise(billMoney(bill)) / 100,
        isOverdue: (bill.status === 'OPEN' || bill.status === 'PARTIALLY_PAID') && !!bill.dueDate && bill.dueDate.getTime() < Date.now(),
        items: lines, payments, debitNotes: notes,
        creditMoves: moves.map(m => ({ ...m, direction: m.toBillId === id ? 'IN' as const : 'OUT' as const })),
      })
    } catch (err) { next(err) }
  },

  /** POST /finance/ap/bills/:id/payments — money paid to the vendor against this bill */
  pay: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const d = req.body as VendorPaymentInput
      const r = await db.transaction(tx => recordBillPayment(tx, req.params.id, d, { userId: req.user?.userId, ip: req.ip ?? null }))
      success(res, r, 'Payment recorded', 201)
    } catch (err) { next(err) }
  },

  /** POST /finance/ap/bills/:id/cancel — a bill entered by mistake (nothing paid, debited or moved on it) */
  cancel: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const reason = (req.body as { reason?: string | null }).reason ?? null
      const billNo = await db.transaction(async (tx) => {
        const b = await lockBill(tx, req.params.id)
        if (b.status === 'CANCELLED') throw new AppError('This bill is already cancelled', 409)
        if (toPaise(b.paidAmount) > 0) throw new AppError('Payments are recorded on this bill: it cannot be cancelled', 400)
        if (toPaise(b.debitedAmount) > 0) throw new AppError('Issued debit notes lower this bill: cancel them first', 400)
        const [moved] = await tx.select({ n: sql<number>`count(*)::int` }).from(vendorCreditMoves)
          .where(and(sql`${vendorCreditMoves.cancelledAt} is null`, or(eq(vendorCreditMoves.fromBillId, b.id), eq(vendorCreditMoves.toBillId, b.id))))
        if (Number(moved?.n ?? 0) > 0 || toPaise(b.adjustedAmount) !== 0) throw new AppError('Vendor credit was used on or taken from this bill: undo that first', 400)
        const [draft] = await tx.select({ noteNo: debitNotes.noteNo }).from(debitNotes).where(and(eq(debitNotes.vendorBillId, b.id), eq(debitNotes.status, 'DRAFT'))).limit(1)
        if (draft) throw new AppError(`Debit note ${draft.noteNo} (draft) is made against this bill: cancel it or move it first`, 400)
        await tx.update(vendorBills).set({
          status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: req.user?.userId ?? null,
          notes: sql`concat_ws(E'\\n', ${vendorBills.notes}, ${reason ? `Cancelled: ${reason}` : 'Cancelled'}::text)`,
        }).where(eq(vendorBills.id, b.id))
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'VENDOR_BILL_CANCELLED', entityType: 'vendor_bill', entityId: b.id, ipAddress: req.ip ?? null,
          oldValues: { status: b.status, total: b.totalAmount }, newValues: { billNo: b.billNo, reason },
        })
        return b.billNo
      })
      success(res, { billNo }, `Vendor bill ${billNo} cancelled`)
    } catch (err) { next(err) }
  },
}
