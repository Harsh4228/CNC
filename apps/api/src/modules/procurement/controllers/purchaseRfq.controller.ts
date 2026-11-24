// Purchase RFQs (Procurement → Purchase RFQs): ask several vendors for rates, enter their answers, compare them line
// by line and award each line — the award makes one draft purchase order per chosen vendor. Comparison: ../rfqCompare.ts.
import { Request, Response, NextFunction } from 'express'
import { and, count, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  purchaseRfqs, purchaseRfqLines, purchaseRfqVendors, purchaseRfqQuotes, vendors, materials, items, purchaseOrders, poItems,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { generateNumber } from '@/utils/numberSequence'
import { tableQueryFor } from '@/utils/tableQuery'
import { auditInTx } from '@/modules/auth/audit'
import { companyDetails } from '@/modules/sales/controllers/quotation.controller'
import { recalcPoTotal, assertPoLinesWhole } from '../procurement.helpers'
import { compareQuotes, groupAwards, type RfqQuote } from '../rfqCompare'
import type { CreatePurchaseRfq, SaveRfqQuotes, AwardRfq, PurchaseRfqListQuery } from '../procurement.validation'

const num = (v: unknown) => Number(v ?? 0) || 0

const loadRfq = async (id: string) => {
  const [rfq] = await db.select().from(purchaseRfqs).where(eq(purchaseRfqs.id, id)).limit(1)
  if (!rfq) throw new AppError('Purchase RFQ not found', 404)
  const lines = await db.select({
    id: purchaseRfqLines.id, materialId: purchaseRfqLines.materialId, itemId: purchaseRfqLines.itemId, description: purchaseRfqLines.description,
    qty: purchaseRfqLines.qty, unit: purchaseRfqLines.unit, neededBy: purchaseRfqLines.neededBy, awardedVendorId: purchaseRfqLines.awardedVendorId,
    poItemId: purchaseRfqLines.poItemId, materialCode: materials.code, materialName: materials.name, materialUnit: materials.unit,
    itemCode: items.code, itemName: items.name, itemUnit: items.unit, hsnCode: items.hsnCode, poNo: purchaseOrders.poNo,
  }).from(purchaseRfqLines)
    .leftJoin(materials, eq(purchaseRfqLines.materialId, materials.id))
    .leftJoin(items, eq(purchaseRfqLines.itemId, items.id))
    .leftJoin(poItems, eq(purchaseRfqLines.poItemId, poItems.id))
    .leftJoin(purchaseOrders, eq(poItems.poId, purchaseOrders.id))
    .where(eq(purchaseRfqLines.rfqId, id)).orderBy(purchaseRfqLines.lineNo)
  const invited = await db.select({ vendorId: purchaseRfqVendors.vendorId, quoteRef: purchaseRfqVendors.quoteRef, repliedAt: purchaseRfqVendors.repliedAt, name: vendors.name, code: vendors.code, email: vendors.email, phone: vendors.phone, address: vendors.address, gstNumber: vendors.gstNumber })
    .from(purchaseRfqVendors).innerJoin(vendors, eq(purchaseRfqVendors.vendorId, vendors.id)).where(eq(purchaseRfqVendors.rfqId, id)).orderBy(vendors.name)
  const quotes = lines.length
    ? await db.select().from(purchaseRfqQuotes).where(inArray(purchaseRfqQuotes.rfqLineId, lines.map(l => l.id)))
    : []
  const q: RfqQuote[] = quotes.map(x => ({ rfqLineId: x.rfqLineId, vendorId: x.vendorId, unitPrice: num(x.unitPrice), taxPct: num(x.taxPct), leadDays: x.leadDays }))
  return {
    ...rfq,
    lines: lines.map(l => ({
      ...l, qty: num(l.qty),
      label: [l.materialCode ?? l.itemCode, l.materialName ?? l.itemName].filter(Boolean).join(' ') || l.description || 'Line',
      unit: l.unit ?? l.materialUnit ?? l.itemUnit ?? null,
    })),
    vendors: invited,
    quotes: quotes.map(x => ({ ...x, unitPrice: num(x.unitPrice), taxPct: num(x.taxPct) })),
    comparison: compareQuotes(lines.map(l => ({ id: l.id, qty: num(l.qty) })), q),
  }
}

export const purchaseRfqController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, { id: purchaseRfqs.id, rfqNo: purchaseRfqs.rfqNo, title: purchaseRfqs.title, replyBy: purchaseRfqs.replyBy, status: purchaseRfqs.status, createdAt: purchaseRfqs.createdAt }, purchaseRfqs.id)
      const q = req.query as unknown as PurchaseRfqListQuery
      const page = q.page ?? 1
      const pageSize = q.pageSize ?? 20
      const where = tq.whereWith(and(
        q.status ? eq(purchaseRfqs.status, q.status) : undefined,
        q.search ? or(ilike(purchaseRfqs.rfqNo, `%${q.search}%`), ilike(purchaseRfqs.title, `%${q.search}%`)) : undefined,
      ))
      const rows = await db.select({
        id: purchaseRfqs.id, rfqNo: purchaseRfqs.rfqNo, title: purchaseRfqs.title, replyBy: purchaseRfqs.replyBy, status: purchaseRfqs.status, createdAt: purchaseRfqs.createdAt,
        // Table names written out: in a query without joins Drizzle leaves outer columns unqualified, and inside
        // the subquery "id" would then mean the inner table's own id (every count 0)
        lineCount: sql<number>`(select count(*)::int from purchase_rfq_lines l where l.rfq_id = "purchase_rfqs"."id")`,
        vendorCount: sql<number>`(select count(*)::int from purchase_rfq_vendors v where v.rfq_id = "purchase_rfqs"."id")`,
        repliedCount: sql<number>`(select count(*)::int from purchase_rfq_vendors v where v.rfq_id = "purchase_rfqs"."id" and v.replied_at is not null)`,
      }).from(purchaseRfqs).where(where).orderBy(...tq.orderBy(desc(purchaseRfqs.createdAt))).limit(pageSize).offset((page - 1) * pageSize)
      const [{ total }] = await db.select({ total: count() }).from(purchaseRfqs).where(where)
      const t = Number(total)
      success(res, { items: rows, total: t, page, pageSize, limit: pageSize, totalPages: Math.ceil(t / pageSize) })
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, { ...(await loadRfq(req.params.id)), company: await companyDetails() }) } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CreatePurchaseRfq
      await assertPoLinesWhole(data.lines)
      const created = await db.transaction(async (tx) => {
        const found = await tx.select({ id: vendors.id }).from(vendors).where(inArray(vendors.id, data.vendorIds))
        if (found.length !== data.vendorIds.length) throw new AppError('One of the vendors no longer exists', 404)
        const rfqNo = await generateNumber('PURCHASE_RFQ', tx)
        const [rfq] = await tx.insert(purchaseRfqs).values({
          rfqNo, title: data.title, replyBy: data.replyBy ?? null, notes: data.notes ?? null, createdBy: req.user?.userId ?? null,
        }).returning({ id: purchaseRfqs.id, rfqNo: purchaseRfqs.rfqNo })
        await tx.insert(purchaseRfqLines).values(data.lines.map((l, i) => ({
          rfqId: rfq.id, lineNo: i + 1, materialId: l.materialId ?? null, itemId: l.itemId ?? null, description: l.description ?? null,
          qty: String(l.qty), unit: l.unit ?? null, neededBy: l.neededBy ?? null,
        })))
        await tx.insert(purchaseRfqVendors).values(data.vendorIds.map(vendorId => ({ rfqId: rfq.id, vendorId })))
        return rfq
      })
      success(res, created, `RFQ ${created.rfqNo} created`, 201)
    } catch (err) { next(err) }
  },

  /** POST /rfqs/:id/vendors — invite one more vendor */
  addVendor: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { vendorId } = req.body as { vendorId: string }
      const [rfq] = await db.select({ status: purchaseRfqs.status }).from(purchaseRfqs).where(eq(purchaseRfqs.id, req.params.id)).limit(1)
      if (!rfq) throw new AppError('Purchase RFQ not found', 404)
      if (rfq.status !== 'OPEN') throw new AppError('This RFQ is closed', 409)
      const [v] = await db.select({ id: vendors.id }).from(vendors).where(eq(vendors.id, vendorId)).limit(1)
      if (!v) throw new AppError('Vendor not found', 404)
      await db.insert(purchaseRfqVendors).values({ rfqId: req.params.id, vendorId }).onConflictDoNothing()
      success(res, await loadRfq(req.params.id), 'Vendor added')
    } catch (err) { next(err) }
  },

  /** PUT /rfqs/:id/quotes — one vendor's answer (rates per line); replaces what was entered before for that vendor */
  saveQuotes: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as SaveRfqQuotes
      await db.transaction(async (tx) => {
        const [rfq] = await tx.select({ status: purchaseRfqs.status }).from(purchaseRfqs).where(eq(purchaseRfqs.id, req.params.id)).for('update').limit(1)
        if (!rfq) throw new AppError('Purchase RFQ not found', 404)
        if (rfq.status !== 'OPEN') throw new AppError('This RFQ is closed: rates can no longer change', 409)
        const [inv] = await tx.select({ id: purchaseRfqVendors.id }).from(purchaseRfqVendors)
          .where(and(eq(purchaseRfqVendors.rfqId, req.params.id), eq(purchaseRfqVendors.vendorId, data.vendorId))).limit(1)
        if (!inv) throw new AppError('This vendor is not on the RFQ: add them first', 400)
        const lines = await tx.select({ id: purchaseRfqLines.id }).from(purchaseRfqLines).where(eq(purchaseRfqLines.rfqId, req.params.id))
        const own = new Set(lines.map(l => l.id))
        if (data.lines.some(l => !own.has(l.rfqLineId))) throw new AppError('A line is not on this RFQ', 400)
        await tx.delete(purchaseRfqQuotes).where(and(inArray(purchaseRfqQuotes.rfqLineId, [...own]), eq(purchaseRfqQuotes.vendorId, data.vendorId)))
        if (data.lines.length) {
          await tx.insert(purchaseRfqQuotes).values(data.lines.map(l => ({
            rfqLineId: l.rfqLineId, vendorId: data.vendorId, unitPrice: String(l.unitPrice), taxPct: String(l.taxPct),
            leadDays: l.leadDays ?? null, notes: l.notes ?? null,
          })))
        }
        await tx.update(purchaseRfqVendors).set({ quoteRef: data.quoteRef ?? null, repliedAt: data.lines.length ? new Date() : null }).where(eq(purchaseRfqVendors.id, inv.id))
      })
      success(res, await loadRfq(req.params.id), 'Rates saved')
    } catch (err) { next(err) }
  },

  /** POST /rfqs/:id/award — chosen vendor per line → one draft purchase order per vendor at the quoted rates */
  award: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as AwardRfq
      const result = await db.transaction(async (tx) => {
        const [rfq] = await tx.select({ id: purchaseRfqs.id, rfqNo: purchaseRfqs.rfqNo, status: purchaseRfqs.status })
          .from(purchaseRfqs).where(eq(purchaseRfqs.id, req.params.id)).for('update').limit(1)
        if (!rfq) throw new AppError('Purchase RFQ not found', 404)
        if (rfq.status !== 'OPEN') throw new AppError('This RFQ is already awarded or cancelled', 409)
        const lines = await tx.select().from(purchaseRfqLines).where(eq(purchaseRfqLines.rfqId, rfq.id))
        const lineOf = new Map(lines.map(l => [l.id, l]))
        for (const a of data.awards) {
          const l = lineOf.get(a.rfqLineId)
          if (!l) throw new AppError('A line is not on this RFQ', 400)
          if (l.poItemId) throw new AppError('A line is already on a purchase order', 409)
        }
        const quotes = await tx.select().from(purchaseRfqQuotes).where(inArray(purchaseRfqQuotes.rfqLineId, lines.map(l => l.id)))
        const grouped = groupAwards(data.awards, quotes.map(q => ({ rfqLineId: q.rfqLineId, vendorId: q.vendorId, unitPrice: num(q.unitPrice), taxPct: num(q.taxPct), leadDays: q.leadDays })))
        if ('error' in grouped) throw new AppError(grouped.error ?? 'Award not possible', 400)
        const made: { poNo: string; vendorId: string; lines: number }[] = []
        for (const [vendorId, picks] of grouped.byVendor) {
          const poNo = await generateNumber('PURCHASE_ORDER', tx)
          const maxLead = Math.max(0, ...picks.map(p => p.quote.leadDays ?? 0))
          const [po] = await tx.insert(purchaseOrders).values({
            poNo, vendorId, poType: data.poType, status: 'DRAFT', poDate: new Date(),
            expectedDelivery: maxLead ? new Date(Date.now() + maxLead * 86_400_000) : null,
            notes: `From RFQ ${rfq.rfqNo}`, createdBy: req.user?.userId ?? null, totalAmount: '0', taxAmount: '0',
          }).returning({ id: purchaseOrders.id })
          for (const p of picks) {
            const l = lineOf.get(p.rfqLineId)!
            const [item] = await tx.insert(poItems).values({
              poId: po.id, materialId: l.materialId, itemId: l.itemId, description: l.description, qty: l.qty,
              unitPrice: String(p.quote.unitPrice), taxPct: String(p.quote.taxPct), notes: `RFQ ${rfq.rfqNo}`,
            }).returning({ id: poItems.id })
            await tx.update(purchaseRfqLines).set({ awardedVendorId: vendorId, poItemId: item.id }).where(eq(purchaseRfqLines.id, l.id))
          }
          await recalcPoTotal(tx, po.id)
          made.push({ poNo, vendorId, lines: picks.length })
        }
        const [{ open }] = await tx.select({ open: count() }).from(purchaseRfqLines)
          .where(and(eq(purchaseRfqLines.rfqId, rfq.id), isNull(purchaseRfqLines.poItemId)))
        if (Number(open) === 0) await tx.update(purchaseRfqs).set({ status: 'AWARDED' }).where(eq(purchaseRfqs.id, rfq.id))
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'PURCHASE_RFQ_AWARDED', entityType: 'purchase_rfq', entityId: rfq.id,
          newValues: { rfqNo: rfq.rfqNo, awards: data.awards, purchaseOrders: made.map(m => m.poNo) }, ipAddress: req.ip ?? null,
        })
        return { purchaseOrders: made, closed: Number(open) === 0 }
      })
      success(res, result, `${result.purchaseOrders.length} draft purchase order${result.purchaseOrders.length === 1 ? '' : 's'} made`)
    } catch (err) { next(err) }
  },

  cancel: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [rfq] = await db.update(purchaseRfqs).set({ status: 'CANCELLED' })
        .where(and(eq(purchaseRfqs.id, req.params.id), eq(purchaseRfqs.status, 'OPEN'))).returning({ rfqNo: purchaseRfqs.rfqNo })
      if (!rfq) throw new AppError('Only an open RFQ can be cancelled', 409)
      success(res, rfq, `RFQ ${rfq.rfqNo} cancelled`)
    } catch (err) { next(err) }
  },
}
