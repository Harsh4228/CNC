// Debit notes to vendors (Procurement → Debit notes): material rejected on a goods receipt and sent back, a rate
// charged above the PO price, short supply. Made from a GRN (its rejected lines at the PO price are suggested) or
// typed in. GST: the vendor's GSTIN state against ours decides IGST or CGST + SGST. The system keeps no vendor
// ledger, so a debit note does not change a balance here — it is the document for the vendor and for Tally.
import { Request, Response, NextFunction } from 'express'
import { count, desc, eq, ilike, or } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  debitNotes, debitNoteItems, vendors, goodsReceipts, grItems, poItems, purchaseOrders, materials, items,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { generateNumber } from '@/utils/numberSequence'
import { tableQueryFor } from '@/utils/tableQuery'
import { auditInTx } from '@/modules/auth/audit'
import { companyDetails } from '@/modules/sales/controllers/quotation.controller'
import { gstStateCode } from '@/modules/dispatch/gst'
import { lineAmount, noteTotals } from '@/modules/dispatch/gstNoteMaths'
import { money, num, pageOf, whereOf } from '@/modules/dispatch/dispatch.helpers'
import type { CreateDebitNote, DebitNoteListQuery } from '../procurement.validation'

const header = {
  id: debitNotes.id, noteNo: debitNotes.noteNo, vendorId: debitNotes.vendorId, grId: debitNotes.grId,
  vendorBillNo: debitNotes.vendorBillNo, noteDate: debitNotes.noteDate, reason: debitNotes.reason,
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
      success(res, {
        grn: gr,
        lines: lines.map(l => ({
          ...l,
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
      const [note] = await db.select({ ...header, vendorGstNumber: vendors.gstNumber, vendorAddress: vendors.address })
        .from(debitNotes).innerJoin(vendors, eq(debitNotes.vendorId, vendors.id))
        .leftJoin(goodsReceipts, eq(debitNotes.grId, goodsReceipts.id))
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
          const own = await tx.select({ id: grItems.id }).from(grItems).where(eq(grItems.grId, data.grId))
          const ownIds = new Set(own.map(o => o.id))
          if (grLineIds.some(id => !ownIds.has(id))) throw new AppError('A line is not on that goods receipt', 400)
        }
        const lines = data.lines.map(l => ({ ...l, taxPct: l.taxPct }))
        const totals = noteTotals(lines, isInterState((await companyDetails()).gstNumber, vendor.gstNumber))
        const noteNo = await generateNumber('DEBIT_NOTE', tx)
        const [note] = await tx.insert(debitNotes).values({
          noteNo, vendorId: vendor.id, grId: data.grId ?? null, vendorBillNo: data.vendorBillNo ?? null,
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
        const [note] = await tx.select({ id: debitNotes.id, noteNo: debitNotes.noteNo, status: debitNotes.status, totalAmount: debitNotes.totalAmount, vendorId: debitNotes.vendorId })
          .from(debitNotes).where(eq(debitNotes.id, req.params.id)).for('update').limit(1)
        if (!note) throw new AppError('Debit note not found', 404)
        if (note.status !== 'DRAFT') throw new AppError(`This debit note is already ${note.status.toLowerCase()}`, 409)
        await tx.update(debitNotes).set({ status: 'ISSUED', issuedAt: new Date() }).where(eq(debitNotes.id, note.id))
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'DEBIT_NOTE_ISSUED', entityType: 'debit_note', entityId: note.id,
          newValues: { noteNo: note.noteNo, vendorId: note.vendorId, amount: note.totalAmount }, ipAddress: req.ip ?? null,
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
        const [note] = await tx.select({ id: debitNotes.id, noteNo: debitNotes.noteNo, status: debitNotes.status, notes: debitNotes.notes })
          .from(debitNotes).where(eq(debitNotes.id, req.params.id)).for('update').limit(1)
        if (!note) throw new AppError('Debit note not found', 404)
        if (note.status === 'CANCELLED') throw new AppError('This debit note is already cancelled', 409)
        await tx.update(debitNotes).set({
          status: 'CANCELLED', cancelledAt: new Date(),
          notes: reason ? [note.notes, `Cancelled: ${reason}`].filter(Boolean).join('\n') : note.notes,
        }).where(eq(debitNotes.id, note.id))
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'DEBIT_NOTE_CANCELLED', entityType: 'debit_note', entityId: note.id,
          oldValues: { status: note.status }, newValues: { noteNo: note.noteNo, reason }, ipAddress: req.ip ?? null,
        })
        return note.noteNo
      })
      success(res, { noteNo }, `Debit note ${noteNo} cancelled`)
    } catch (err) { next(err) }
  },
}
