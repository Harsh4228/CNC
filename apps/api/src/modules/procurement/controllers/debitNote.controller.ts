// Debit notes to vendors (Procurement → Debit notes): material rejected on a goods receipt and sent back, a rate
// charged above the PO price, short supply. Made from a GRN (its rejected lines at the PO price are suggested) or
// typed in. GST: the vendor's GSTIN state against ours decides IGST or CGST + SGST.
//
// Made against a vendor bill (Finance → Payables), an issued note lowers what we owe on that bill; cancelling it puts
// the amount back. On a bill already paid the vendor then owes us (vendor credit). Limits, drafts included:
// - goods returned / rejected / short on a goods receipt line cannot pass what was received on it;
// - all notes on a goods receipt line cannot pass received × PO price;
// - all notes on a bill cannot pass the bill's total.
// Limits: finance/vendorBillMaths.ts; the bill's money: finance/vendorBillLedger.ts.
import { Request, Response, NextFunction } from 'express'
import { and, count, desc, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  debitNotes, debitNoteItems, vendors, goodsReceipts, grItems, poItems, purchaseOrders, materials, items, vendorBills,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { generateNumber } from '@/utils/numberSequence'
import { tableQueryFor } from '@/utils/tableQuery'
import { auditInTx } from '@/modules/auth/audit'
import { companyDetails } from '@/modules/sales/controllers/quotation.controller'
import { gstStateCode } from '@/modules/dispatch/gst'
import { isGoodsReason, lineAmount, noteTotals } from '@/modules/dispatch/gstNoteMaths'
import { debitBillProblem, debitGrLineProblem } from '@/modules/finance/vendorBillMaths'
import { debitableBillsOf, lockBill, shiftBillDebit } from '@/modules/finance/vendorBillLedger'
import { toPaise } from '@/modules/finance/billMoney'
import type { Db } from '@/modules/engineering/drawingLinks'
import { money, num, pageOf, whereOf } from '@/modules/dispatch/dispatch.helpers'
import type { CreateDebitNote, DebitNoteListQuery } from '../procurement.validation'
import { assertReturnDebit, debitDraftForReturn, debitDraftForReject, debitedOnGrLines } from '@/modules/finance/returnNotes'

const header = {
  id: debitNotes.id, noteNo: debitNotes.noteNo, vendorId: debitNotes.vendorId, grId: debitNotes.grId,
  vendorBillNo: debitNotes.vendorBillNo, vendorBillId: debitNotes.vendorBillId, noteDate: debitNotes.noteDate, reason: debitNotes.reason,
  subtotal: debitNotes.subtotal, taxAmount: debitNotes.taxAmount, cgstAmount: debitNotes.cgstAmount,
  sgstAmount: debitNotes.sgstAmount, igstAmount: debitNotes.igstAmount, totalAmount: debitNotes.totalAmount,
  status: debitNotes.status, notes: debitNotes.notes, issuedAt: debitNotes.issuedAt, createdAt: debitNotes.createdAt,
  vendorName: vendors.name, grnNo: goodsReceipts.grnNo,
}

/** Across states → IGST. An unregistered vendor (no GSTIN) is taken as inside our state. */
export const isInterState = (ourGstin: string | null, vendorGstin: string | null) => {
  const a = gstStateCode(ourGstin)
  const b = gstStateCode(vendorGstin)
  return !!a && !!b && a !== b
}

export const debitNoteController = {
  /** GET /debit-notes/vendor-bills?vendorId= — the vendor's bills (Finance → Payables) a note can be made against */
  vendorBills: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await debitableBillsOf(db, String(req.query.vendorId)))
    } catch (err) { next(err) }
  },

  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, {
        id: debitNotes.id, noteNo: debitNotes.noteNo, noteDate: debitNotes.noteDate, reason: debitNotes.reason,
        totalAmount: debitNotes.totalAmount, status: debitNotes.status, vendorName: vendors.name, grnNo: goodsReceipts.grnNo,
      }, debitNotes.id)
      const q = req.query as unknown as DebitNoteListQuery
      const { page, pageSize, offset } = pageOf(q)
      const where = tq.whereWith(whereOf([
        q.status ? eq(debitNotes.status, q.status) : undefined,
        q.vendorId ? eq(debitNotes.vendorId, q.vendorId) : undefined,
        q.search ? or(ilike(debitNotes.noteNo, `%${q.search}%`), ilike(vendors.name, `%${q.search}%`)) : undefined,
      ]))
      const rows = await db.select(header).from(debitNotes)
        .innerJoin(vendors, eq(debitNotes.vendorId, vendors.id))
        .leftJoin(goodsReceipts, eq(debitNotes.grId, goodsReceipts.id))
        .where(where).orderBy(...tq.orderBy(desc(debitNotes.createdAt))).limit(pageSize).offset(offset)
      const [{ total }] = await db.select({ total: count() }).from(debitNotes)
        .innerJoin(vendors, eq(debitNotes.vendorId, vendors.id))
        .leftJoin(goodsReceipts, eq(debitNotes.grId, goodsReceipts.id))
        .where(where)
      const t = Number(total)
      success(res, { items: rows, total: t, page, pageSize, limit: pageSize, totalPages: Math.ceil(t / pageSize) })
    } catch (err) { next(err) }
  },

  /** GET /debit-notes/from-return?returnId= — the form filled from our return challan to the vendor */
  fromReturn: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await debitDraftForReturn(String(req.query.returnId))) } catch (err) { next(err) }
  },

  /** GET /debit-notes/from-reject?kind=&lineId=&qty= — case 1: rejected goods we keep as scrap, the vendor pays us back */
  fromReject: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await debitDraftForReject(req.query.kind as 'MATERIAL' | 'ITEM', String(req.query.lineId), Number(req.query.qty))) } catch (err) { next(err) }
  },

  /** GET /debit-notes/grn-lines?grId= — the receipt's lines; rejected quantity at the PO price is the suggestion */
  grnLines: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const grId = String(req.query.grId)
      const [gr] = await db.select({ id: goodsReceipts.id, grnNo: goodsReceipts.grnNo, vendorId: goodsReceipts.vendorId, vendorName: vendors.name, poNo: purchaseOrders.poNo, challanNo: goodsReceipts.challanNo })
        .from(goodsReceipts).innerJoin(vendors, eq(goodsReceipts.vendorId, vendors.id))
        .leftJoin(purchaseOrders, eq(goodsReceipts.poId, purchaseOrders.id))
        .where(eq(goodsReceipts.id, grId)).limit(1)
      if (!gr) throw new AppError('Goods receipt not found', 404)
      const lines = await db.select({
        id: grItems.id, materialId: grItems.materialId, itemId: grItems.itemId, unit: grItems.unit,
        qtyReceived: grItems.qtyReceived, qtyRejected: grItems.qtyRejected, rejectionReason: grItems.rejectionReason,
        unitPrice: poItems.unitPrice, taxPct: poItems.taxPct, poDescription: poItems.description,
        materialCode: materials.code, materialName: materials.name, itemCode: items.code, itemName: items.name, hsnCode: items.hsnCode,
      }).from(grItems)
        .leftJoin(poItems, eq(grItems.poItemId, poItems.id))
        .leftJoin(materials, eq(grItems.materialId, materials.id))
        .leftJoin(items, eq(grItems.itemId, items.id))
        .where(eq(grItems.grId, grId))
      const debited = await debitedOnGrLines(db, lines.map(l => l.id))
      success(res, {
        grn: gr,
        lines: lines.map(l => ({
          ...l,
          qtyReceived: num(l.qtyReceived),
          /** Goods already on other debit notes (returned / rejected / short), and their money with rate notes */
          debitedQty: debited.get(l.id)?.qty ?? 0,
          debitedAmount: debited.get(l.id)?.amount ?? 0,
          description: [l.materialCode ?? l.itemCode, l.materialName ?? l.itemName ?? l.poDescription].filter(Boolean).join(' ') || 'Material',
          qtyRejected: num(l.qtyRejected),
          unitPrice: l.unitPrice == null ? null : num(l.unitPrice),
          taxPct: l.taxPct == null ? 18 : num(l.taxPct),
        })),
      })
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [note] = await db.select({ ...header, vendorGstNumber: vendors.gstNumber, vendorAddress: vendors.address, billNo: vendorBills.billNo })
        .from(debitNotes).innerJoin(vendors, eq(debitNotes.vendorId, vendors.id))
        .leftJoin(goodsReceipts, eq(debitNotes.grId, goodsReceipts.id))
        .leftJoin(vendorBills, eq(debitNotes.vendorBillId, vendorBills.id))
        .where(eq(debitNotes.id, req.params.id)).limit(1)
      if (!note) throw new AppError('Debit note not found', 404)
      const lines = await db.select().from(debitNoteItems).where(eq(debitNoteItems.debitNoteId, note.id)).orderBy(debitNoteItems.lineNo)
      success(res, { ...note, company: await companyDetails(), items: lines })
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CreateDebitNote
      const created = await db.transaction(async (tx) => {
        const [vendor] = await tx.select({ id: vendors.id, gstNumber: vendors.gstNumber }).from(vendors).where(eq(vendors.id, data.vendorId)).limit(1)
        if (!vendor) throw new AppError('Vendor not found', 404)
        // A GRN line can only be debited once its receipt belongs to this vendor
        const grLineIds = data.lines.map(l => l.grItemId).filter((x): x is string => !!x)
        if (data.grId) {
          const [gr] = await tx.select({ vendorId: goodsReceipts.vendorId }).from(goodsReceipts).where(eq(goodsReceipts.id, data.grId)).limit(1)
          if (!gr) throw new AppError('Goods receipt not found', 404)
          if (gr.vendorId !== vendor.id) throw new AppError('That goods receipt is from another vendor', 400)
        }
        if (grLineIds.length) {
          if (!data.grId) throw new AppError('Pick the goods receipt of these lines', 400)
          // locked: two notes made at the same moment cannot both take the last of a line
          const own = await tx.select({ id: grItems.id, qtyReceived: grItems.qtyReceived, poPrice: poItems.unitPrice })
            .from(grItems).leftJoin(poItems, eq(grItems.poItemId, poItems.id))
            .where(eq(grItems.grId, data.grId)).for('update', { of: grItems })
          const byId = new Map(own.map(o => [o.id, o]))
          if (grLineIds.some(id => !byId.has(id))) throw new AppError('A line is not on that goods receipt', 400)
          const debited = await debitedOnGrLines(tx, grLineIds)
          const asked = new Map<string, { qty: number; amount: number; label: string }>()
          for (const l of data.lines) {
            if (!l.grItemId) continue
            const a = asked.get(l.grItemId) ?? { qty: 0, amount: 0, label: l.description }
            asked.set(l.grItemId, { qty: a.qty + l.qty, amount: a.amount + lineAmount(l), label: a.label })
          }
          for (const [id, a] of asked) {
            const o = byId.get(id)!
            const d = debited.get(id) ?? { qty: 0, amount: 0 }
            const problem = debitGrLineProblem(a, {
              qtyReceived: Number(o.qtyReceived), poPrice: o.poPrice == null ? null : Number(o.poPrice), debitedQty: d.qty, debitedAmount: d.amount,
            }, isGoodsReason(data.reason), a.label)
            if (problem) throw new AppError(problem, 400)
          }
        }
        // Made from a return challan: that vendor's return, a goods reason, never more than went back
        if (data.materialReturnId) {
          await assertReturnDebit(tx, { returnId: data.materialReturnId, vendorId: vendor.id, reason: data.reason, qty: data.lines.reduce((sum, l) => sum + l.qty, 0) })
        }
        const lines = data.lines.map(l => ({ ...l, taxPct: l.taxPct }))
        const totals = noteTotals(lines, isInterState((await companyDetails()).gstNumber, vendor.gstNumber))
        // Against a vendor bill: the vendor's, not cancelled, and all its notes within its total
        let vendorBillNo = data.vendorBillNo ?? null
        if (data.vendorBillId) {
          const bill = await lockBill(tx, data.vendorBillId)
          if (bill.vendorId !== vendor.id) throw new AppError('That bill is from another vendor', 400)
          if (bill.status === 'CANCELLED') throw new AppError('That vendor bill is cancelled', 400)
          const [other] = await tx.select({ total: sql<string>`coalesce(sum(${debitNotes.totalAmount}), 0)` }).from(debitNotes)
            .where(and(eq(debitNotes.vendorBillId, bill.id), ne(debitNotes.status, 'CANCELLED')))
          const problem = debitBillProblem(totals.totalAmount, { billTotal: Number(bill.totalAmount), onOtherNotes: Number(other?.total ?? 0), vendorBillNo: bill.vendorBillNo })
          if (problem) throw new AppError(problem, 400)
          vendorBillNo = bill.vendorBillNo
        }
        const noteNo = await generateNumber('DEBIT_NOTE', tx)
        const [note] = await tx.insert(debitNotes).values({
          noteNo, vendorId: vendor.id, grId: data.grId ?? null, vendorBillNo, vendorBillId: data.vendorBillId ?? null,
          materialReturnId: data.materialReturnId ?? null,
          noteDate: data.noteDate ?? new Date(), reason: data.reason,
          subtotal: money(totals.subtotal), taxAmount: money(totals.taxAmount), cgstAmount: money(totals.cgst),
          sgstAmount: money(totals.sgst), igstAmount: money(totals.igst), totalAmount: money(totals.totalAmount),
          notes: data.notes ?? null, createdBy: req.user?.userId ?? null,
        }).returning({ id: debitNotes.id, noteNo: debitNotes.noteNo, totalAmount: debitNotes.totalAmount })
        await tx.insert(debitNoteItems).values(lines.map((l, i) => ({
          debitNoteId: note.id, lineNo: i + 1, grItemId: l.grItemId ?? null, materialId: l.materialId ?? null, itemId: l.itemId ?? null,
          description: l.description, hsnCode: l.hsnCode ?? null, unit: l.unit ?? null,
          qty: String(l.qty), unitPrice: String(l.unitPrice), taxPct: String(l.taxPct), amount: money(lineAmount(l)),
        })))
        return note
      })
      success(res, created, `Debit note ${created.noteNo} saved as a draft`, 201)
    } catch (err) { next(err) }
  },

  issue: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const noteNo = await db.transaction(async (tx) => {
        const [note] = await tx.select({ id: debitNotes.id, noteNo: debitNotes.noteNo, status: debitNotes.status, totalAmount: debitNotes.totalAmount, vendorId: debitNotes.vendorId, vendorBillId: debitNotes.vendorBillId })
          .from(debitNotes).where(eq(debitNotes.id, req.params.id)).for('update').limit(1)
        if (!note) throw new AppError('Debit note not found', 404)
        if (note.status !== 'DRAFT') throw new AppError(`This debit note is already ${note.status.toLowerCase()}`, 409)
        // issued: it now lowers what we owe on its bill
        if (note.vendorBillId) await shiftBillDebit(tx, note.vendorBillId, toPaise(note.totalAmount))
        await tx.update(debitNotes).set({ status: 'ISSUED', issuedAt: new Date() }).where(eq(debitNotes.id, note.id))
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'DEBIT_NOTE_ISSUED', entityType: 'debit_note', entityId: note.id,
          newValues: { noteNo: note.noteNo, vendorId: note.vendorId, amount: note.totalAmount, vendorBillId: note.vendorBillId }, ipAddress: req.ip ?? null,
        })
        return note.noteNo
      })
      success(res, { noteNo }, `Debit note ${noteNo} issued`)
    } catch (err) { next(err) }
  },

  cancel: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const reason = (req.body as { reason?: string | null }).reason ?? null
      const noteNo = await db.transaction(async (tx) => {
        const [note] = await tx.select({ id: debitNotes.id, noteNo: debitNotes.noteNo, status: debitNotes.status, notes: debitNotes.notes, totalAmount: debitNotes.totalAmount, vendorBillId: debitNotes.vendorBillId })
          .from(debitNotes).where(eq(debitNotes.id, req.params.id)).for('update').limit(1)
        if (!note) throw new AppError('Debit note not found', 404)
        if (note.status === 'CANCELLED') throw new AppError('This debit note is already cancelled', 409)
        // an issued note stops lowering its bill (we owe that amount again)
        if (note.status === 'ISSUED' && note.vendorBillId) await shiftBillDebit(tx, note.vendorBillId, -toPaise(note.totalAmount))
        await tx.update(debitNotes).set({
          status: 'CANCELLED', cancelledAt: new Date(),
          notes: reason ? [note.notes, `Cancelled: ${reason}`].filter(Boolean).join('\n') : note.notes,
        }).where(eq(debitNotes.id, note.id))
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'DEBIT_NOTE_CANCELLED', entityType: 'debit_note', entityId: note.id,
          oldValues: { status: note.status }, newValues: { noteNo: note.noteNo, reason, vendorBillId: note.vendorBillId }, ipAddress: req.ip ?? null,
        })
        return note.noteNo
      })
      success(res, { noteNo }, `Debit note ${noteNo} cancelled`)
    } catch (err) { next(err) }
  },
}
