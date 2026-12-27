// Tags (lot and batch tags printed on A4): the data behind each tag, found from the item → its lots → the batches
// that were made from a lot. Nothing is stored here: a tag is read from the item, the lot and the batch.
//   - items with stock lots (item_lots) → the item's lots → the batches (work orders) that drew from a lot
//     (item_issues) → one batch with everything its five tags show.
import { and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  items, itemLots, itemIssues, itemReceipts, workOrders, salesOrders, soItems, vendors, drawings, drawingRevisions,
  jobCards, operations, machines, employees, pieceLogs, pieceRejectLog, rejectReasons, productionPieces, productionLots, ncr,
  customerReturns, customerReturnItems, dispatchItems, finishedGoods,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { qualityLetterhead } from '@/modules/quality/letterhead'

const LIMIT = 200
const num = (v: string | null | undefined) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))

/** What the tags of one item show: product, grade, stock size, drawing */
async function itemFacts(itemId: string) {
  const [item] = await db.select({
    id: items.id, code: items.code, name: items.name, materialGrade: items.materialSpec, stockSizeMm: items.stockSizeMm,
    drawingNo: items.drawingNo, customerPartNo: items.customerPartNo, customer: vendors.name,
  }).from(items).leftJoin(vendors, eq(items.customerId, vendors.id)).where(eq(items.id, itemId)).limit(1)
  if (!item) throw new AppError('Item not found', 404)
  // The finish drawing's current revision (casting and 3D model drawings are not shown on a tag)
  const [rev] = await db.select({ drawingNo: drawings.drawingNo, revision: drawingRevisions.revision })
    .from(drawingRevisions).innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
    .where(and(eq(drawings.itemId, itemId), eq(drawingRevisions.isCurrent, true), eq(drawings.drawingType, 'PART')))
    .orderBy(desc(drawings.isPrimary)).limit(1)
  return {
    id: item.id, code: item.code, name: item.name, customerPartNo: item.customerPartNo ?? null, materialGrade: item.materialGrade ?? null,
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
/** The quantity the customer's order line asks for (the PO quantity) */
const orderQtyOf = sql<string | null>`(select ${soItems.qty} from ${soItems} where ${soItems.id} = ${workOrders.soItemId})`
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

const sumByReason = (rows: { reason: string | null; qty: number }[]) => {
  const m = new Map<string, number>()
  for (const r of rows) {
    const k = (r.reason ?? '').trim() || 'Reason not stated'
    m.set(k, (m.get(k) ?? 0) + r.qty)
  }
  return [...m].map(([reason, qty]) => ({ reason, qty }))
}

/**
 * What went wrong with the batch, from where the shop records it: pieces marked rejected / reworked in the batch's
 * lots, else the operators' reject log (with Master → Reject reasons), else the quality NCRs; and what a customer
 * sent back after dispatch (Dispatch → Customer returns). One source for a quantity, so nothing counts twice.
 */
async function batchQuality(woId: string) {
  const pieceRows = await db.select({
    status: productionPieces.status, reason: productionPieces.rejectReason, n: sql<number>`count(*)::int`,
  }).from(productionPieces).innerJoin(productionLots, eq(productionPieces.lotId, productionLots.id))
    .where(and(eq(productionLots.woId, woId), inArray(productionPieces.status, ['REJECTED', 'SCRAPPED', 'REWORK'])))
    .groupBy(productionPieces.status, productionPieces.rejectReason)
  const logRows = await db.select({ reason: rejectReasons.description, qty: pieceRejectLog.qty })
    .from(pieceRejectLog).innerJoin(pieceLogs, eq(pieceRejectLog.pieceLogId, pieceLogs.id))
    .innerJoin(jobCards, eq(pieceLogs.jobCardId, jobCards.id)).leftJoin(rejectReasons, eq(pieceRejectLog.rejectReasonId, rejectReasons.id))
    .where(eq(jobCards.woId, woId))
  const ncrRows = await db.select({ ncrNo: ncr.ncrNo, qty: ncr.qty, disposition: ncr.disposition, reason: rejectReasons.description, text: ncr.description })
    .from(ncr).innerJoin(jobCards, eq(ncr.jobCardId, jobCards.id)).leftJoin(rejectReasons, eq(ncr.rejectReasonId, rejectReasons.id))
    .where(eq(jobCards.woId, woId))
  const returns = await db.select({
    returnNo: customerReturns.returnNo, customerRef: customerReturns.customerRef, reason: customerReturnItems.reason,
    received: customerReturnItems.qtyReceived, scrap: customerReturnItems.scrapQty, rework: customerReturnItems.reworkQty,
  }).from(customerReturnItems).innerJoin(customerReturns, eq(customerReturnItems.returnId, customerReturns.id))
    .innerJoin(dispatchItems, eq(customerReturnItems.dispatchItemId, dispatchItems.id))
    .innerJoin(finishedGoods, eq(dispatchItems.finishedGoodsId, finishedGoods.id)).where(eq(finishedGoods.woId, woId))

  const pieces = (statuses: string[]) => pieceRows.filter(r => statuses.includes(r.status)).map(r => ({ reason: r.reason, qty: r.n }))
  const asReasonRows = (rows: { reason: string | null; text: string | null; qty: string }[]) =>
    rows.map(r => ({ reason: r.reason || r.text, qty: Number(r.qty) }))
  const pick = (...sources: { reason: string | null; qty: number }[][]) => sumByReason(sources.find(s => s.length) ?? [])

  const rejection = pick(
    pieces(['REJECTED', 'SCRAPPED']),
    logRows.map(r => ({ reason: r.reason, qty: Number(r.qty) })),
    asReasonRows(ncrRows.filter(r => r.disposition !== 'REWORK')),
  )
  const rework = pick(pieces(['REWORK']), asReasonRows(ncrRows.filter(r => r.disposition === 'REWORK')))
  return {
    rejection, rework,
    ncrNos: [...new Set(ncrRows.map(r => r.ncrNo))],
    returns: returns.map(r => ({
      returnNo: r.returnNo, customerRef: r.customerRef, reason: r.reason, received: Number(r.received),
      scrap: Number(r.scrap ?? 0), rework: Number(r.rework ?? 0),
    })),
  }
}

/**
 * Where the batch is on the shop floor, from its job cards in routing order: the last operation with good pieces
 * (what the finish tag says was done, on which machine, by whom, how many) and the one before / after it
 * (the in-process tag's Previous and Next process).
 */
async function batchProcess(woId: string) {
  const cards = await db.select({
    sequence: jobCards.sequence, operation: operations.name, goodQty: jobCards.goodQty, status: jobCards.status,
    machine: machines.name, operator: employees.name,
  }).from(jobCards).innerJoin(operations, eq(jobCards.operationId, operations.id))
    .leftJoin(machines, eq(jobCards.machineId, machines.id)).leftJoin(employees, eq(jobCards.operatorId, employees.id))
    .where(eq(jobCards.woId, woId)).orderBy(asc(jobCards.sequence))
  const doneAt = cards.reduce((at, c, i) => (Number(c.goodQty) > 0 || c.status === 'COMPLETED' ? i : at), -1)
  const last = doneAt >= 0 ? cards[doneAt] : null
  return {
    operation: last?.operation ?? null, machine: last?.machine ?? null, operator: last?.operator ?? null,
    finishedQty: last ? Number(last.goodQty) : null,
    previous: last?.operation ?? null, next: cards[doneAt + 1]?.operation ?? null,
  }
}

/** Everything the five batch tags show, and the raw material tag of the lot the batch drew from (the first one) */
export async function batchTagData(woId: string) {
  const [wo] = await db.select({ ...batchColumns, orderQty: orderQtyOf, drawingRev: sql<string | null>`(select ${soItems.drawingRev} from ${soItems} where ${soItems.id} = ${workOrders.soItemId})`, itemId: workOrders.itemId })
    .from(workOrders).leftJoin(salesOrders, eq(workOrders.soId, salesOrders.id)).where(eq(workOrders.id, woId)).limit(1)
  if (!wo) throw new AppError('Batch not found', 404)
  const [issued] = await db.select({ lotId: itemIssues.lotId, lotNo: itemLots.lotNo, qtyReceived: itemLots.qtyReceived, heatNo: itemLots.supplierLotNo })
    .from(itemIssues).innerJoin(itemLots, eq(itemIssues.lotId, itemLots.id)).where(eq(itemIssues.woId, woId))
    .orderBy(asc(itemIssues.issuedAt)).limit(1)
  const { itemId, orderQty, drawingRev, ...batch } = wo
  const item = await itemFacts(itemId)
  return {
    company: await qualityLetterhead(), item: { ...item, revision: drawingRev || item.revision },
    batch: { ...batchOut(batch), orderQty: num(orderQty) ?? Number(batch.qty) },
    lot: issued ? { id: issued.lotId, lotNo: issued.lotNo, qtyReceived: Number(issued.qtyReceived), heatNo: issued.heatNo ?? null } : null,
    quality: await batchQuality(woId),
    process: await batchProcess(woId),
  }
}
