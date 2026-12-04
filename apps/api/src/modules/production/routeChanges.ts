// Changing a released work order's route — the customer changes their mind after the routing was set:
//   - skip operations ("finish after operation N" = skip every later one): their open work is cancelled, the
//     pieces go from the operation before to the one after, and the last operation left finishes the order
//     (pieces OK there are finished goods → dispatch)
//   - restore a skipped operation (while nothing after it has started)
//   - add an operation at a point the pieces have not reached yet (machine / in-house / outside work)
//   - hold one operation (nothing new starts there) and release it, while the rest of the order runs on
// The item's routing is never changed: this is this work order only.
import { and, asc, eq, inArray, notInArray, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { finishedGoods, jobCards, lotTasks, operations, pieceOperations, productionLots, productionPieces, vendors } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { generateNumber } from '@/utils/numberSequence'
import { generateJobCardQR } from '@/utils/qrcode'
import { workTypeOf, type WorkType } from '@/modules/master/stepWork'
import { closeOpenDowntime } from '@/modules/shopfloor/shopfloorOps'
import type { Db } from '@/modules/engineering/drawingLinks'
import {
  announce, closeTaskActivity, createLotTasks, lastJobCardId, lockWorkOrder, recomputeWorkOrder, refreshMachine, workOrderMode,
} from './taskEngine'
import { TERMINAL_TASK } from './taskRules'

/** Work order statuses whose route may still change */
const CHANGEABLE = ['RELEASED', 'IN_PROGRESS', 'ON_HOLD']
/** Piece states at an operation that mean work is going on there */
const BUSY = ['IN_PROCESS', 'AT_VENDOR', 'REWORK']

const lockChangeable = async (tx: Db, woId: string) => {
  const wo = await lockWorkOrder(tx, woId)
  if (!CHANGEABLE.includes(wo.status)) throw new AppError(`${wo.woNo} is ${wo.status.toLowerCase().replace('_', ' ')} — its operations can no longer change`, 409)
  if ((await workOrderMode(woId, tx)) !== 'tasks') throw new AppError(`${wo.woNo} is an older work order without tasks — its route cannot be changed here`, 409)
  return wo
}

const cardsOf = (tx: Db, woId: string) => tx.select({
  id: jobCards.id, jcNo: jobCards.jcNo, sequence: jobCards.sequence, skippedAt: jobCards.skippedAt, heldAt: jobCards.heldAt,
  name: operations.name,
}).from(jobCards).leftJoin(operations, eq(jobCards.operationId, operations.id))
  .where(eq(jobCards.woId, woId)).orderBy(asc(jobCards.sequence))

const label = (c: { jcNo: string; name: string | null }) => `${c.name ?? 'Operation'} (${c.jcNo})`

/**
 * A piece is finished (OK) when it is OK at the last operation of the route; a piece marked OK that is not (the
 * route got longer) is back in process. Rejected / scrapped pieces stay as they are.
 */
const syncFinishedPieces = async (tx: Db, woId: string) => {
  const lastId = await lastJobCardId(tx, woId)
  if (!lastId) return
  await tx.execute(sql`
    UPDATE production_pieces pp SET status = (CASE
      WHEN EXISTS (SELECT 1 FROM piece_operations po WHERE po.piece_id = pp.id AND po.job_card_id = ${lastId} AND po.status = 'OK') THEN 'OK'
      WHEN pp.status = 'OK' THEN 'IN_PROCESS'
      ELSE pp.status::text END)::piece_track_status
    FROM production_lots pl
    WHERE pl.id = pp.lot_id AND pl.wo_id = ${woId} AND pp.status IN ('IN_PROCESS', 'OK')`)
}

/** Pieces the route still has to carry: not rejected or scrapped */
const livePieces = (tx: Db, lotId: string) => tx.select({ id: productionPieces.id }).from(productionPieces)
  .where(and(eq(productionPieces.lotId, lotId), notInArray(productionPieces.status, ['REJECTED', 'SCRAPPED', 'RETURNED'])))
  .orderBy(asc(productionPieces.pieceNo))

/** Pieces already started at any of these operations (only pieces still carried by the route count) */
const startedAt = async (tx: Db, jobCardIds: string[]) => {
  if (!jobCardIds.length) return 0
  const [r] = await tx.select({ n: sql<number>`count(*)::int` }).from(pieceOperations)
    .innerJoin(productionPieces, eq(pieceOperations.pieceId, productionPieces.id))
    .where(and(inArray(pieceOperations.jobCardId, jobCardIds), notInArray(pieceOperations.status, ['QUEUED']),
      notInArray(productionPieces.status, ['REJECTED', 'SCRAPPED', 'RETURNED'])))
  return Number(r?.n ?? 0)
}

/** Skip operations of a work order. "Finish after operation N" passes every later operation. */
export async function skipOperations(woId: string, jobCardIds: string[], reason: string, userId: string | null, conn: Db = db) {
  const result = await conn.transaction(async (tx) => {
    const wo = await lockChangeable(tx, woId)
    const cards = await cardsOf(tx, woId)
    const chosen = cards.filter(c => jobCardIds.includes(c.id) && !c.skippedAt)
    if (!chosen.length) throw new AppError('Nothing to skip — the operations are already skipped', 409)
    if (chosen.length !== jobCardIds.filter(id => cards.some(c => c.id === id && !c.skippedAt)).length) throw new AppError('Operation not found on this work order', 404)
    const left = cards.filter(c => !c.skippedAt && !jobCardIds.includes(c.id))
    if (!left.length) throw new AppError(`Keep at least one operation on ${wo.woNo} — to stop it altogether, cancel the work order`, 422)

    // Work going on there must be finished (or moved) first
    const busy = await tx.select({ jobCardId: pieceOperations.jobCardId, n: sql<number>`count(*)::int` }).from(pieceOperations)
      .where(and(inArray(pieceOperations.jobCardId, chosen.map(c => c.id)), inArray(pieceOperations.status, BUSY as never)))
      .groupBy(pieceOperations.jobCardId)
    if (busy.length) {
      const c = chosen.find(x => x.id === busy[0].jobCardId)!
      throw new AppError(`${busy[0].n} piece(s) are in process, at the vendor or in rework at ${label(c)} — record or receive them first, then skip`, 409)
    }

    const now = new Date()
    // Open tasks there are cancelled (machines and timers freed); pieces not started there leave it
    const cancelled = await tx.update(lotTasks).set({ status: 'CANCELLED', completedAt: now, updatedAt: now })
      .where(and(inArray(lotTasks.jobCardId, chosen.map(c => c.id)), notInArray(lotTasks.status, TERMINAL_TASK)))
      .returning({ id: lotTasks.id, jobCardId: lotTasks.jobCardId, machineId: lotTasks.machineId })
    for (const t of cancelled) {
      await closeTaskActivity(tx, t.id, 'SKIPPED', now)
      if (t.machineId) await closeOpenDowntime(t.jobCardId, tx, t.machineId)
    }
    for (const m of new Set(cancelled.map(t => t.machineId))) await refreshMachine(tx, m)
    await tx.delete(pieceOperations).where(and(inArray(pieceOperations.jobCardId, chosen.map(c => c.id)), eq(pieceOperations.status, 'QUEUED')))
    await tx.update(jobCards).set({ skippedAt: now, skippedBy: userId, skipReason: reason, heldAt: null, holdReason: null })
      .where(inArray(jobCards.id, chosen.map(c => c.id)))

    await syncFinishedPieces(tx, woId)
    await recomputeWorkOrder(tx, woId)
    return { woId, woNo: wo.woNo, skipped: chosen.map(c => c.jcNo), lastOperation: label(left[left.length - 1]) }
  })
  announce('tasks-changed', { woId })
  return result
}

/** Skip every operation after this one: the pieces OK here become the finished pieces of the work order. */
export async function finishAfter(woId: string, jobCardId: string, reason: string, userId: string | null, conn: Db = db) {
  const cards = await cardsOf(conn, woId)
  const at = cards.find(c => c.id === jobCardId)
  if (!at) throw new AppError('Operation not found on this work order', 404)
  if (at.skippedAt) throw new AppError(`${label(at)} is skipped — finish after an operation that is still done`, 409)
  const later = cards.filter(c => c.sequence > at.sequence && !c.skippedAt).map(c => c.id)
  if (!later.length) throw new AppError(`${label(at)} is already the last operation`, 409)
  return skipOperations(woId, later, reason, userId, conn)
}

/** Bring a skipped operation back, for the pieces that have not gone past it yet. */
export async function restoreOperation(woId: string, jobCardId: string, conn: Db = db) {
  const result = await conn.transaction(async (tx) => {
    const wo = await lockChangeable(tx, woId)
    const cards = await cardsOf(tx, woId)
    const card = cards.find(c => c.id === jobCardId)
    if (!card) throw new AppError('Operation not found on this work order', 404)
    if (!card.skippedAt) throw new AppError(`${label(card)} is not skipped`, 409)
    const later = cards.filter(c => c.sequence > card.sequence && !c.skippedAt).map(c => c.id)
    if (await startedAt(tx, later)) {
      throw new AppError(`Pieces have already started after ${label(card)} — it cannot come back in between. Add a new operation at the end instead`, 409)
    }
    if (!later.length) {
      const [fg] = await tx.select({ n: sql<number>`count(*)::int` }).from(finishedGoods).where(eq(finishedGoods.woId, woId))
      if (Number(fg?.n ?? 0)) throw new AppError(`Pieces of ${wo.woNo} are already in finished goods — add a new operation instead`, 409)
    }
    await tx.update(jobCards).set({ skippedAt: null, skippedBy: null, skipReason: null }).where(eq(jobCards.id, jobCardId))
    await addTasksFor(tx, woId, jobCardId)
    await syncFinishedPieces(tx, woId)
    await recomputeWorkOrder(tx, woId)
    return { woId, woNo: wo.woNo, restored: card.jcNo }
  })
  announce('tasks-changed', { woId })
  return result
}

/** Tasks at an operation for every piece of every lot still carried by the route and not there yet */
async function addTasksFor(tx: Db, woId: string, jobCardId: string) {
  const [jc] = await tx.select({ id: jobCards.id, sequence: jobCards.sequence, isExternal: jobCards.isExternal, workType: jobCards.workType, vendorId: jobCards.vendorId, operationType: operations.operationType })
    .from(jobCards).leftJoin(operations, eq(jobCards.operationId, operations.id)).where(eq(jobCards.id, jobCardId)).limit(1)
  const lots = await tx.select({ id: productionLots.id }).from(productionLots).where(eq(productionLots.woId, woId)).orderBy(asc(productionLots.createdAt))
  const there = new Set((await tx.select({ pieceId: pieceOperations.pieceId }).from(pieceOperations).where(eq(pieceOperations.jobCardId, jobCardId))).map(r => r.pieceId))
  for (const lot of lots) {
    const ids = (await livePieces(tx, lot.id)).map(p => p.id).filter(id => !there.has(id))
    if (ids.length) {
      await createLotTasks(tx, woId, lot.id, ids, [{
        jobCardId: jc.id, sequence: jc.sequence, isExternal: jc.isExternal, workType: jc.workType, vendorId: jc.vendorId, operationType: jc.operationType,
      }])
    }
  }
}

export interface AddOperationInput {
  operationId: string
  /** The new operation comes after this one; null = first */
  afterJobCardId: string | null
  workType?: WorkType
  vendorId?: string | null
  notes?: string | null
}

/** A new operation on this work order only, at a point the pieces have not reached yet. */
export async function addOperation(woId: string, input: AddOperationInput, conn: Db = db) {
  const result = await conn.transaction(async (tx) => {
    const wo = await lockChangeable(tx, woId)
    const [operation] = await tx.select({ id: operations.id, name: operations.name, operationType: operations.operationType })
      .from(operations).where(eq(operations.id, input.operationId)).limit(1)
    if (!operation) throw new AppError('Operation not found', 404)
    const kind = workTypeOf({ workType: input.workType }, operation.operationType)
    if (kind === 'OUTSIDE' && input.vendorId) {
      const [v] = await tx.select({ id: vendors.id }).from(vendors).where(eq(vendors.id, input.vendorId)).limit(1)
      if (!v) throw new AppError('Vendor not found', 404)
    }

    const cards = await cardsOf(tx, woId)
    const after = input.afterJobCardId ? cards.find(c => c.id === input.afterJobCardId) : null
    if (input.afterJobCardId && !after) throw new AppError('Operation not found on this work order', 404)
    const position = after ? cards.indexOf(after) + 1 : 0
    // Nothing may have started after the insert point: the pieces must still pass through the new operation
    const laterLive = cards.slice(position).filter(c => !c.skippedAt).map(c => c.id)
    if (await startedAt(tx, laterLive)) {
      throw new AppError(`Pieces have already started after ${after ? label(after) : 'the start'} — add the operation later in the route`, 409)
    }
    if (!laterLive.length) {
      const [fg] = await tx.select({ n: sql<number>`count(*)::int` }).from(finishedGoods).where(eq(finishedGoods.woId, woId))
      if (Number(fg?.n ?? 0)) throw new AppError(`Pieces of ${wo.woNo} are already in finished goods — they cannot go through another operation`, 409)
    }

    // Room in the numbering: every operation from the insert point moves up one (tasks carry the number too)
    const newSeq = after ? after.sequence + 1 : (cards[0]?.sequence ?? 1)
    const moving = cards.some(c => c.sequence === newSeq) ? cards.filter(c => c.sequence >= newSeq) : []
    if (moving.length) {
      await tx.update(jobCards).set({ sequence: sql`${jobCards.sequence} + 1` }).where(inArray(jobCards.id, moving.map(c => c.id)))
      await tx.update(lotTasks).set({ sequence: sql`${lotTasks.sequence} + 1` }).where(inArray(lotTasks.jobCardId, moving.map(c => c.id)))
    }
    const jcNo = await generateNumber('JOB_CARD', tx)
    const qrCode = await generateJobCardQR(jcNo)
    const [jc] = await tx.insert(jobCards).values({
      jcNo, woId, operationId: operation.id, routingOperationId: null, sequence: newSeq, plannedQty: String(wo.qty), status: 'PENDING',
      workType: kind, isExternal: kind === 'OUTSIDE', vendorId: kind === 'OUTSIDE' ? input.vendorId ?? null : null, qrCode,
    }).returning({ id: jobCards.id, jcNo: jobCards.jcNo })
    await addTasksFor(tx, woId, jc.id)
    await syncFinishedPieces(tx, woId)
    await recomputeWorkOrder(tx, woId)
    return { woId, woNo: wo.woNo, jobCardId: jc.id, jcNo: jc.jcNo, name: operation.name, workType: kind }
  })
  announce('tasks-changed', { woId })
  return result
}

/** Hold one operation (nothing new starts there) or release it */
export async function holdOperation(woId: string, jobCardId: string, hold: boolean, reason: string | null, conn: Db = db) {
  const result = await conn.transaction(async (tx) => {
    const wo = await lockChangeable(tx, woId)
    const [card] = await tx.select({ id: jobCards.id, jcNo: jobCards.jcNo, skippedAt: jobCards.skippedAt, heldAt: jobCards.heldAt })
      .from(jobCards).where(and(eq(jobCards.id, jobCardId), eq(jobCards.woId, woId))).limit(1)
    if (!card) throw new AppError('Operation not found on this work order', 404)
    if (card.skippedAt) throw new AppError(`${card.jcNo} is skipped`, 409)
    await tx.update(jobCards).set(hold ? { heldAt: card.heldAt ?? new Date(), holdReason: reason } : { heldAt: null, holdReason: null })
      .where(eq(jobCards.id, jobCardId))
    return { woId, woNo: wo.woNo, jcNo: card.jcNo, held: hold }
  })
  announce('tasks-changed', { woId })
  return result
}
