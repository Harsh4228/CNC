// Customer's material sent back to the customer on a return challan (GST rule 55). Two sources:
//
// - A work order (the customer stops the batch part-way and takes the pieces as they are). Pieces are grouped by
//   the stage they reached: not started, done up to an operation, finished but not in finished goods, in finished
//   goods. Pieces in process, at a vendor or in rework must be recorded / received first.
//     · Unfinished pieces become RETURNED (out of production); their work still queued is removed, and a task with
//       nothing left closes. The work order completes on its own once no piece is open.
//     · Finished pieces stay OK (they were made): they leave through a finished goods entry with status RETURNED,
//       so "ready to move" and "in finished goods" stay right.
//     · Rejected pieces of a job-work item (the customer's material) can go back too: material defects (reject reason
//       MATERIAL — the customer's fault) and our machining rejects. They stay rejected and carry the return; they are
//       not our scrap (the work order's rejection scrap is corrected if it was already booked).
// - A store lot of the customer's own stock, never issued: the lot goes down and the item ledger gets a RETURN.
// - Pieces rejected on arrival (inward line): they never entered stock; the challan only sends them back.
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  finishedGoods, itemLots, itemReceipts, items, jobCards, lotTasks, materialReturnLines, materialReturns, operations,
  pieceOperations, productionLots, productionPieces, salesOrders, workOrders, vendors, itemReceiptLines, scrapLedger,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { generateNumber } from '@/utils/numberSequence'
import { assertWholeQty } from '@/utils/units'
import { recordItemMovement } from '@/modules/stores/itemStockLedger'
import { recordScrap } from '@/modules/scrap/scrapLedger'
import { scrapForWorkOrder, scrapPerPiece } from '@/modules/scrap/scrap.rules'
import type { Db } from '@/modules/engineering/drawingLinks'
import { announce, cancelIfEmpty, closeTaskActivity, finishedGoodsRoom, lockWorkOrder, recomputeWorkOrder, refreshMachine, workOrderMode } from './taskEngine'
import { valuePerPiece } from './jobWork'
import { billReturnTx } from '@/modules/dispatch/jobWorkBilling'

const NO_WO = '00000000-0000-0000-0000-000000000000'
const RETURNABLE_WO = ['RELEASED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CLOSED']
/** A reject reason that means the customer's material was bad (operator panel reason MATERIAL) */
export const MATERIAL_DEFECT_SQL = sql`upper(coalesce(${productionPieces.rejectReason}, '')) like 'MATERIAL%'`
/** Piece work going on: the piece cannot leave until it is recorded / received */
const BUSY_OPS = ['IN_PROCESS', 'AT_VENDOR', 'REWORK']

export interface ReturnStage {
  /** NOT_STARTED · AFTER:<job card id> · FINISHED (OK at the last operation, not in finished goods) · FG (in finished goods)
   *  · REJECTED_MATERIAL (rejected for a material defect) · REJECTED_OTHER (our machining rejects) — job-work items only */
  key: string
  label: string
  jobCardId: string | null
  qty: number
}

export interface ReturnHeader {
  returnNo?: string | null
  returnDate?: Date | null
  customerId?: string | null
  reason: string
  vehicleNo?: string | null
  transporter?: string | null
  /** E-way bill: transporter's GSTIN / TRANSIN, LR, road distance */
  transporterId?: string | null
  lrNo?: string | null
  distanceKm?: number | null
  /** Printed on the challan: Transport Name, Loading Name, Time */
  transportName?: string | null
  loadingName?: string | null
  loadingTime?: string | null
  notes?: string | null
}
const transportOf = (h: ReturnHeader) => ({
  vehicleNo: h.vehicleNo ?? null, transporter: h.transporter ?? null, transporterId: h.transporterId ?? null, lrNo: h.lrNo ?? null, distanceKm: h.distanceKm ?? null,
  transportName: h.transportName ?? null, loadingName: h.loadingName ?? null, loadingTime: h.loadingTime ?? null,
})

/** Unfinished pieces of the work order with the stage each reached; busy ones counted apart. */
const unfinishedPieces = async (tx: Db, woId: string) => {
  const cards = await tx.select({ id: jobCards.id, sequence: jobCards.sequence, jcNo: jobCards.jcNo, name: operations.name })
    .from(jobCards).leftJoin(operations, eq(jobCards.operationId, operations.id))
    .where(and(eq(jobCards.woId, woId), sql`${jobCards.skippedAt} is null`)).orderBy(asc(jobCards.sequence))
  const pieces = await tx.select({ id: productionPieces.id, pieceNo: productionPieces.pieceNo, status: productionPieces.status })
    .from(productionPieces).innerJoin(productionLots, eq(productionPieces.lotId, productionLots.id))
    .where(and(eq(productionLots.woId, woId), inArray(productionPieces.status, ['IN_PROCESS', 'REWORK'])))
    .orderBy(asc(productionLots.createdAt), asc(productionPieces.pieceNo))
  const ops = pieces.length
    ? await tx.select({ pieceId: pieceOperations.pieceId, jobCardId: pieceOperations.jobCardId, status: pieceOperations.status })
      .from(pieceOperations).where(inArray(pieceOperations.pieceId, pieces.map(p => p.id)))
    : []
  const seqOf = new Map(cards.map(c => [c.id, c.sequence]))
  let busy = 0
  const byStage = new Map<string, string[]>()
  for (const p of pieces) {
    const mine = ops.filter(o => o.pieceId === p.id)
    if (p.status === 'REWORK' || mine.some(o => BUSY_OPS.includes(o.status))) { busy++; continue }
    let last: string | null = null
    for (const o of mine) {
      if (o.status !== 'OK' || !seqOf.has(o.jobCardId)) continue
      if (!last || seqOf.get(o.jobCardId)! > seqOf.get(last)!) last = o.jobCardId
    }
    const key = last ? `AFTER:${last}` : 'NOT_STARTED'
    byStage.set(key, [...(byStage.get(key) ?? []), p.id])
  }
  return { cards, busy, byStage }
}

/** Rejected pieces of the work order not sent back yet: material defects and the rest */
const rejectedPieces = async (tx: Db, woId: string) => {
  const rows = await tx.select({ id: productionPieces.id, material: sql<boolean>`${MATERIAL_DEFECT_SQL}` })
    .from(productionPieces).innerJoin(productionLots, eq(productionPieces.lotId, productionLots.id))
    .where(and(eq(productionLots.woId, woId), inArray(productionPieces.status, ['REJECTED', 'SCRAPPED']), sql`${productionPieces.returnId} is null`))
    .orderBy(asc(productionLots.createdAt), asc(productionPieces.pieceNo))
  return { material: rows.filter(r => r.material).map(r => r.id), other: rows.filter(r => !r.material).map(r => r.id) }
}

/** What can go back to the customer from this work order, stage by stage. */
export const workOrderReturnStages = async (woId: string, tx: Db = db) => {
  const [wo] = await tx.select({ id: workOrders.id, woNo: workOrders.woNo, status: workOrders.status, itemId: workOrders.itemId, unit: items.unit, itemCode: items.code, itemName: items.name, itemType: items.itemType })
    .from(workOrders).innerJoin(items, eq(workOrders.itemId, items.id)).where(eq(workOrders.id, woId)).limit(1)
  if (!wo) throw new AppError('Work order not found', 404)
  const { cards, busy, byStage } = await unfinishedPieces(tx, woId)
  const room = await finishedGoodsRoom(tx, woId)
  const [fg] = await tx.select({ qty: sql<string>`coalesce(sum(${finishedGoods.qty}), 0)` }).from(finishedGoods)
    .where(and(eq(finishedGoods.woId, woId), eq(finishedGoods.status, 'AVAILABLE')))
  const stages: ReturnStage[] = []
  const notStarted = byStage.get('NOT_STARTED')?.length ?? 0
  if (notStarted) stages.push({ key: 'NOT_STARTED', label: 'Not started (as received)', jobCardId: null, qty: notStarted })
  for (const c of cards) {
    const n = byStage.get(`AFTER:${c.id}`)?.length ?? 0
    if (n) stages.push({ key: `AFTER:${c.id}`, label: `Done up to Op ${c.sequence} · ${c.name ?? c.jcNo}`, jobCardId: c.id, qty: n })
  }
  if (room.available) stages.push({ key: 'FINISHED', label: 'Finished (not moved to finished goods)', jobCardId: room.lastJobCardId, qty: room.available })
  const inFg = Math.round(Number(fg?.qty ?? 0))
  if (inFg) stages.push({ key: 'FG', label: 'From finished goods', jobCardId: room.lastJobCardId, qty: inFg })
  // Rejected pieces are the customer's material too (job work): they can go back with the rest
  if (wo.itemType === 'JOB_WORK') {
    const rej = await rejectedPieces(tx, woId)
    if (rej.material.length) stages.push({ key: 'REJECTED_MATERIAL', label: 'Rejected — material defect (your material)', jobCardId: null, qty: rej.material.length })
    if (rej.other.length) stages.push({ key: 'REJECTED_OTHER', label: 'Rejected in machining', jobCardId: null, qty: rej.other.length })
  }
  const [returned] = await tx.select({ qty: sql<string>`coalesce(sum(${materialReturns.qty}), 0)` }).from(materialReturns).where(eq(materialReturns.woId, woId))
  return {
    woId, woNo: wo.woNo, status: wo.status, itemCode: wo.itemCode, itemName: wo.itemName, unit: wo.unit, itemType: wo.itemType,
    /** Our own material: the pieces are sold (tax invoice in the same step); the customer's: they go back on a challan */
    ownGoods: wo.itemType !== 'JOB_WORK',
    returnable: RETURNABLE_WO.includes(wo.status) && (await workOrderMode(woId, tx)) === 'tasks',
    stages, busy, alreadyReturned: Number(returned?.qty ?? 0),
    customer: await customerOfWorkOrder(tx, woId),
  }
}

/** The customer whose material it is: the sales order's, else the owner of the lots issued to it, else the item's. */
const customerOfWorkOrder = async (tx: Db, woId: string) => {
  const [r] = await tx.execute(sql`
    select coalesce(
      (select so.customer_id from work_orders w join sales_orders so on so.id = w.so_id where w.id = ${woId}),
      (select l.customer_id from item_issues ii join item_lots l on l.id = ii.lot_id where ii.wo_id = ${woId} and l.owner_type = 'CUSTOMER' and l.customer_id is not null limit 1),
      (select i.customer_id from work_orders w join items i on i.id = w.item_id where w.id = ${woId})
    ) as id`) as unknown as { id: string | null }[]
  if (!r?.id) return null
  const [v] = await tx.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.id, r.id)).limit(1)
  return v ?? null
}

const returnNumber = async (tx: Db, typed?: string | null) => {
  const no = typed?.trim()
  if (no) {
    const [used] = await tx.select({ id: materialReturns.id }).from(materialReturns).where(eq(materialReturns.returnNo, no)).limit(1)
    if (used) throw new AppError(`Challan no. ${no} is already used — leave it blank to get the next number`, 409)
    return no
  }
  return generateNumber('MATERIAL_RETURN', tx)
}

/** A task whose pieces all left: cancelled if it never started, else done */
const closeEmptiedTasks = async (tx: Db, taskIds: string[]) => {
  for (const id of new Set(taskIds)) {
    const [task] = await tx.select().from(lotTasks).where(eq(lotTasks.id, id)).for('update')
    if (!task || task.status === 'DONE' || task.status === 'CANCELLED') continue
    if (await cancelIfEmpty(tx, task)) continue
    const [{ open }] = await tx.select({
      open: sql<number>`count(*) FILTER (WHERE ${pieceOperations.status} IN ('IN_PROCESS', 'AT_VENDOR', 'REWORK')
        OR (${pieceOperations.status} = 'QUEUED' AND ${productionPieces.status} NOT IN ('REJECTED', 'SCRAPPED', 'RETURNED')))::int`,
    }).from(pieceOperations).innerJoin(productionPieces, eq(pieceOperations.pieceId, productionPieces.id))
      .where(eq(pieceOperations.taskId, id))
    if (Number(open) > 0) continue
    const now = new Date()
    await tx.update(lotTasks).set({ status: task.startedAt ? 'DONE' : 'CANCELLED', completedAt: now, updatedAt: now }).where(eq(lotTasks.id, id))
    await closeTaskActivity(tx, id, 'STOP', now)
    await refreshMachine(tx, task.machineId)
  }
}

/**
 * The work order's rejection scrap after rejected pieces went back to the customer: if it was booked already
 * (work order completed), the pieces now returned come off it as an adjustment. In a savepoint — scrap already sold
 * cannot go below zero, and that must never stop the return.
 */
export const resyncRejectionScrap = async (tx: Db, woId: string, userId: string | null, note: string) => {
  const [booked] = await tx.select({ scrapTypeId: scrapLedger.scrapTypeId }).from(scrapLedger)
    .where(and(eq(scrapLedger.woId, woId), eq(scrapLedger.txnType, 'PRODUCED'), eq(scrapLedger.source, 'REJECTION'))).limit(1)
  if (!booked) return
  const [{ kg }] = await tx.select({ kg: sql<string>`coalesce(sum(${scrapLedger.qtyKg}), 0)` }).from(scrapLedger)
    .where(and(eq(scrapLedger.woId, woId), eq(scrapLedger.source, 'REJECTION')))
  const [wo] = await tx.select({ inputKg: items.stockWeightKg, finishKg: items.weightKg, itemId: items.id, itemType: items.itemType, soId: workOrders.soId })
    .from(workOrders).innerJoin(items, eq(workOrders.itemId, items.id)).where(eq(workOrders.id, woId)).limit(1)
  const per = scrapPerPiece(Number(wo?.inputKg), Number(wo?.finishKg))
  if (!wo || !per) return
  const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(productionPieces)
    .innerJoin(productionLots, eq(productionPieces.lotId, productionLots.id))
    .where(and(eq(productionLots.woId, woId), inArray(productionPieces.status, ['REJECTED', 'SCRAPPED']), sql`${productionPieces.returnId} is null`,
      wo.itemType === 'JOB_WORK' ? sql`not ${MATERIAL_DEFECT_SQL}` : undefined))
  const diff = Math.round((scrapForWorkOrder(per, 0, Number(n)).rejectionKg - Number(kg)) * 1000) / 1000
  if (diff >= -0.0005) return
  try {
    await tx.transaction(async (sp) => {
      await recordScrap(sp as never, { scrapTypeId: booked.scrapTypeId, txnType: 'ADJUSTMENT', source: 'REJECTION', qtyKg: diff, woId, soId: wo.soId, itemId: wo.itemId, userId, notes: note })
    })
  } catch (err) {
    console.error('[scrap] could not correct the rejection scrap of', woId, err)
  }
}

/** Pieces of a work order back to the customer: `lines` = how many from which stage. */
export async function returnFromWorkOrder(
  woId: string,
  input: ReturnHeader & { lines: { stage: string; qty: number }[]; rates?: { stage: string; unitPrice: number }[] | null },
  userId: string | null,
  opts: { canInvoice?: boolean } = {},
) {
  const result = await db.transaction(async (tx) => {
    const wo = await lockWorkOrder(tx, woId)
    if (!RETURNABLE_WO.includes(wo.status)) {
      throw new AppError(wo.status === 'PLANNED'
        ? `${wo.woNo} is not released — send the issued stock back to its lot (Stores → Stock), then return it from the lot`
        : `${wo.woNo} is ${wo.status.toLowerCase()} — nothing can be returned from it`, 409)
    }
    if ((await workOrderMode(woId, tx)) !== 'tasks') throw new AppError(`${wo.woNo} is an older work order without tasks — return its pieces by hand`, 409)
    const view = await workOrderReturnStages(woId, tx)
    const want = new Map<string, number>()
    for (const l of input.lines) if (l.qty > 0) want.set(l.stage, (want.get(l.stage) ?? 0) + l.qty)
    if (!want.size) throw new AppError('Enter how many pieces go back', 422)
    for (const [key, qty] of want) {
      const st = view.stages.find(s => s.key === key)
      if (!st) throw new AppError('No pieces are at that stage any more — refresh and check', 409)
      if (!Number.isInteger(qty) || qty > st.qty) throw new AppError(`${st.label}: only ${st.qty} pcs can go back`, 422)
    }
    const customerId = input.customerId ?? view.customer?.id ?? null
    if (!customerId) throw new AppError('Pick the customer the pieces go back to', 422)

    const total = [...want.values()].reduce((s, n) => s + n, 0)
    const returnNo = await returnNumber(tx, input.returnNo)
    const at = input.returnDate ?? new Date()
    const [ret] = await tx.insert(materialReturns).values({
      returnNo, returnDate: at, customerId, itemId: wo.itemId, woId, qty: String(total),
      valuePerPiece: (await valuePerPiece(tx, woId, wo.itemId)).toFixed(2),
      reason: input.reason, ...transportOf(input), notes: input.notes ?? null, createdBy: userId,
    }).returning({ id: materialReturns.id })

    // Unfinished pieces: RETURNED, their queued work removed
    const { byStage } = await unfinishedPieces(tx, woId)
    const picked: string[] = []
    for (const [key, qty] of want) if (key === 'NOT_STARTED' || key.startsWith('AFTER:')) picked.push(...(byStage.get(key) ?? []).slice(0, qty))
    if (picked.length) {
      await tx.update(productionPieces).set({ status: 'RETURNED', returnId: ret.id }).where(inArray(productionPieces.id, picked))
      const dropped = await tx.delete(pieceOperations)
        .where(and(inArray(pieceOperations.pieceId, picked), eq(pieceOperations.status, 'QUEUED')))
        .returning({ taskId: pieceOperations.taskId })
      await closeEmptiedTasks(tx, dropped.map(d => d.taskId).filter((t): t is string => !!t))
    }

    // Rejected pieces stay rejected and carry the return; they are no longer our scrap
    const rej = await rejectedPieces(tx, woId)
    const rejPicked = [...rej.material.slice(0, want.get('REJECTED_MATERIAL') ?? 0), ...rej.other.slice(0, want.get('REJECTED_OTHER') ?? 0)]
    if (rejPicked.length) {
      await tx.update(productionPieces).set({ returnId: ret.id }).where(inArray(productionPieces.id, rejPicked))
      await resyncRejectionScrap(tx, woId, userId, `Rejected pieces returned to the customer on ${returnNo}`)
    }

    // Finished pieces leave through finished goods, status RETURNED
    const fgQty = want.get('FG') ?? 0
    if (fgQty) {
      let left = fgQty
      const rows = await tx.select().from(finishedGoods)
        .where(and(eq(finishedGoods.woId, woId), eq(finishedGoods.status, 'AVAILABLE'))).orderBy(asc(finishedGoods.receivedAt)).for('update')
      for (const r of rows) {
        if (!left) break
        const take = Math.min(left, Number(r.qty))
        if (take === Number(r.qty)) await tx.update(finishedGoods).set({ status: 'RETURNED' }).where(eq(finishedGoods.id, r.id))
        else {
          await tx.update(finishedGoods).set({ qty: String(Number(r.qty) - take) }).where(eq(finishedGoods.id, r.id))
          const { id: _id, receivedAt: _at, ...rest } = r
          await tx.insert(finishedGoods).values({ ...rest, qty: String(take), status: 'RETURNED' })
        }
        left -= take
      }
    }
    const doneQty = want.get('FINISHED') ?? 0
    if (doneQty) {
      const room = await finishedGoodsRoom(tx, woId)
      let left = doneQty
      for (const lot of room.perLot) {
        if (!left) break
        const take = Math.min(left, lot.available)
        if (!take) continue
        await tx.insert(finishedGoods).values({ woId, jobCardId: room.lastJobCardId, itemId: wo.itemId, lotNo: lot.lotNo, qty: String(take), status: 'RETURNED' })
        left -= take
      }
    }

    await tx.insert(materialReturnLines).values([...want].map(([key, qty]) => {
      const st = view.stages.find(s => s.key === key)!
      return { returnId: ret.id, stage: st.label, jobCardId: st.jobCardId, qty: String(qty) }
    }))
    // Our own goods leaving is a sale: the tax invoice is made now, before they go (GST s.31), at the rate per stage
    let invoice: { id: string; invNo: string } | null = null
    const [it] = await tx.select({ itemType: items.itemType }).from(items).where(eq(items.id, wo.itemId)).limit(1)
    if (it?.itemType !== 'JOB_WORK') {
      if (!opts.canInvoice) throw new AppError('These are our own goods: they leave on a tax invoice — someone who can make invoices (Finance) must send them', 403)
      const rateOf = (key: string) => input.rates?.find(x => x.stage === key)?.unitPrice ?? 0
      const missing = [...want.keys()].filter(k => !(rateOf(k) > 0))
      if (missing.length) throw new AppError(`Give the rate per piece for: ${missing.map(k => view.stages.find(st => st.key === k)?.label ?? k).join(', ')} — our own goods are sold, not returned`, 422)
      invoice = await billReturnTx(tx, ret.id, {
        rates: [...want.keys()].map(k => ({ stage: view.stages.find(st => st.key === k)!.label, unitPrice: rateOf(k) })),
        invoiceDate: at, notes: `Goods sent as they are (work stopped) — challan ${returnNo}. ${input.reason}`,
      }, userId)
    }
    await recomputeWorkOrder(tx, woId)
    return { id: ret.id, returnNo, qty: total, woNo: wo.woNo, invoice }
  })
  announce('tasks-changed', { woId })
  return result
}

/** Customer's stock never issued, back to the customer from its store lot. */
export async function returnFromLot(lotId: string, input: ReturnHeader & { qty: number }, userId: string) {
  return db.transaction(async (tx) => {
    const [lot] = await tx.select({
      id: itemLots.id, lotNo: itemLots.lotNo, itemId: itemLots.itemId, ownerType: itemLots.ownerType, customerId: itemLots.customerId,
      qtyAvailable: itemLots.qtyAvailable, status: itemLots.status, unit: items.unit,
    }).from(itemLots).innerJoin(items, eq(itemLots.itemId, items.id)).where(eq(itemLots.id, lotId)).for('update', { of: itemLots }).limit(1)
    if (!lot) throw new AppError('Lot not found', 404)
    if (lot.ownerType !== 'CUSTOMER' || !lot.customerId) throw new AppError(`${lot.lotNo} is our own stock — it goes back to the supplier as a purchase return, not on a customer return challan`, 422)
    // A lot on hold can go back too (often the reason it is held)
    if (lot.status !== 'AVAILABLE' && lot.status !== 'QUARANTINE') throw new AppError(`Lot ${lot.lotNo} is ${lot.status.toLowerCase()}`, 409)
    assertWholeQty(lot.unit, input.qty, 'Return quantity')
    const have = Number(lot.qtyAvailable)
    if (input.qty <= 0 || input.qty > have + 1e-9) throw new AppError(`Only ${have} in ${lot.lotNo}`, 422)

    const returnNo = await returnNumber(tx, input.returnNo)
    const [ret] = await tx.insert(materialReturns).values({
      returnNo, returnDate: input.returnDate ?? new Date(), customerId: lot.customerId, itemId: lot.itemId, itemLotId: lot.id, qty: String(input.qty),
      valuePerPiece: (await valuePerPiece(tx, NO_WO, lot.itemId)).toFixed(2),
      reason: input.reason, ...transportOf(input), notes: input.notes ?? null, createdBy: userId,
    }).returning({ id: materialReturns.id })
    await tx.insert(materialReturnLines).values({ returnId: ret.id, stage: `Unworked, from store lot ${lot.lotNo}`, qty: String(input.qty) })
    const left = Math.round((have - input.qty) * 1000) / 1000
    await tx.update(itemLots).set({ qtyAvailable: String(left), ...(left === 0 ? { status: 'DEPLETED' as const } : {}) }).where(eq(itemLots.id, lot.id))
    await recordItemMovement(tx, {
      itemId: lot.itemId, lotId: lot.id, ownerType: lot.ownerType, customerId: lot.customerId, txnType: 'RETURN', qty: -input.qty,
      referenceType: 'MATERIAL_RETURN', referenceId: ret.id, referenceNo: returnNo, challanNo: returnNo, notes: input.reason, userId,
    })
    return { id: ret.id, returnNo, qty: input.qty, lotNo: lot.lotNo, balance: left }
  })
}

/** Rejected on arrival still to go back, per inward line: rejected − already sent back */
export const inwardRejectsPending = async (tx: Db, receiptLineId: string) => {
  const [l] = await tx.select({ rejected: itemReceiptLines.qtyRejected }).from(itemReceiptLines).where(eq(itemReceiptLines.id, receiptLineId)).limit(1)
  const [r] = await tx.select({ qty: sql<string>`coalesce(sum(${materialReturns.qty}), 0)` }).from(materialReturns).where(eq(materialReturns.receiptLineId, receiptLineId))
  return Math.max(0, Math.round((Number(l?.rejected ?? 0) - Number(r?.qty ?? 0)) * 1000) / 1000)
}

/** Pieces rejected when the customer's material arrived, back to the customer (they never entered stock). */
export async function returnInwardRejects(receiptLineId: string, input: ReturnHeader & { qty: number }, userId: string) {
  return db.transaction(async (tx) => {
    const [l] = await tx.select({
      id: itemReceiptLines.id, itemId: itemReceiptLines.itemId, reason: itemReceiptLines.rejectionReason, unit: items.unit,
      source: itemReceipts.source, customerId: itemReceipts.customerId, receiptNo: itemReceipts.receiptNo, challanNo: itemReceipts.challanNo,
    }).from(itemReceiptLines)
      .innerJoin(itemReceipts, eq(itemReceiptLines.receiptId, itemReceipts.id))
      .innerJoin(items, eq(itemReceiptLines.itemId, items.id))
      .where(eq(itemReceiptLines.id, receiptLineId)).for('update', { of: itemReceiptLines }).limit(1)
    if (!l) throw new AppError('Inward line not found', 404)
    if (l.source !== 'CUSTOMER' || !l.customerId) throw new AppError(`${l.receiptNo} came from a vendor — rejected goods go back to the vendor as a purchase return`, 422)
    assertWholeQty(l.unit, input.qty, 'Return quantity')
    const pending = await inwardRejectsPending(tx, receiptLineId)
    if (input.qty <= 0 || input.qty > pending + 1e-9) throw new AppError(pending ? `Only ${pending} rejected pieces of this line are still with us` : 'The rejected pieces of this line have already gone back', 422)
    const returnNo = await returnNumber(tx, input.returnNo)
    const [ret] = await tx.insert(materialReturns).values({
      returnNo, returnDate: input.returnDate ?? new Date(), customerId: l.customerId, itemId: l.itemId, receiptLineId, qty: String(input.qty),
      valuePerPiece: (await valuePerPiece(tx, NO_WO, l.itemId)).toFixed(2),
      reason: input.reason, ...transportOf(input), notes: input.notes ?? null, createdBy: userId,
    }).returning({ id: materialReturns.id })
    await tx.insert(materialReturnLines).values({ returnId: ret.id, stage: `Rejected on arrival${l.reason ? ` — ${l.reason}` : ''}`, qty: String(input.qty) })
    return { id: ret.id, returnNo, qty: input.qty, challanNo: l.challanNo, pending: Math.round((pending - input.qty) * 1000) / 1000 }
  })
}

const listColumns = {
  id: materialReturns.id, returnNo: materialReturns.returnNo, returnDate: materialReturns.returnDate, qty: materialReturns.qty,
  reason: materialReturns.reason, vehicleNo: materialReturns.vehicleNo, transporter: materialReturns.transporter, notes: materialReturns.notes,
  valuePerPiece: materialReturns.valuePerPiece, woId: materialReturns.woId, itemLotId: materialReturns.itemLotId,
  customerId: materialReturns.customerId, customerName: vendors.name, itemId: materialReturns.itemId, itemCode: items.code, itemName: items.name,
  unit: items.unit, hsnCode: items.hsnCode, itemType: items.itemType, woNo: workOrders.woNo, lotNo: itemLots.lotNo, createdAt: materialReturns.createdAt,
  receiptLineId: materialReturns.receiptLineId,
  /** Where it came from: a work order part-way, a store lot unworked, or rejected at the gate */
  source: sql<'WORK_ORDER' | 'LOT' | 'INWARD_REJECT'>`case when ${materialReturns.woId} is not null then 'WORK_ORDER' when ${materialReturns.itemLotId} is not null then 'LOT' else 'INWARD_REJECT' end`,
  receiptNo: sql<string | null>`(select r.receipt_no from item_receipt_lines rl join item_receipts r on r.id = rl.receipt_id where rl.id = ${materialReturns.receiptLineId})`,
  /** The bill for the work done, when made and not cancelled */
  invoiceId: sql<string | null>`(select i.id from invoices i where i.id = ${materialReturns.invoiceId} and i.status <> 'CANCELLED')`,
  invoiceNo: sql<string | null>`(select i.inv_no from invoices i where i.id = ${materialReturns.invoiceId} and i.status <> 'CANCELLED')`,
}

/** Return challans, newest first (optionally of one work order, lot, item or customer) */
export const listReturns = async (q: { woId?: string; itemLotId?: string; itemId?: string; customerId?: string; receiptLineId?: string; search?: string; limit?: number }) => {
  const rows = await db.select(listColumns).from(materialReturns)
    .innerJoin(vendors, eq(materialReturns.customerId, vendors.id))
    .innerJoin(items, eq(materialReturns.itemId, items.id))
    .leftJoin(workOrders, eq(materialReturns.woId, workOrders.id))
    .leftJoin(itemLots, eq(materialReturns.itemLotId, itemLots.id))
    .where(and(
      q.woId ? eq(materialReturns.woId, q.woId) : undefined,
      q.itemLotId ? eq(materialReturns.itemLotId, q.itemLotId) : undefined,
      q.itemId ? eq(materialReturns.itemId, q.itemId) : undefined,
      q.customerId ? eq(materialReturns.customerId, q.customerId) : undefined,
      q.receiptLineId ? eq(materialReturns.receiptLineId, q.receiptLineId) : undefined,
      q.search ? sql`(${materialReturns.returnNo} ilike ${'%' + q.search + '%'} or ${items.code} ilike ${'%' + q.search + '%'} or ${items.name} ilike ${'%' + q.search + '%'} or ${vendors.name} ilike ${'%' + q.search + '%'})` : undefined,
    ))
    .orderBy(sql`${materialReturns.returnDate} desc, ${materialReturns.createdAt} desc`).limit(q.limit ?? 500)
  const lines = rows.length
    ? await db.select().from(materialReturnLines).where(inArray(materialReturnLines.returnId, rows.map(r => r.id)))
    : []
  return rows.map(r => ({ ...r, qty: Number(r.qty), lines: lines.filter(l => l.returnId === r.id).map(l => ({ stage: l.stage, qty: Number(l.qty) })) }))
}

/** One return challan for printing: lines, customer address, and the customer's own challans the material came on */
export const getReturn = async (id: string) => {
  const [r] = await db.select({
    ...listColumns, customerGstin: vendors.gstNumber, customerAddress: vendors.address,
    // What the paper challan prints: their part code, drawing, material; transport and loading
    customerPartNo: items.customerPartNo, drawingNo: items.drawingNo, materialSpec: items.materialSpec,
    materialName: sql<string | null>`(select m.name from materials m where m.id = ${items.rawMaterialId})`,
    transportName: materialReturns.transportName, loadingName: materialReturns.loadingName, loadingTime: materialReturns.loadingTime,
    transporterId: materialReturns.transporterId, lrNo: materialReturns.lrNo, distanceKm: materialReturns.distanceKm, notes: materialReturns.notes,
  })
    .from(materialReturns)
    .innerJoin(vendors, eq(materialReturns.customerId, vendors.id))
    .innerJoin(items, eq(materialReturns.itemId, items.id))
    .leftJoin(workOrders, eq(materialReturns.woId, workOrders.id))
    .leftJoin(itemLots, eq(materialReturns.itemLotId, itemLots.id))
    .where(eq(materialReturns.id, id)).limit(1)
  if (!r) throw new AppError('Return challan not found', 404)
  const lines = await db.select({ stage: materialReturnLines.stage, qty: materialReturnLines.qty }).from(materialReturnLines)
    .where(eq(materialReturnLines.returnId, id))
  const inward = await db.selectDistinct({ challanNo: itemReceipts.challanNo, challanDate: itemReceipts.challanDate, lotNo: itemLots.lotNo })
    .from(itemLots).innerJoin(itemReceipts, eq(itemLots.receiptId, itemReceipts.id))
    .where(r.itemLotId
      ? eq(itemLots.id, r.itemLotId)
      : sql`${itemLots.id} in (select ii.lot_id from item_issues ii where ii.wo_id = ${r.woId ?? NO_WO})`)
  // Rejected on arrival: the customer's own challan they came on (no lot was made for them)
  if (r.receiptLineId) {
    const [rc] = await db.select({ challanNo: itemReceipts.challanNo, challanDate: itemReceipts.challanDate }).from(itemReceiptLines)
      .innerJoin(itemReceipts, eq(itemReceiptLines.receiptId, itemReceipts.id)).where(eq(itemReceiptLines.id, r.receiptLineId)).limit(1)
    if (rc) inward.push({ ...rc, lotNo: '' })
  }
  const [so] = r.woId
    ? await db.select({ soNo: salesOrders.soNo, poNo: salesOrders.customerPoNo }).from(workOrders).innerJoin(salesOrders, eq(workOrders.soId, salesOrders.id)).where(eq(workOrders.id, r.woId)).limit(1)
    : []
  return { ...r, qty: Number(r.qty), lines: lines.map(l => ({ stage: l.stage, qty: Number(l.qty) })), inwardChallans: inward, salesOrder: so ?? null }
}
