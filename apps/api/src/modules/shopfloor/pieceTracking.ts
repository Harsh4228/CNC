// Production lots, numbered pieces and the operator's activity timeline.
//
//  Lot:   the pieces of a batch (all, or e.g. 50 of 100), cut from one raw-material lot / heat; the first carries the batch's number.
//  Piece: 1, 2, 3 … inside the lot → serial PI1729-12-20-009. The same piece passes every operation (job card).
//         A piece may start an operation once it is OK at the previous in-house operation (outsourced steps
//         are passed through); a rejected piece stops.
//  Timeline: the operator taps what they are doing — setup, loading, cycle, unloading, inspection… — and only
//         one activity runs per job card: starting the next one ends the previous. Per-piece activities name
//         the piece. Pause / complete of the job end the running activity too.
//  Piece result: OK / rejected / rework per operation. OK and rejected also count on the job card like the
//         quantity log (NCR for rejects, tool-life wear), so reports and OEE stay consistent.
import { and, asc, eq, inArray, isNull, sql, desc } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  jobCards, workOrders, productionLots, productionPieces, pieceOperations, jobTimeLogs, materialLots,
  operations, routingOperations, items, machines, employees, type ActivityType,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { batchNumberTaken, nextBatchNumber, partCodeOf } from '@/utils/numberSequence'
import type { Db } from '@/modules/engineering/drawingLinks'
import { getMachineTypeRates } from '@/modules/master/machineRates'
import { getCostingSettings } from '@/services/costingSettings'
import { emitToRoom } from '@/sockets'
import { resumeJobCard, resolveShiftId, logPieces, findLegacyJobCard, assertOwner, assertStatus, type Actor } from './shopfloorOps'
import { addTasksForNewLot } from '@/modules/production/taskEngine'

/** Activities done on one piece — they need the piece when the batch has lots */
export const PIECE_ACTIVITIES: ActivityType[] = ['LOADING', 'CYCLE', 'UNLOADING', 'INSPECTION', 'DEBURRING']
/** Per piece, part of the run time (handling + cutting + checking at the machine) */
const RUN_ACTIVITIES: ActivityType[] = ['LOADING', 'CYCLE', 'UNLOADING', 'INSPECTION', 'DEBURRING']
const SETUP_ACTIVITIES: ActivityType[] = ['SETUP', 'FIRST_PIECE']
const MAX_LOT_PIECES = 5000

/** Live updates for every screen showing this work (operator tablets, job card, batch, dashboard) */
const announce = (event: string, data: Record<string, unknown>) => {
  emitToRoom('shopfloor', event, data)
  emitToRoom('dashboard', event, data)
}

const serialOf = (lotNo: string, pieceNo: number) => `${lotNo}-${String(pieceNo).padStart(3, '0')}`
const seconds = (from: Date, to: Date) => Math.max(0, Math.round((to.getTime() - from.getTime()) / 100) / 10)

// ── Lots ─────────────────────────────────────────────────────────────────────

export interface CreateLotInput { qty: number; materialLotId?: string | null; notes?: string | null; allowExcess?: boolean }

/** New production lot with pieces 1…qty. Lots of a batch may not add up to more than its quantity. */
export const createLot = async (woId: string, input: CreateLotInput, createdBy: string | null) => {
  const qty = Math.floor(input.qty)
  if (qty < 1 || qty > MAX_LOT_PIECES) throw new AppError(`A lot holds 1 to ${MAX_LOT_PIECES} pieces`, 422)
  const [wo] = await db.select({ id: workOrders.id, woNo: workOrders.woNo, qty: workOrders.qty, status: workOrders.status, itemId: workOrders.itemId })
    .from(workOrders).where(eq(workOrders.id, woId)).limit(1)
  if (!wo) throw new AppError('Batch not found', 404)
  if (!['RELEASED', 'IN_PROGRESS'].includes(wo.status)) throw new AppError(`Lots can be added to a released batch (this one is ${wo.status})`, 400)

  const [{ inLots }] = await db.select({ inLots: sql<number>`coalesce(sum(${productionLots.qty}), 0)::int` })
    .from(productionLots).where(eq(productionLots.woId, woId))
  const room = Number(wo.qty) - Number(inLots)
  if (qty > room && !input.allowExcess) {
    throw new AppError(`The batch is for ${Number(wo.qty)} pcs and ${inLots} are already in lots — at most ${Math.max(room, 0)} more`, 422)
  }
  if (input.materialLotId) {
    const [ml] = await db.select({ id: materialLots.id }).from(materialLots).where(eq(materialLots.id, input.materialLotId)).limit(1)
    if (!ml) throw new AppError('Material lot not found', 404)
  }

  return db.transaction(async (tx) => {
    // Checked again with the batch locked: a completion / cancel or another lot that committed meanwhile
    const [locked] = await tx.select({ woNo: workOrders.woNo, qty: workOrders.qty, status: workOrders.status })
      .from(workOrders).where(eq(workOrders.id, woId)).for('update')
    if (!locked) throw new AppError('Batch not found', 404)
    if (!['RELEASED', 'IN_PROGRESS'].includes(locked.status)) throw new AppError(`Lots can be added to a released batch (this one is ${locked.status})`, 400)
    const [{ nowInLots }] = await tx.select({ nowInLots: sql<number>`coalesce(sum(${productionLots.qty}), 0)::int` })
      .from(productionLots).where(eq(productionLots.woId, woId))
    const roomNow = Number(locked.qty) - Number(nowInLots)
    if (qty > roomNow && !input.allowExcess) {
      throw new AppError(`The batch is for ${Number(locked.qty)} pcs and ${nowInLots} are already in lots — at most ${Math.max(roomNow, 0)} more`, 422)
    }
    // The batch's first pieces carry its own batch number; pieces added later get the part's next one
    const lotNo = nowInLots === 0 && !(await batchNumberTaken(tx, locked.woNo, woId)) ? locked.woNo
      : await nextBatchNumber(tx, await partCodeOf(tx, wo.itemId), qty)
    const [lot] = await tx.insert(productionLots).values({
      lotNo, woId, qty, materialLotId: input.materialLotId ?? null, notes: input.notes ?? null, createdBy,
    }).returning()
    const rows = Array.from({ length: qty }, (_, i) => ({ lotId: lot.id, pieceNo: i + 1, serialNo: serialOf(lotNo, i + 1) }))
    const pieceIds: string[] = []
    for (let i = 0; i < rows.length; i += 500) {
      const inserted = await tx.insert(productionPieces).values(rows.slice(i, i + 500)).returning({ id: productionPieces.id })
      pieceIds.push(...inserted.map(p => p.id))
    }
    // Task-based batch: the new lot gets a task at every operation
    const tasks = await addTasksForNewLot(tx, woId, lot.id, pieceIds)
    return { ...lot, pieces: qty, tasks: tasks.length }
  }).then((lot) => { announce('lot-created', { woId, lotId: lot.id }); return lot })
}

/** Lots of a batch with how many pieces are in each state. */
export const listLots = async (woId: string) => {
  const lots = await db
    .select({
      id: productionLots.id, lotNo: productionLots.lotNo, qty: productionLots.qty, status: productionLots.status,
      notes: productionLots.notes, createdAt: productionLots.createdAt,
      materialLotId: productionLots.materialLotId, materialLotNo: materialLots.lotNo,
    })
    .from(productionLots)
    .leftJoin(materialLots, eq(productionLots.materialLotId, materialLots.id))
    .where(eq(productionLots.woId, woId))
    .orderBy(asc(productionLots.createdAt))
  if (!lots.length) return []
  const counts = await db
    .select({ lotId: productionPieces.lotId, status: productionPieces.status, n: sql<number>`count(*)::int` })
    .from(productionPieces)
    .where(inArray(productionPieces.lotId, lots.map(l => l.id)))
    .groupBy(productionPieces.lotId, productionPieces.status)
  return lots.map(l => ({
    ...l,
    pieceCounts: Object.fromEntries(counts.filter(c => c.lotId === l.id).map(c => [c.status, Number(c.n)])),
  }))
}

// ── Pieces of a job card ─────────────────────────────────────────────────────

type OpStatus = 'IN_PROCESS' | 'OK' | 'REJECTED' | 'REWORK'
/** What a piece can do at this operation */
export type PieceState = OpStatus | 'AVAILABLE' | 'WAITING_PREVIOUS' | 'REJECTED_EARLIER'

/** The job cards of the batch, and the in-house operation before this one (null = first). */
const operationChain = async (tx: Db, woId: string, sequence: number) => {
  const chain = await tx
    .select({ id: jobCards.id, sequence: jobCards.sequence, isExternal: jobCards.isExternal, jcNo: jobCards.jcNo, operationName: operations.name })
    .from(jobCards)
    .leftJoin(operations, eq(jobCards.operationId, operations.id))
    .where(eq(jobCards.woId, woId))
    .orderBy(asc(jobCards.sequence))
  const previous = [...chain].reverse().find(c => c.sequence < sequence && !c.isExternal) ?? null
  const lastInHouse = [...chain].reverse().find(c => !c.isExternal) ?? null
  return { chain, previous, lastInHouse }
}

const loadJob = async (jobCardId: string) => {
  const [jc] = await db
    .select({
      id: jobCards.id, jcNo: jobCards.jcNo, woId: jobCards.woId, sequence: jobCards.sequence, status: jobCards.status,
      operatorId: jobCards.operatorId, machineId: jobCards.machineId, isExternal: jobCards.isExternal,
      routingOperationId: jobCards.routingOperationId,
    })
    .from(jobCards).where(eq(jobCards.id, jobCardId)).limit(1)
  if (!jc) throw new AppError('Job card not found', 404)
  return jc
}

/** Every piece of the batch's lots with its state at this operation. */
export const jobPieces = async (jobCardId: string) => {
  const jc = await loadJob(jobCardId)
  const { previous } = await operationChain(db, jc.woId, jc.sequence)
  const lots = await listLots(jc.woId)
  const pieces = lots.length
    ? await db
      .select({ id: productionPieces.id, lotId: productionPieces.lotId, pieceNo: productionPieces.pieceNo, serialNo: productionPieces.serialNo,
        status: productionPieces.status, inspectionResult: productionPieces.inspectionResult })
      .from(productionPieces)
      .where(inArray(productionPieces.lotId, lots.map(l => l.id)))
      .orderBy(asc(productionPieces.lotId), asc(productionPieces.pieceNo))
    : []
  const ids = pieces.map(p => p.id)
  const opRows = ids.length
    ? await db.select({ pieceId: pieceOperations.pieceId, jobCardId: pieceOperations.jobCardId, status: pieceOperations.status,
      startedAt: pieceOperations.startedAt, completedAt: pieceOperations.completedAt, rejectReason: pieceOperations.rejectReason })
      .from(pieceOperations)
      .where(and(inArray(pieceOperations.pieceId, ids), inArray(pieceOperations.jobCardId, previous ? [jc.id, previous.id] : [jc.id])))
    : []
  const here = new Map(opRows.filter(o => o.jobCardId === jc.id).map(o => [o.pieceId, o]))
  const before = new Map(opRows.filter(o => previous && o.jobCardId === previous.id).map(o => [o.pieceId, o]))

  const withState = pieces.map(p => {
    const op = here.get(p.id)
    let state: PieceState
    // QUEUED (task-based batches) reads like no row yet; AT_VENDOR like in process
    if (op && op.status !== 'QUEUED') state = op.status === 'AT_VENDOR' ? 'IN_PROCESS' : op.status
    else if (p.status === 'REJECTED' || p.status === 'SCRAPPED' || p.status === 'RETURNED') state = 'REJECTED_EARLIER'
    else if (!previous || before.get(p.id)?.status === 'OK') state = 'AVAILABLE'
    else state = 'WAITING_PREVIOUS'
    return { ...p, state, startedAt: op?.startedAt ?? null, completedAt: op?.completedAt ?? null, rejectReason: op?.rejectReason ?? null }
  })
  const current = await openActivity(jc.id)
  return { jobCardId: jc.id, previousOperation: previous, lots, pieces: withState, current }
}

const canWorkOn = (state: PieceState) => state === 'AVAILABLE' || state === 'IN_PROCESS' || state === 'REWORK'

// ── Activity timeline ────────────────────────────────────────────────────────

/** The activity running on the job card now (null = timer idle). */
export const openActivity = async (jobCardId: string) => {
  const [open] = await db
    .select({
      id: jobTimeLogs.id, activity: jobTimeLogs.activity, pieceId: jobTimeLogs.pieceId, lotId: jobTimeLogs.lotId,
      startedAt: jobTimeLogs.startedAt, serialNo: productionPieces.serialNo, pieceNo: productionPieces.pieceNo,
    })
    .from(jobTimeLogs)
    .leftJoin(productionPieces, eq(jobTimeLogs.pieceId, productionPieces.id))
    .where(and(eq(jobTimeLogs.jobCardId, jobCardId), isNull(jobTimeLogs.endedAt)))
    .limit(1)
  return open ?? null
}

/** Ends the running activity of a job card (if any). */
export const closeActivity = async (tx: Db, jobCardId: string, reason: string, at = new Date()) => {
  const open = await tx.select({ id: jobTimeLogs.id, startedAt: jobTimeLogs.startedAt })
    .from(jobTimeLogs)
    .where(and(eq(jobTimeLogs.jobCardId, jobCardId), isNull(jobTimeLogs.endedAt)))
  for (const o of open) {
    await tx.update(jobTimeLogs)
      .set({ endedAt: at, durationSec: String(seconds(o.startedAt, at)), endReason: reason })
      .where(eq(jobTimeLogs.id, o.id))
  }
  return open.length > 0
}

export interface ActivityInput { activity: ActivityType; pieceId?: string | null; notes?: string | null }

/**
 * Starts an activity (ending the running one). The job must be started; a paused job resumes. Per-piece
 * activities need a piece the operation may work on, once the batch has lots.
 */
export const startActivity = async (jobCardId: string, actor: Actor, input: ActivityInput) => {
  const jc = await findLegacyJobCard(jobCardId)
  assertOwner(jc, actor)
  assertStatus(jc, ['IN_PROGRESS', 'PAUSED'], 'record time on')
  if (jc.status === 'PAUSED') await resumeJobCard(jobCardId, actor)

  const job = await loadJob(jobCardId)
  let lotId: string | null = null
  let pieceId: string | null = input.pieceId ?? null
  const needsPiece = PIECE_ACTIVITIES.includes(input.activity)
  if (pieceId || needsPiece) {
    const state = await jobPieces(jobCardId)
    if (needsPiece && !pieceId && state.lots.length) throw new AppError('Select the piece you are working on first', 422)
    if (pieceId) {
      const piece = state.pieces.find(p => p.id === pieceId)
      if (!piece) throw new AppError('That piece does not belong to this batch', 422)
      if (!canWorkOn(piece.state)) {
        throw new AppError(piece.state === 'WAITING_PREVIOUS'
          ? `Piece ${piece.pieceNo} is not finished at the previous operation yet`
          : `Piece ${piece.pieceNo} is ${piece.state.replace('_', ' ').toLowerCase()} — pick another piece`, 422)
      }
      lotId = piece.lotId
    }
  }

  const shiftId = await resolveShiftId(actor.operatorId).catch(() => null)
  const now = new Date()
  await db.transaction(async (tx) => {
    // One running activity per job card, even if two taps arrive together
    await tx.select({ id: jobCards.id }).from(jobCards).where(eq(jobCards.id, jobCardId)).for('update')
    await closeActivity(tx, jobCardId, 'SWITCH', now)
    await tx.insert(jobTimeLogs).values({
      jobCardId, lotId, pieceId, operatorId: actor.operatorId, machineId: job.machineId, shiftId,
      activity: input.activity, startedAt: now, notes: input.notes ?? null,
    })
    if (pieceId && needsPiece) {
      // The piece is now at this operation (again, for a rework)
      await tx.insert(pieceOperations)
        .values({ pieceId, jobCardId, status: 'IN_PROCESS', operatorId: actor.operatorId, machineId: job.machineId, startedAt: now })
        .onConflictDoUpdate({
          target: [pieceOperations.pieceId, pieceOperations.jobCardId],
          set: { status: 'IN_PROCESS', operatorId: actor.operatorId, machineId: job.machineId },
          setWhere: sql`${pieceOperations.status} in ('IN_PROCESS', 'REWORK')`,
        })
      if (lotId) await tx.update(productionLots).set({ status: 'IN_PROCESS' }).where(and(eq(productionLots.id, lotId), eq(productionLots.status, 'OPEN')))
    }
  })
  announce('job-activity', { jobCardId, woId: job.woId, machineId: job.machineId, activity: input.activity, pieceId })
  return openActivity(jobCardId)
}

/** Stops the timer (nothing running). Task-based operations stop their timers on the task instead. */
export const stopActivity = async (jobCardId: string, actor: Actor) => {
  const jc = await findLegacyJobCard(jobCardId)
  assertOwner(jc, actor)
  await db.transaction((tx) => closeActivity(tx, jobCardId, 'STOP'))
  const job = await loadJob(jobCardId)
  announce('job-activity', { jobCardId, woId: job.woId, machineId: job.machineId, activity: null, pieceId: null })
  return null
}

export interface PieceResultInput { result: 'OK' | 'REJECTED' | 'REWORK'; rejectReason?: string | null; notes?: string | null }

/**
 * Finishes a piece at this operation. OK / rejected count on the job card (NCR, tool wear) like the quantity
 * log; a rejected piece stops; OK at the last in-house operation makes the piece OK.
 */
export const completePiece = async (jobCardId: string, pieceId: string, actor: Actor, input: PieceResultInput) => {
  const jc = await findLegacyJobCard(jobCardId)
  assertOwner(jc, actor)
  assertStatus(jc, ['IN_PROGRESS', 'PAUSED'], 'record pieces on')
  const job = await loadJob(jobCardId)
  const state = await jobPieces(jobCardId)
  const piece = state.pieces.find(p => p.id === pieceId)
  if (!piece) throw new AppError('That piece does not belong to this batch', 422)
  if (piece.state === 'OK' || piece.state === 'REJECTED') {
    throw new AppError(`Piece ${piece.pieceNo} is already recorded ${piece.state === 'OK' ? 'OK' : 'rejected'} at this operation`, 409)
  }
  if (!canWorkOn(piece.state)) throw new AppError(`Piece ${piece.pieceNo} cannot be finished here yet`, 422)
  if (input.result === 'REJECTED' && !input.rejectReason) throw new AppError('Pick the reject reason', 422)
  // Checked before anything is written: counting the piece needs the operator's shift and room in the plan
  if (input.result !== 'REWORK') await resolveShiftId(actor.operatorId)
  if (input.result === 'OK' && Number(jc.goodQty) + 1 > Number(jc.plannedQty)) {
    throw new AppError(`All ${Number(jc.plannedQty)} planned pieces are already OK on this job card`, 422)
  }

  const { lastInHouse } = await operationChain(db, job.woId, job.sequence)
  const isLast = lastInHouse?.id === jobCardId
  const now = new Date()
  await db.transaction(async (tx) => {
    const open = await tx.select({ pieceId: jobTimeLogs.pieceId }).from(jobTimeLogs)
      .where(and(eq(jobTimeLogs.jobCardId, jobCardId), isNull(jobTimeLogs.endedAt)))
    if (open.some(o => o.pieceId === pieceId)) await closeActivity(tx, jobCardId, 'PIECE_DONE', now)
    await tx.insert(pieceOperations)
      .values({ pieceId, jobCardId, status: input.result, operatorId: actor.operatorId, machineId: job.machineId,
        startedAt: piece.startedAt ?? now, completedAt: now, rejectReason: input.rejectReason ?? null, notes: input.notes ?? null })
      .onConflictDoUpdate({
        target: [pieceOperations.pieceId, pieceOperations.jobCardId],
        set: { status: input.result, completedAt: now, rejectReason: input.rejectReason ?? null, notes: input.notes ?? null },
      })
    const pieceStatus = input.result === 'REJECTED' ? 'REJECTED' : input.result === 'REWORK' ? 'REWORK' : isLast ? 'OK' : 'IN_PROCESS'
    await tx.update(productionPieces)
      .set({ status: pieceStatus, ...(input.result === 'REJECTED' && { rejectReason: input.rejectReason ?? null }) })
      .where(eq(productionPieces.id, pieceId))
  })

  // Same bookkeeping as the quantity log: counts, NCR for a reject, tool wear
  if (input.result === 'OK') await logPieces(jobCardId, actor, null, 1, 0)
  if (input.result === 'REJECTED') await logPieces(jobCardId, actor, null, 0, 1, input.rejectReason ? [input.rejectReason] : [])
  await refreshLotStatus(piece.lotId)
  announce('piece-completed', { jobCardId, woId: job.woId, machineId: job.machineId, pieceId, pieceNo: piece.pieceNo, result: input.result })
  return { pieceId, serialNo: piece.serialNo, pieceNo: piece.pieceNo, result: input.result }
}

/** A lot is complete once every piece is OK, rejected or scrapped. */
const refreshLotStatus = async (lotId: string) => {
  const [{ open }] = await db.select({ open: sql<number>`count(*)::int` }).from(productionPieces)
    .where(and(eq(productionPieces.lotId, lotId), inArray(productionPieces.status, ['IN_PROCESS', 'REWORK'])))
  if (Number(open) === 0) await db.update(productionLots).set({ status: 'COMPLETED' }).where(eq(productionLots.id, lotId))
}

/** On job completion: the actual setup time of the card is the time booked as setup / first piece. */
export const recordSetupActual = async (jobCardId: string) => {
  const [row] = await db.select({ sec: sql<string>`coalesce(sum(${jobTimeLogs.durationSec}), 0)` })
    .from(jobTimeLogs)
    .where(and(eq(jobTimeLogs.jobCardId, jobCardId), inArray(jobTimeLogs.activity, SETUP_ACTIVITIES)))
  const min = Number(row?.sec ?? 0) / 60
  if (min > 0) await db.update(jobCards).set({ setupTimeActualMin: min.toFixed(2) }).where(eq(jobCards.id, jobCardId))
}

// ── Timeline & time analysis ─────────────────────────────────────────────────

const activityTotals = async (jobCardIds: string[]) => {
  if (!jobCardIds.length) return []
  const now = new Date()
  const rows = await db
    .select({ jobCardId: jobTimeLogs.jobCardId, activity: jobTimeLogs.activity, startedAt: jobTimeLogs.startedAt,
      endedAt: jobTimeLogs.endedAt, durationSec: jobTimeLogs.durationSec, pieceId: jobTimeLogs.pieceId })
    .from(jobTimeLogs)
    .where(inArray(jobTimeLogs.jobCardId, jobCardIds))
  // The running activity counts up to now
  return rows.map(r => ({ ...r, sec: r.endedAt ? Number(r.durationSec ?? 0) : seconds(r.startedAt, now) }))
}

/** Actual time per activity vs the routing's planned setup / cycle, for one or more job cards. */
const summarise = async (jobs: { id: string; routingOperationId: string | null }[]) => {
  const totals = await activityTotals(jobs.map(j => j.id))
  const planned = jobs.some(j => j.routingOperationId)
    ? await db.select({ id: routingOperations.id, setupMin: routingOperations.setupTimeMin, cycleMin: routingOperations.cycleTimeMin, machineType: routingOperations.machineType })
      .from(routingOperations).where(inArray(routingOperations.id, jobs.map(j => j.routingOperationId).filter((x): x is string => !!x)))
    : []
  const done = await db
    .select({ jobCardId: pieceOperations.jobCardId, status: pieceOperations.status, n: sql<number>`count(*)::int` })
    .from(pieceOperations)
    .where(and(inArray(pieceOperations.jobCardId, jobs.map(j => j.id)), inArray(pieceOperations.status, ['OK', 'REJECTED'])))
    .groupBy(pieceOperations.jobCardId, pieceOperations.status)

  return jobs.map(j => {
    const mine = totals.filter(t => t.jobCardId === j.id)
    const byActivity: Record<string, { sec: number; count: number }> = {}
    for (const t of mine) {
      byActivity[t.activity] ??= { sec: 0, count: 0 }
      byActivity[t.activity].sec += t.sec
      byActivity[t.activity].count += 1
    }
    const ok = Number(done.find(d => d.jobCardId === j.id && d.status === 'OK')?.n ?? 0)
    const rejected = Number(done.find(d => d.jobCardId === j.id && d.status === 'REJECTED')?.n ?? 0)
    const pieces = ok + rejected
    const sum = (acts: ActivityType[]) => acts.reduce((s, a) => s + (byActivity[a]?.sec ?? 0), 0)
    const setupSec = sum(SETUP_ACTIVITIES)
    const runSec = sum(RUN_ACTIVITIES)
    const lossSec = sum(['TOOL_CHANGE', 'WAITING', 'OTHER'])
    const plan = planned.find(p => p.id === j.routingOperationId)
    return {
      jobCardId: j.id,
      byActivity: Object.fromEntries(Object.entries(byActivity).map(([a, v]) => [a, { minutes: +(v.sec / 60).toFixed(2), count: v.count }])),
      piecesDone: pieces, ok, rejected,
      actual: {
        setupMin: +(setupSec / 60).toFixed(2),
        runMinPerPiece: pieces ? +(runSec / 60 / pieces).toFixed(2) : null,
        cycleMinPerPiece: pieces ? +((byActivity.CYCLE?.sec ?? 0) / 60 / pieces).toFixed(2) : null,
        handlingMinPerPiece: pieces ? +(((byActivity.LOADING?.sec ?? 0) + (byActivity.UNLOADING?.sec ?? 0)) / 60 / pieces).toFixed(2) : null,
        lossMin: +(lossSec / 60).toFixed(2),
        totalMin: +((setupSec + runSec + lossSec) / 60).toFixed(2),
      },
      planned: plan ? { setupMin: Number(plan.setupMin ?? 0), cycleMin: Number(plan.cycleMin ?? 0), machineType: plan.machineType } : null,
    }
  })
}

/** Timeline of one job card: every activity period (newest first) and the totals. */
export const jobTimeline = async (jobCardId: string) => {
  const job = await loadJob(jobCardId)
  const now = new Date()
  const logs = await db
    .select({
      id: jobTimeLogs.id, activity: jobTimeLogs.activity, startedAt: jobTimeLogs.startedAt, endedAt: jobTimeLogs.endedAt,
      durationSec: jobTimeLogs.durationSec, endReason: jobTimeLogs.endReason, notes: jobTimeLogs.notes,
      pieceNo: productionPieces.pieceNo, serialNo: productionPieces.serialNo, operatorName: employees.name,
    })
    .from(jobTimeLogs)
    .leftJoin(productionPieces, eq(jobTimeLogs.pieceId, productionPieces.id))
    .leftJoin(employees, eq(jobTimeLogs.operatorId, employees.id))
    .where(eq(jobTimeLogs.jobCardId, jobCardId))
    .orderBy(desc(jobTimeLogs.startedAt))
    .limit(500)
  const [summary] = await summarise([{ id: job.id, routingOperationId: job.routingOperationId }])
  return {
    logs: logs.map(l => ({ ...l, seconds: l.endedAt ? Number(l.durationSec ?? 0) : seconds(l.startedAt, now), running: !l.endedAt })),
    summary,
  }
}

/**
 * Batch time analysis: per operation the actual setup, run time per piece and losses against the
 * routing plan, and what that time cost at the machine-type rate — the basis for actual cost vs quote.
 */
export const workOrderTimeAnalysis = async (woId: string) => {
  const jobs = await db
    .select({ id: jobCards.id, jcNo: jobCards.jcNo, sequence: jobCards.sequence, status: jobCards.status, isExternal: jobCards.isExternal,
      routingOperationId: jobCards.routingOperationId, operationName: operations.name, machineName: machines.name })
    .from(jobCards)
    .leftJoin(operations, eq(jobCards.operationId, operations.id))
    .leftJoin(machines, eq(jobCards.machineId, machines.id))
    .where(eq(jobCards.woId, woId))
    .orderBy(asc(jobCards.sequence))
  const [summaries, rates, settings, [wo]] = await Promise.all([
    summarise(jobs.filter(j => !j.isExternal)),
    getMachineTypeRates(),
    getCostingSettings(),
    db.select({ woNo: workOrders.woNo, qty: workOrders.qty, itemCode: items.code, itemName: items.name })
      .from(workOrders).leftJoin(items, eq(workOrders.itemId, items.id)).where(eq(workOrders.id, woId)).limit(1),
  ])
  const rateOf = (type: string | null | undefined) => {
    const r = type ? rates.find(x => x.machineType === type)?.rate : null
    return r ?? settings.labourRatePerHour
  }
  const operationsOut = jobs.map(j => {
    const s = summaries.find(x => x.jobCardId === j.id)
    if (!s) return { ...j, external: true }
    const rate = rateOf(s.planned?.machineType)
    const actualCost = (s.actual.totalMin / 60) * rate
    return {
      ...j, ...s, ratePerHour: rate,
      actualCost: +actualCost.toFixed(2),
      actualCostPerPiece: s.piecesDone ? +(actualCost / s.piecesDone).toFixed(2) : null,
      plannedCostPerPiece: s.planned && s.piecesDone
        ? +(((s.planned.setupMin / s.piecesDone + s.planned.cycleMin) / 60) * rate).toFixed(2)
        : null,
    }
  })
  return { workOrder: wo ?? null, operations: operationsOut }
}
