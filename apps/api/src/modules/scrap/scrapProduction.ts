// When a batch completes, its scrap enters the scrap inventory — once. Machining scrap comes from the good pieces
// (input − finish weight), rejection scrap from the rejected ones (their whole input weight). The scrap type comes from the
// item's raw material. Anything that cannot be worked out (no weights, no material, no scrap type) is skipped and said so in
// the result, never guessed: the batch must complete either way.
import { and, eq, sql } from 'drizzle-orm'
import { customerFaultSql } from '@/modules/production/customerFault'
import { db } from '@/config/database'
import { workOrders, items, materials, scrapLedger, scrapTypes, productionPieces, productionLots, itemBom } from '@/db/schema'
import { recordScrap, scrapOnHand, type Tx } from './scrapLedger'
import { scrapPerPiece, scrapForWorkOrder } from './scrap.rules'

export type ScrapBooking =
  | { booked: true; machiningKg: number; rejectionKg: number; scrapTypeId: string }
  | { booked: false; reason: string }

/** The raw material of an item: the one picked on it, else its first BOM raw material in kg. */
const rawMaterialOf = async (tx: Tx, itemId: string, rawMaterialId: string | null) => {
  if (rawMaterialId) return rawMaterialId
  const [bom] = await tx.select({ materialId: itemBom.materialId }).from(itemBom)
    .innerJoin(materials, eq(itemBom.materialId, materials.id))
    .where(and(eq(itemBom.itemId, itemId), eq(materials.materialType, 'RAW_MATERIAL'), sql`upper(${materials.unit}) in ('KG', 'KGS')`))
    .limit(1)
  return bom?.materialId ?? null
}

export const bookScrapForCompletedWorkOrder = async (tx: Tx, woId: string, userId: string | null): Promise<ScrapBooking> => {
  const [wo] = await tx
    .select({
      id: workOrders.id, soId: workOrders.soId, itemId: workOrders.itemId, itemCode: items.code,
      inputKg: items.stockWeightKg, finishKg: items.weightKg, rawMaterialId: items.rawMaterialId, itemType: items.itemType,
    })
    .from(workOrders).innerJoin(items, eq(workOrders.itemId, items.id)).where(eq(workOrders.id, woId)).limit(1)
  if (!wo) return { booked: false, reason: 'batch not found' }

  // Already booked for this batch (completion can be recomputed more than once)
  const [done] = await tx.select({ id: scrapLedger.id }).from(scrapLedger)
    .where(and(eq(scrapLedger.woId, woId), eq(scrapLedger.txnType, 'PRODUCED'))).limit(1)
  if (done) return { booked: false, reason: 'already booked' }

  const per = scrapPerPiece(Number(wo.inputKg), Number(wo.finishKg))
  if (!per) return { booked: false, reason: `${wo.itemCode} has no input and finish weight` }

  const materialId = await rawMaterialOf(tx, wo.itemId, wo.rawMaterialId)
  if (!materialId) return { booked: false, reason: `${wo.itemCode} has no raw material` }
  const [mat] = await tx.select({ code: materials.code, scrapTypeId: materials.scrapTypeId }).from(materials).where(eq(materials.id, materialId)).limit(1)
  if (!mat?.scrapTypeId) return { booked: false, reason: `${mat?.code ?? 'the material'} has no scrap type` }

  const [pc] = await tx
    .select({
      good: sql<number>`count(*) filter (where ${productionPieces.status} = 'OK')::int`,
      // Not our scrap: rejected pieces sent back to the customer, and on a job-work item (the customer's material) the
      // pieces rejected for a material defect — they belong to the customer and go back to them
      rejected: sql<number>`count(*) filter (where ${productionPieces.status} in ('REJECTED', 'SCRAPPED') and ${productionPieces.returnId} is null
        and not (${wo.itemType === 'JOB_WORK'} and ${customerFaultSql(sql`${productionPieces.rejectReason}`)}))::int`,
    })
    .from(productionPieces).innerJoin(productionLots, eq(productionPieces.lotId, productionLots.id)).where(eq(productionLots.woId, woId))
  const { machiningKg, rejectionKg } = scrapForWorkOrder(per, Number(pc?.good ?? 0), Number(pc?.rejected ?? 0))
  if (machiningKg <= 0 && rejectionKg <= 0) return { booked: false, reason: 'nothing to book' }

  // Lock the type, then one ledger row per source (machining, rejection)
  await scrapOnHand(tx, mat.scrapTypeId, true)
  const base = { scrapTypeId: mat.scrapTypeId, txnType: 'PRODUCED' as const, woId, soId: wo.soId, itemId: wo.itemId, userId }
  if (machiningKg > 0) await recordScrap(tx, { ...base, source: 'MACHINING', qtyKg: machiningKg, pieces: Number(pc?.good ?? 0), notes: 'Machining scrap of good pieces' })
  if (rejectionKg > 0) await recordScrap(tx, { ...base, source: 'REJECTION', qtyKg: rejectionKg, pieces: Number(pc?.rejected ?? 0), notes: 'Rejected pieces, full input weight' })
  return { booked: true, machiningKg, rejectionKg, scrapTypeId: mat.scrapTypeId }
}

/**
 * Finished pieces scrapped after they came back from a customer: they weigh their FINISH weight (they were machined),
 * booked as rejection scrap of the item's raw-material scrap type. No batch is linked: the batch's own
 * scrap was booked when it completed (one PRODUCED row per batch and source).
 */
export const bookReturnedScrap = async (tx: Tx, r: { itemId: string; soId: string | null; pieces: number; userId: string | null; notes: string }):
  Promise<{ booked: true; ledgerId: string; kg: number } | { booked: false; reason: string }> => {
  const [item] = await tx.select({ code: items.code, finishKg: items.weightKg, rawMaterialId: items.rawMaterialId })
    .from(items).where(eq(items.id, r.itemId)).limit(1)
  if (!item) return { booked: false, reason: 'item not found' }
  const finishKg = Number(item.finishKg)
  if (!(finishKg > 0)) return { booked: false, reason: `${item.code} has no finish weight` }
  const materialId = await rawMaterialOf(tx, r.itemId, item.rawMaterialId)
  if (!materialId) return { booked: false, reason: `${item.code} has no raw material` }
  const [mat] = await tx.select({ code: materials.code, scrapTypeId: materials.scrapTypeId }).from(materials).where(eq(materials.id, materialId)).limit(1)
  if (!mat?.scrapTypeId) return { booked: false, reason: `${mat?.code ?? 'the material'} has no scrap type` }
  const kg = Math.round(finishKg * r.pieces * 1000) / 1000
  await scrapOnHand(tx, mat.scrapTypeId, true)
  const row = await recordScrap(tx, {
    scrapTypeId: mat.scrapTypeId, txnType: 'PRODUCED', source: 'REJECTION', qtyKg: kg, soId: r.soId, itemId: r.itemId,
    pieces: r.pieces, notes: r.notes, userId: r.userId,
  })
  return { booked: true, ledgerId: row.id, kg }
}

export { scrapTypes }
