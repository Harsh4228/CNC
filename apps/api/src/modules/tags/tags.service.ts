// Tags (lot and batch tags printed on A4): the data behind each tag, found from the item → its lots → the batches
// that were made from a lot. Nothing is stored here: a tag is read from the item, the lot and the batch.
//   - items with stock lots (item_lots) → the item's lots → the batches (work orders) that drew from a lot
//     (item_issues) → one batch with everything its five tags show.
import { and, asc, desc, eq, ilike, or, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  items, itemLots, itemIssues, itemReceipts, workOrders, salesOrders, vendors, drawings, drawingRevisions,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { qualityLetterhead } from '@/modules/quality/letterhead'

const LIMIT = 200
const num = (v: string | null | undefined) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))

/** What the tags of one item show: product, grade, stock size, drawing */
async function itemFacts(itemId: string) {
  const [item] = await db.select({
    id: items.id, code: items.code, name: items.name, materialGrade: items.materialSpec, stockSizeMm: items.stockSizeMm,
    drawingNo: items.drawingNo, customer: vendors.name,
  }).from(items).leftJoin(vendors, eq(items.customerId, vendors.id)).where(eq(items.id, itemId)).limit(1)
  if (!item) throw new AppError('Item not found', 404)
  // The finish drawing's current revision (casting and 3D model drawings are not shown on a tag)
  const [rev] = await db.select({ drawingNo: drawings.drawingNo, revision: drawingRevisions.revision })
    .from(drawingRevisions).innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
    .where(and(eq(drawings.itemId, itemId), eq(drawingRevisions.isCurrent, true), eq(drawings.drawingType, 'PART')))
    .orderBy(desc(drawings.isPrimary)).limit(1)
  return {
    id: item.id, code: item.code, name: item.name, materialGrade: item.materialGrade ?? null,
    idSize: num(item.stockSizeMm), drawingNo: rev?.drawingNo ?? item.drawingNo ?? null, revision: rev?.revision ?? null,
    customer: item.customer ?? null,
  }
}

/** Items that have stock lots, with how many lots and how much is left */
export async function listItems(search?: string) {
  const term = search ? `%${search}%` : null
  const rows = await db.select({
    id: items.id, code: items.code, name: items.name, drawingNo: items.drawingNo,
    lotCount: sql<number>`count(${itemLots.id})::int`,
    qtyAvailable: sql<string>`coalesce(sum(${itemLots.qtyAvailable}), 0)`,
  }).from(items).innerJoin(itemLots, eq(itemLots.itemId, items.id))
    .where(term ? or(ilike(items.code, term), ilike(items.name, term), ilike(items.drawingNo, term)) : undefined)
    .groupBy(items.id).orderBy(asc(items.name)).limit(LIMIT)
  return rows.map(r => ({ ...r, qtyAvailable: Number(r.qtyAvailable) }))
}

/** One item with all its lots (the raw material tag is printed per lot) */
export async function itemLotsOf(itemId: string) {
  const item = await itemFacts(itemId)
  const lots = await db.select({
    id: itemLots.id, lotNo: itemLots.lotNo, qtyReceived: itemLots.qtyReceived, qtyAvailable: itemLots.qtyAvailable,
    status: itemLots.status, supplierLotNo: itemLots.supplierLotNo, ownerType: itemLots.ownerType,
    receivedOn: itemReceipts.challanDate, challanNo: itemReceipts.challanNo,
    batchCount: sql<number>`(select count(distinct ${itemIssues.woId}) from ${itemIssues} where ${itemIssues.lotId} = ${itemLots.id})::int`,
  }).from(itemLots).innerJoin(itemReceipts, eq(itemLots.receiptId, itemReceipts.id))
    .where(eq(itemLots.itemId, itemId)).orderBy(desc(itemReceipts.challanDate), desc(itemLots.lotNo)).limit(LIMIT)
  return {
    company: await qualityLetterhead(), item,
    lots: lots.map(l => ({ ...l, qtyReceived: Number(l.qtyReceived), qtyAvailable: Number(l.qtyAvailable) })),
  }
}

const batchColumns = {
  id: workOrders.id, woNo: workOrders.woNo, qty: workOrders.qty, qtyCompleted: workOrders.qtyCompleted, qtyRejected: workOrders.qtyRejected,
  status: workOrders.status, dueDate: workOrders.dueDate, poNo: salesOrders.customerPoNo,
}
const batchOut = (b: { qty: string; qtyCompleted: string; qtyRejected: string } & Record<string, unknown>) =>
  ({ ...b, qty: Number(b.qty), qtyCompleted: Number(b.qtyCompleted), qtyRejected: Number(b.qtyRejected) })

/** One lot with the batches that drew from it */
export async function lotWithBatches(lotId: string) {
  const [lot] = await db.select({
    id: itemLots.id, lotNo: itemLots.lotNo, itemId: itemLots.itemId, qtyReceived: itemLots.qtyReceived, qtyAvailable: itemLots.qtyAvailable,
    status: itemLots.status, supplierLotNo: itemLots.supplierLotNo, receivedOn: itemReceipts.challanDate, challanNo: itemReceipts.challanNo,
  }).from(itemLots).innerJoin(itemReceipts, eq(itemLots.receiptId, itemReceipts.id)).where(eq(itemLots.id, lotId)).limit(1)
  if (!lot) throw new AppError('Lot not found', 404)
  const batches = await db.select({ ...batchColumns, issuedQty: sql<string>`sum(${itemIssues.qty})` })
    .from(itemIssues).innerJoin(workOrders, eq(itemIssues.woId, workOrders.id))
    .leftJoin(salesOrders, eq(workOrders.soId, salesOrders.id))
    .where(eq(itemIssues.lotId, lotId)).groupBy(workOrders.id, salesOrders.customerPoNo).orderBy(desc(workOrders.createdAt)).limit(LIMIT)
  return {
    company: await qualityLetterhead(), item: await itemFacts(lot.itemId),
    lot: { ...lot, qtyReceived: Number(lot.qtyReceived), qtyAvailable: Number(lot.qtyAvailable) },
    batches: batches.map(b => ({ ...batchOut(b), issuedQty: Number(b.issuedQty) })),
  }
}

/** Batches to pick from on the Tags page (the six tags of any batch on one sheet) */
export async function listBatches(search?: string) {
  const term = search ? `%${search}%` : null
  const rows = await db.select({ ...batchColumns, itemCode: items.code, itemName: items.name })
    .from(workOrders).innerJoin(items, eq(workOrders.itemId, items.id)).leftJoin(salesOrders, eq(workOrders.soId, salesOrders.id))
    .where(term ? or(ilike(workOrders.woNo, term), ilike(items.code, term), ilike(items.name, term)) : undefined)
    .orderBy(desc(workOrders.createdAt)).limit(LIMIT)
  return rows.map(batchOut)
}

/** Everything the five batch tags show, and the raw material tag of the lot the batch drew from (the first one) */
export async function batchTagData(woId: string) {
  const [wo] = await db.select({ ...batchColumns, itemId: workOrders.itemId }).from(workOrders)
    .leftJoin(salesOrders, eq(workOrders.soId, salesOrders.id)).where(eq(workOrders.id, woId)).limit(1)
  if (!wo) throw new AppError('Batch not found', 404)
  const [issued] = await db.select({ lotId: itemIssues.lotId, lotNo: itemLots.lotNo, qtyReceived: itemLots.qtyReceived })
    .from(itemIssues).innerJoin(itemLots, eq(itemIssues.lotId, itemLots.id)).where(eq(itemIssues.woId, woId))
    .orderBy(asc(itemIssues.issuedAt)).limit(1)
  const { itemId, ...batch } = wo
  return {
    company: await qualityLetterhead(), item: await itemFacts(itemId), batch: batchOut(batch),
    lot: issued ? { id: issued.lotId, lotNo: issued.lotNo, qtyReceived: Number(issued.qtyReceived) } : null,
  }
}
