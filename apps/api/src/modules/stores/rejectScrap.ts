// Case 1 — goods WE bought, rejected at goods receipt, that we keep as our own scrap instead of sending them back
// (Stores → Stock → Rejected → Keep as our scrap). The pieces / kg go into the scrap ledger (rejection scrap of the
// material's scrap type) and leave the "still lying with us" list. Two ways to settle the money:
// - debitVendor: the vendor still pays us back for them → a debit note follows (no goods go back, reason Quality
//   rejection) — the screen opens it filled in;
// - otherwise we bear the loss: the vendor bill keeps them, and the "rejected but not debited" warning stops counting them.
// Customer's own material is never kept as our scrap: it goes back to them on a return challan (case 2).
import { Request, Response, NextFunction } from 'express'
import { z } from 'zod'
import { eq, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { grItems, goodsReceipts, itemReceiptLines, itemReceipts, items, materials, poItems, rejectScraps, scrapTypes, materialReturns } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { auditInTx } from '@/modules/auth/audit'
import { recordScrap, scrapOnHand, type Tx } from '@/modules/scrap/scrapLedger'
import type { Db } from '@/modules/engineering/drawingLinks'

const round3 = (v: number) => Math.round(v * 1000) / 1000

export const keepRejectAsScrapSchema = z.object({
  kind: z.enum(['MATERIAL', 'ITEM']),
  /** MATERIAL: the GRN line · ITEM: the bought item's receipt line */
  lineId: z.string().uuid(),
  qty: z.coerce.number().positive('Enter how many to keep as scrap').max(1e9),
  qtyKg: z.coerce.number().positive('Enter the scrap weight in kg').max(1e9),
  scrapTypeId: z.string().uuid('Pick the scrap type'),
  /** true: the vendor pays us back (debit note) · false: we bear the loss */
  debitVendor: z.boolean(),
  notes: z.string().trim().max(1000).optional(),
}).strict()
export type KeepRejectAsScrap = z.infer<typeof keepRejectAsScrapSchema>

/** Already kept as scrap from this GRN line / receipt line */
export const scrappedFromReject = async (tx: Db, by: { grItemId?: string; receiptLineId?: string }, onlyAbsorbed = false) => {
  const where = by.grItemId ? sql`${rejectScraps.grItemId} = ${by.grItemId}` : sql`${rejectScraps.receiptLineId} = ${by.receiptLineId ?? null}`
  const [r] = await tx.select({ qty: sql<string>`coalesce(sum(${rejectScraps.qty}), 0)` }).from(rejectScraps)
    .where(onlyAbsorbed ? sql`${where} and ${rejectScraps.debitVendor} = false` : where)
  return Number(r?.qty ?? 0)
}

/** Kept as scrap and the loss borne by us, per GRN line (the vendor bill warning leaves these out) */
export const absorbedOnGrLines = async (tx: Db, grItemIds: string[]) => {
  if (!grItemIds.length) return new Map<string, number>()
  const rows = await tx.select({ id: rejectScraps.grItemId, qty: sql<string>`coalesce(sum(${rejectScraps.qty}), 0)` }).from(rejectScraps)
    .where(sql`${rejectScraps.grItemId} in ${sql`(${sql.join(grItemIds.map(i => sql`${i}`), sql`, `)})`} and ${rejectScraps.debitVendor} = false`)
    .groupBy(rejectScraps.grItemId)
  return new Map(rows.map(r => [r.id as string, Number(r.qty)]))
}

export async function keepRejectAsScrap(input: KeepRejectAsScrap, userId: string | null) {
  return db.transaction(async (tx) => {
    // The rejected line, locked: what was rejected, what went back, what is already scrap
    let rejected = 0, returned = 0, label = '', vendorId: string | null = null, grItemId: string | null = null, itemId: string | null = null
    if (input.kind === 'MATERIAL') {
      const [l] = await tx.select({ id: grItems.id, rejected: grItems.qtyRejected, code: materials.code, vendorId: goodsReceipts.vendorId, grnNo: goodsReceipts.grnNo })
        .from(grItems).innerJoin(goodsReceipts, eq(goodsReceipts.id, grItems.grId))
        .leftJoin(poItems, eq(poItems.id, grItems.poItemId))
        .leftJoin(materials, sql`${materials.id} = coalesce(${grItems.materialId}, ${poItems.materialId})`)
        .where(eq(grItems.id, input.lineId)).for('update', { of: grItems }).limit(1)
      if (!l) throw new AppError('Goods receipt line not found', 404)
      rejected = Number(l.rejected ?? 0); vendorId = l.vendorId; grItemId = l.id; label = `${l.code ?? 'Material'} rejected on ${l.grnNo}`
      const [r] = await tx.select({ q: sql<string>`coalesce(sum(${materialReturns.qty}), 0)` }).from(materialReturns).where(eq(materialReturns.grItemId, l.id))
      returned = Number(r?.q ?? 0)
    } else {
      const [l] = await tx.select({ id: itemReceiptLines.id, rejected: itemReceiptLines.qtyRejected, itemId: itemReceiptLines.itemId, code: items.code, source: itemReceipts.source, vendorId: itemReceipts.vendorId, receiptNo: itemReceipts.receiptNo })
        .from(itemReceiptLines).innerJoin(itemReceipts, eq(itemReceipts.id, itemReceiptLines.receiptId)).innerJoin(items, eq(items.id, itemReceiptLines.itemId))
        .where(eq(itemReceiptLines.id, input.lineId)).for('update', { of: itemReceiptLines }).limit(1)
      if (!l) throw new AppError('Receipt line not found', 404)
      if (l.source === 'CUSTOMER') throw new AppError('This is the customer\'s own material: send it back to them on a return challan — it is never our scrap', 400)
      rejected = Number(l.rejected ?? 0); vendorId = l.vendorId; itemId = l.itemId; label = `${l.code} rejected on ${l.receiptNo}`
      const [r] = await tx.select({ q: sql<string>`coalesce(sum(${materialReturns.qty}), 0)` }).from(materialReturns).where(eq(materialReturns.receiptLineId, l.id))
      returned = Number(r?.q ?? 0)
    }
    const already = await scrappedFromReject(tx, input.kind === 'MATERIAL' ? { grItemId: input.lineId } : { receiptLineId: input.lineId })
    const pending = round3(rejected - returned - already)
    if (input.qty > pending + 1e-9) throw new AppError(pending > 0 ? `Only ${pending} of ${label} are still with us` : `Nothing of ${label} is left with us`, 400)

    const [type] = await tx.select({ id: scrapTypes.id, name: scrapTypes.name }).from(scrapTypes).where(eq(scrapTypes.id, input.scrapTypeId)).limit(1)
    if (!type) throw new AppError('Scrap type not found', 404)
    await scrapOnHand(tx as Tx, type.id, true)
    const note = `${label}: kept as our scrap${input.debitVendor ? ' (vendor to be debited)' : ' (loss borne by us)'}${input.notes ? ` — ${input.notes}` : ''}`
    const ledger = await recordScrap(tx as Tx, {
      scrapTypeId: type.id, txnType: 'PRODUCED', source: 'REJECTION', qtyKg: input.qtyKg, itemId, pieces: input.kind === 'ITEM' ? input.qty : null, notes: note, userId,
    })
    const [row] = await tx.insert(rejectScraps).values({
      grItemId, receiptLineId: input.kind === 'ITEM' ? input.lineId : null, qty: String(input.qty), qtyKg: String(round3(input.qtyKg)),
      scrapTypeId: type.id, scrapLedgerId: ledger.id, debitVendor: input.debitVendor, notes: input.notes ?? null, createdBy: userId,
    }).returning({ id: rejectScraps.id })
    await auditInTx(tx, {
      userId, action: 'REJECT_KEPT_AS_SCRAP', entityType: input.kind === 'MATERIAL' ? 'gr_item' : 'item_receipt_line', entityId: input.lineId,
      newValues: { qty: input.qty, qtyKg: input.qtyKg, scrapType: type.name, debitVendor: input.debitVendor },
    })
    return { id: row.id, label, qty: input.qty, qtyKg: round3(input.qtyKg), debitVendor: input.debitVendor, vendorId, grItemId }
  })
}

export const rejectScrapController = {
  /** POST /stores/rejected-stock/keep-as-scrap — case 1: keep bought goods rejected at receipt as our scrap */
  keep: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const r = await keepRejectAsScrap(req.body as KeepRejectAsScrap, req.user?.userId ?? null)
      success(res, r, `${r.qty} of ${r.label} kept as scrap (${r.qtyKg} kg)`)
    } catch (err) { next(err) }
  },
}
