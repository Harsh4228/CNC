// Task-based production (docs/production-tasks.md §3) — the shared part: locks, piece states, timers, totals,
// mode, and what other code calls (addTasksForNewLot from the lots screen, read models in tasks.queries.ts).
// The actions themselves (release, assign, split, take, start, pause, finish, pieces, timers, first-off,
// outsourcing, finished goods) are in controllers/task.controller.ts and controllers/workOrder.controller.ts.
//
// Every write runs in ONE transaction that locks the work order and then the task(s) (SELECT … FOR UPDATE) — all
// writes of a work order queue behind each other, so double clicks and retries cannot double-count. Task,
// operation and work order totals are recomputed from the piece rows in the same transaction (recomputeWorkOrder).
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, like, lt, ne, notInArray, or, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { db } from '@/config/database'
import {
  workOrders, jobCards, routingOperations, operations, machines, employees, users,
  productionLots, productionPieces, pieceOperations, lotTasks, jobTimeLogs, jobCardLogs,
  finishedGoods, systemConfigs, ncProgramVersions, type ActivityType,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { bookScrapForCompletedWorkOrder } from '@/modules/scrap/scrapProduction'
import { generateNumber } from '@/utils/numberSequence'
import { emitToRoom } from '@/sockets'
import type { Db } from '@/modules/engineering/drawingLinks'
import { resolveShiftId, closeOpenDowntime, type Actor } from '@/modules/shopfloor/shopfloorOps'
import {
  classifyPiece, initialFirstOff, nextWoStatus, TERMINAL_TASK, FIRST_OFF_REUSABLE, type TaskPieceState,
} from './taskRules'
import { trialView, pieceLockReason, trialQtyFor } from './trialBatch'

export type Task = typeof lotTasks.$inferSelect
export type WoStatus = typeof workOrders.$inferSelect['status']

export const MAX_LOT_PIECES = 5000
export const SETUP_ACTIVITIES: ActivityType[] = ['SETUP', 'FIRST_PIECE']
/** Per-piece activities: naming a piece that is not started yet starts it */
export const PIECE_ACTIVITIES: ActivityType[] = ['LOADING', 'CYCLE', 'UNLOADING', 'INSPECTION', 'DEBURRING']
/** Activity names used in messages to the operator */
export const ACTIVITY_TEXT: Record<ActivityType, string> = {
  SETUP: 'setup', FIRST_PIECE: 'first-off', LOADING: 'loading', CYCLE: 'cycle', UNLOADING: 'unloading',
  INSPECTION: 'inspection', DEBURRING: 'deburring', TOOL_CHANGE: 'tool change', WAITING: 'waiting', OTHER: 'other',
}

export const STATE_TEXT: Record<TaskPieceState, string> = {
  READY: 'ready',
  WAITING: 'not OK at the previous operation yet',
  REJECTED_EARLIER: 'rejected at another operation',
  IN_PROCESS: 'in process',
  OK: 'already OK here',
  REJECTED: 'already rejected here',
  REWORK: 'in rework',
  AT_VENDOR: 'at the vendor',
}

export const WO_BLOCK_TEXT: Partial<Record<WoStatus, string>> = {
  PLANNED: 'is not released yet',
  ON_HOLD: 'is on hold — resume it first',
  CANCELLED: 'is cancelled',
  CLOSED: 'is closed',
  COMPLETED: 'is completed',
}

/** Live updates for every screen showing this work (board, machine queues, operator tablets, dashboard) */
export const announce = (event: string, data: Record<string, unknown>) => {
  emitToRoom('production', event, data)
  emitToRoom('shopfloor', event, data)
  emitToRoom('dashboard', event, data)
}

const seconds = (from: Date, to: Date) => Math.max(0, Math.round((to.getTime() - from.getTime()) / 100) / 10)
export const listNos = (nos: number[]) => (nos.length > 6 ? `${nos.slice(0, 6).join(', ')} …` : nos.join(', '))

// ── Locks & context ──────────────────────────────────────────────────────────

export const lockWorkOrder = async (tx: Db, woId: string) => {
  const [wo] = await tx
    .select({
      id: workOrders.id, woNo: workOrders.woNo, itemId: workOrders.itemId, qty: workOrders.qty, status: workOrders.status,
      notes: workOrders.notes, lotNo: workOrders.lotNo,
    })
    .from(workOrders)
    .where(eq(workOrders.id, woId))
    .for('update')
  if (!wo) throw new AppError('Work order not found', 404)
  return wo
}

export const assertWoOpen = (wo: { woNo: string; status: WoStatus }) => {
  const text = WO_BLOCK_TEXT[wo.status]
  if (text) throw new AppError(`Work order ${wo.woNo} ${text}`, 409)
}

export const assertTaskOpen = (task: Task, action: string) => {
  if (TERMINAL_TASK.includes(task.status)) {
    throw new AppError(`Task ${task.taskNo} is ${task.status === 'DONE' ? 'finished' : 'cancelled'} — it cannot be ${action}`, 409)
  }
}

/** Operators may only act on their own tasks (or ones nobody has yet); supervisors on any. */
export const assertTaskOwner = async (tx: Db, task: Task, actor: Actor) => {
  if (actor.enforceOwner && task.operatorId && task.operatorId !== actor.operatorId) {
    const [e] = await tx.select({ name: employees.name }).from(employees).where(eq(employees.id, task.operatorId)).limit(1)
    throw new AppError(`Task ${task.taskNo} is assigned to ${e?.name ?? 'another operator'}`, 409)  // 409, not 403: the web app sends every 403 to the 'no access' page
  }
}

/** The operation (job card) of a task with its routing step. */
export const loadOperation = async (tx: Db, jobCardId: string) => {
  const [op] = await tx
    .select({
      id: jobCards.id, jcNo: jobCards.jcNo, woId: jobCards.woId, sequence: jobCards.sequence,
      routingOperationId: jobCards.routingOperationId, isExternal: jobCards.isExternal, workType: jobCards.workType, vendorDays: routingOperations.vendorDays,
      skippedAt: jobCards.skippedAt, heldAt: jobCards.heldAt, holdReason: jobCards.holdReason,
      machineType: routingOperations.machineType, operationName: operations.name, operationType: operations.operationType,
    })
    .from(jobCards)
    .leftJoin(routingOperations, eq(jobCards.routingOperationId, routingOperations.id))
    .leftJoin(operations, eq(jobCards.operationId, operations.id))
    .where(eq(jobCards.id, jobCardId))
    .limit(1)
  if (!op) throw new AppError('Operation not found', 404)
  return op
}
export type Operation = Awaited<ReturnType<typeof loadOperation>>

export interface ContextOptions {
  /** Allowed while the work order is on hold / cancelled (actions that only stop work) */
  anyWoStatus?: boolean
  /** Allowed on a finished / cancelled task */
  anyTaskStatus?: boolean
}

/** Locks the task's work order, then the task; checks both may still change. */
export const lockTask = async (tx: Db, taskId: string, action: string, opts: ContextOptions = {}) => {
  const [ref] = await tx.select({ woId: lotTasks.woId }).from(lotTasks).where(eq(lotTasks.id, taskId)).limit(1)
  if (!ref) throw new AppError('Task not found', 404)
  const wo = await lockWorkOrder(tx, ref.woId)
  const [task] = await tx.select().from(lotTasks).where(eq(lotTasks.id, taskId)).for('update')
  if (!task) throw new AppError('Task not found', 404)
  if (!opts.anyWoStatus) assertWoOpen(wo)
  if (!opts.anyTaskStatus) assertTaskOpen(task, action)
  const op = await loadOperation(tx, task.jobCardId)
  // A skipped operation takes no more work; a held one takes nothing new until it is released
  if (op.skippedAt && !opts.anyTaskStatus) throw new AppError(`${op.jcNo} is skipped on this work order — nothing more is done there`, 409)
  if (op.heldAt && HELD_BLOCKS.includes(action)) {
    throw new AppError(`${op.jcNo} is on hold${op.holdReason ? `: ${op.holdReason}` : ''} — release it on the work order first`, 409)
  }
  return { wo, task, op }
}

/** What a held operation refuses: anything that starts or moves work there */
const HELD_BLOCKS = ['started', 'taken', 'resumed', 'worked on', 'timed', 'sent']

/** Locks several tasks of one work order (in id order, so two requests never wait on each other). */
export const lockTasks = async (tx: Db, taskIds: string[]) => {
  const rows = await tx.select().from(lotTasks).where(inArray(lotTasks.id, taskIds)).orderBy(asc(lotTasks.id)).for('update')
  return taskIds.map((id) => {
    const t = rows.find(r => r.id === id)
    if (!t) throw new AppError('Task not found', 404)
    return t
  })
}

/** Ref printed on NCRs / tickets: operation job card + task */
export const refOf = (op: Operation, task: Task) => `${op.jcNo} / ${task.taskNo}`

// ── Pieces of a task ─────────────────────────────────────────────────────────

/**
 * The operation before this one (next lower sequence, in-house or external); null = first operation. Skipped
 * operations are out of the route: the pieces come from the operation before them.
 */
export const previousJobCardId = async (tx: Db, woId: string, sequence: number) => {
  const [p] = await tx.select({ id: jobCards.id }).from(jobCards)
    .where(and(eq(jobCards.woId, woId), lt(jobCards.sequence, sequence), isNull(jobCards.skippedAt)))
    .orderBy(desc(jobCards.sequence)).limit(1)
  return p?.id ?? null
}

/** The last operation of the route (not skipped): pieces OK there are finished */
export const lastJobCardId = async (tx: Db, woId: string) => {
  const [p] = await tx.select({ id: jobCards.id }).from(jobCards).where(and(eq(jobCards.woId, woId), isNull(jobCards.skippedAt)))
    .orderBy(desc(jobCards.sequence)).limit(1)
  return p?.id ?? null
}

const prevOps = alias(pieceOperations, 'prev_ops')

/** Pieces of a task (optionally only some) with their state here. */
export const taskPieces = async (tx: Db, task: Pick<Task, 'id' | 'woId' | 'sequence'>, pieceIds?: string[]) => {
  if (pieceIds && !pieceIds.length) return []
  const prevId = await previousJobCardId(tx, task.woId, task.sequence)
  const rows = await tx
    .select({
      opId: pieceOperations.id, pieceId: pieceOperations.pieceId, opStatus: pieceOperations.status,
      startedAt: pieceOperations.startedAt, completedAt: pieceOperations.completedAt, rejectReason: pieceOperations.rejectReason,
      pieceNo: productionPieces.pieceNo, serialNo: productionPieces.serialNo, lotId: productionPieces.lotId,
      pieceStatus: productionPieces.status, prevStatus: prevOps.status,
    })
    .from(pieceOperations)
    .innerJoin(productionPieces, eq(pieceOperations.pieceId, productionPieces.id))
    .leftJoin(prevOps, and(eq(prevOps.pieceId, pieceOperations.pieceId), prevId ? eq(prevOps.jobCardId, prevId) : sql`false`))
    .where(and(eq(pieceOperations.taskId, task.id), pieceIds ? inArray(pieceOperations.pieceId, pieceIds) : undefined))
    .orderBy(asc(productionPieces.pieceNo))
  return rows.map(r => ({
    ...r,
    state: classifyPiece({ opStatus: r.opStatus, pieceStatus: r.pieceStatus, prevStatus: r.prevStatus, hasPrev: !!prevId }),
  }))
}
export type TaskPiece = Awaited<ReturnType<typeof taskPieces>>[number]

/**
 * The requested pieces of the task, all in an allowed state — else a message naming the pieces. Pieces in a
 * `skip` state (already done this way: a double click / retry) are left out instead.
 */
export const pickPieces = (task: Task, rows: TaskPiece[], pieceIds: string[], allowed: TaskPieceState[], verb: string, skip: TaskPieceState[] = []) => {
  const wanted = new Set(pieceIds)
  const found = rows.filter(r => wanted.has(r.pieceId))
  if (found.length < wanted.size) {
    throw new AppError(`${wanted.size - found.length} of the selected pieces are not in task ${task.taskNo}`, 422)
  }
  const todo = found.filter(r => !skip.includes(r.state))
  const bad = todo.filter(r => !allowed.includes(r.state))
  if (bad.length) {
    const state = bad[0].state
    const same = bad.filter(b => b.state === state).map(b => b.pieceNo)
    throw new AppError(`${same.length === 1 ? 'Piece' : 'Pieces'} ${listNos(same)} ${same.length === 1 ? 'is' : 'are'} ${STATE_TEXT[state]} — cannot be ${verb}`, 422)
  }
  return { todo, skipped: found.length - todo.length }
}

export const firstOffBlockText = (task: Task) => {
  switch (task.firstOffStatus) {
    case 'PENDING': return `First-off of ${task.taskNo} is not approved — request the first-off with the first piece`
    case 'REQUESTED': return `First-off of ${task.taskNo} is waiting for QC — pieces can be recorded OK once it is approved`
    case 'REJECTED': return `First-off of ${task.taskNo} was rejected — correct the setup and request it again`
    default: return `First-off of ${task.taskNo} is not cleared`
  }
}

// ── Machines, operators, timers ──────────────────────────────────────────────

/** Active machine, of the operation's machine type when the routing step names one. */
/** Highest pocket used by the tools of a routing step ("T03" / "3" → 3), null when none is numbered */
export const highestPocketSql = (routingOperationId: SQL | string) => sql<number | null>`(
  select max(nullif(regexp_replace(upper(trim(ot.tool_position)), '^T?0*', ''), '')::int) from operation_tools ot
  where ot.routing_operation_id = ${routingOperationId} and trim(ot.tool_position) ~* '^T?0*[0-9]+$')`

/**
 * A setup (job card) needs as many tool pockets as its highest numbered pocket: a machine with fewer (its "Tool
 * pockets" set in Machines) cannot take it. No count on the machine, or no numbered pocket in the setup = no check.
 */
export const assertPockets = async (tx: Db, machineId: string, jobCardId: string) => {
  const [r] = await tx.select({
    code: machines.code, pockets: machines.toolMagazineCapacity,
    needed: highestPocketSql(sql`(select jc.routing_operation_id from job_cards jc where jc.id = ${jobCardId})`),
  }).from(machines).where(eq(machines.id, machineId)).limit(1)
  if (r?.pockets && r.needed && r.needed > r.pockets) {
    throw new AppError(`${r.code} has ${r.pockets} tool pockets, but this setup uses pocket ${r.needed} — pick a machine with more pockets, or move the tools to lower pockets in the routing`, 422)
  }
}

/**
 * The machine exists and is active. Its type must match the operation's — except for an "Other" operation (any
 * machine does it) and when the planner chooses (anyType): planning can put work on any machine, the tablet can't.
 */
export const checkMachine = async (tx: Db, machineId: string, machineType: string | null, opts: { anyType?: boolean } = {}) => {
  const [m] = await tx
    .select({ id: machines.id, code: machines.code, name: machines.name, machineType: machines.machineType, isActive: machines.isActive })
    .from(machines).where(eq(machines.id, machineId)).limit(1)
  if (!m) throw new AppError('Machine not found', 404)
  if (!m.isActive) throw new AppError(`Machine ${m.code} is not active`, 422)
  if (machineType && machineType !== 'OTHER' && !opts.anyType && m.machineType !== machineType) {
    throw new AppError(`${m.code} is a ${m.machineType} machine — this operation needs a ${machineType}`, 422)
  }
  return m
}

export const checkOperator = async (tx: Db, operatorId: string) => {
  const [e] = await tx.select({ id: employees.id, name: employees.name, isActive: employees.isActive })
    .from(employees).where(eq(employees.id, operatorId)).limit(1)
  if (!e) throw new AppError('Operator not found', 404)
  if (!e.isActive) throw new AppError(`${e.name} is not an active employee`, 422)
  return e
}

/** Rank after the last task in the machine's queue. */
export const nextQueueRank = async (tx: Db, machineId: string) => {
  const [r] = await tx.select({ max: sql<number | null>`max(${lotTasks.queueRank})` }).from(lotTasks)
    .where(and(eq(lotTasks.machineId, machineId), notInArray(lotTasks.status, TERMINAL_TASK)))
  return r?.max === null || r?.max === undefined ? 0 : Number(r.max) + 1
}

/** Machine back to IDLE once nothing runs on it any more (a breakdown / maintenance status stays). */
export const refreshMachine = async (tx: Db, machineId: string | null) => {
  if (!machineId) return
  const [busyTask] = await tx.select({ id: lotTasks.id }).from(lotTasks)
    .where(and(eq(lotTasks.machineId, machineId), eq(lotTasks.status, 'IN_PROGRESS'))).limit(1)
  const [busyCard] = busyTask ? [busyTask] : await tx.select({ id: jobCards.id }).from(jobCards)
    .where(and(eq(jobCards.machineId, machineId), eq(jobCards.status, 'IN_PROGRESS'))).limit(1)
  if (!busyCard) {
    await tx.update(machines).set({ currentStatus: 'IDLE' }).where(and(eq(machines.id, machineId), eq(machines.currentStatus, 'RUNNING')))
  }
}

/** Ends the running activity of a task (if any) — never before it started. Returns when it ended (null: none ran). */
export const closeTaskActivity = async (tx: Db, taskId: string, reason: string, at = new Date()) => {
  const open = await tx.select({ id: jobTimeLogs.id, startedAt: jobTimeLogs.startedAt }).from(jobTimeLogs)
    .where(and(eq(jobTimeLogs.taskId, taskId), isNull(jobTimeLogs.endedAt)))
  let endedAt: Date | null = null
  for (const o of open) {
    const end = o.startedAt > at ? o.startedAt : at
    await tx.update(jobTimeLogs)
      .set({ endedAt: end, durationSec: String(seconds(o.startedAt, end)), endReason: reason })
      .where(eq(jobTimeLogs.id, o.id))
    if (!endedAt || end > endedAt) endedAt = end
  }
  return endedAt
}

/** How far a tablet's tap time may be from the server's clock and still be used (slow network, clock drift) */
const TAP_TOLERANCE_MS = 2 * 60_000
/** How old a tap replayed from the tablet's offline outbox may be (a shift without network) */
const OFFLINE_REPLAY_MS = 12 * 3_600_000
/**
 * When the operator tapped a timer: the tablet's time when plausible, else now. A tap replayed from the offline
 * outbox (replay = the request has an Idempotency-Key) keeps its time up to 12 hours back — never in the future.
 */
export const tapTime = (clientAt?: Date | null, replay = false) => {
  const now = Date.now()
  const t = clientAt?.getTime()
  if (t === undefined || Number.isNaN(t)) return new Date(now)
  const ok = replay ? t <= now + TAP_TOLERANCE_MS && now - t <= OFFLINE_REPLAY_MS : Math.abs(now - t) <= TAP_TOLERANCE_MS
  return ok ? new Date(Math.min(t, now)) : new Date(now)
}

/**
 * A tap time used for a log: never in the future, never before the end of the task's latest closed log — a tap
 * that reached the server late (or after a stop) cannot make logs overlap.
 */
export const clampTap = async (tx: Db, taskId: string, at: Date) => {
  const now = new Date()
  const t = at > now ? now : at
  const [last] = await tx.select({ endedAt: jobTimeLogs.endedAt }).from(jobTimeLogs)
    .where(and(eq(jobTimeLogs.taskId, taskId), isNotNull(jobTimeLogs.endedAt)))
    .orderBy(desc(jobTimeLogs.endedAt)).limit(1)
  return last?.endedAt && last.endedAt > t ? last.endedAt : t
}

/** When the task was last paused (its PAUSE entry in job_card_logs, see logJobAction); null = not known. */
export const pausedSince = async (tx: Db, task: Task) => {
  const tag = `Task ${task.taskNo}`
  const [p] = await tx.select({ at: jobCardLogs.timestamp }).from(jobCardLogs)
    .where(and(
      eq(jobCardLogs.jobCardId, task.jobCardId), eq(jobCardLogs.action, 'PAUSE'),
      or(eq(jobCardLogs.notes, tag), like(jobCardLogs.notes, `${tag}: %`)),
    ))
    .orderBy(desc(jobCardLogs.timestamp)).limit(1)
  return p?.at ?? null
}

/** job_card_logs keeps START / PAUSE / RESUME / COMPLETE per operation (reports, OEE) — needs shift + machine. */
export const logJobAction = async (
  tx: Db, task: Task, a: { operatorId: string; machineId: string | null; shiftId: string | null; action: 'START' | 'PAUSE' | 'RESUME' | 'COMPLETE'; notes?: string | null },
) => {
  if (!a.machineId || !a.shiftId) return
  await tx.insert(jobCardLogs).values({
    jobCardId: task.jobCardId, operatorId: a.operatorId, machineId: a.machineId, shiftId: a.shiftId,
    action: a.action, timestamp: new Date(), notes: [`Task ${task.taskNo}`, a.notes].filter(Boolean).join(': '),
  })
}

export const shiftOf = (operatorId: string) => resolveShiftId(operatorId)
export const shiftOrNull = (operatorId: string) => resolveShiftId(operatorId).catch(() => null)

// ── Totals ───────────────────────────────────────────────────────────────────

/**
 * Recomputes, from the piece rows, the counters of every task of the work order, its operations (good / reject
 * qty, status) and the work order (qty completed / rejected, status), and the lot statuses. A work order whose
 * pieces are all done becomes COMPLETED and its open tasks DONE.
 */
export const recomputeWorkOrder = async (tx: Db, woId: string) => {
  const now = new Date()
  await tx.execute(sql`
    UPDATE lot_tasks t SET (planned_qty, qty_ok, qty_rejected, qty_rework) = (
      SELECT count(*) FILTER (WHERE NOT (po.status = 'QUEUED' AND pp.status IN ('REJECTED', 'SCRAPPED')))::int,
             count(*) FILTER (WHERE po.status = 'OK')::int,
             count(*) FILTER (WHERE po.status = 'REJECTED')::int,
             count(*) FILTER (WHERE po.status = 'REWORK')::int
      FROM piece_operations po JOIN production_pieces pp ON pp.id = po.piece_id
      WHERE po.task_id = t.id)
    WHERE t.wo_id = ${woId}`)

  const lastId = await lastJobCardId(tx, woId)
  const [pieces] = await tx
    .select({
      total: sql<number>`count(*)::int`,
      open: sql<number>`count(*) FILTER (WHERE ${productionPieces.status} IN ('IN_PROCESS', 'REWORK'))::int`,
      rejected: sql<number>`count(*) FILTER (WHERE ${productionPieces.status} IN ('REJECTED', 'SCRAPPED'))::int`,
    })
    .from(productionPieces)
    .innerJoin(productionLots, eq(productionPieces.lotId, productionLots.id))
    .where(eq(productionLots.woId, woId))
  const [okLast] = lastId
    ? await tx.select({ n: sql<number>`count(*)::int` }).from(pieceOperations)
      .where(and(eq(pieceOperations.jobCardId, lastId), eq(pieceOperations.status, 'OK')))
    : [{ n: 0 }]
  const [started] = await tx.select({ n: sql<number>`count(*)::int` }).from(lotTasks)
    .where(and(eq(lotTasks.woId, woId), isNotNull(lotTasks.startedAt)))
  const [wo] = await tx.select({ status: workOrders.status }).from(workOrders).where(eq(workOrders.id, woId)).limit(1)

  const status = nextWoStatus(wo.status, {
    totalPieces: Number(pieces?.total ?? 0), openPieces: Number(pieces?.open ?? 0), anyStarted: Number(started?.n ?? 0) > 0,
  }) as WoStatus
  await tx.update(workOrders)
    .set({ qtyCompleted: String(Number(okLast?.n ?? 0)), qtyRejected: String(Number(pieces?.rejected ?? 0)), status })
    .where(eq(workOrders.id, woId))

  // Every piece done: the tasks still open have nothing left to do
  if (status === 'COMPLETED' && wo.status !== 'COMPLETED') {
    // The work order's scrap enters the scrap inventory. In a savepoint: whatever goes wrong there (no weights, no scrap
    // type …) must never stop the work order from completing.
    try {
      await tx.transaction(async (sp) => { await bookScrapForCompletedWorkOrder(sp, woId, null) })
    } catch (err) {
      console.error('[scrap] could not book the scrap of', woId, err)
    }
    const left = await tx.update(lotTasks).set({ status: 'DONE', completedAt: now, updatedAt: now })
      .where(and(eq(lotTasks.woId, woId), notInArray(lotTasks.status, TERMINAL_TASK)))
      .returning({ id: lotTasks.id, jobCardId: lotTasks.jobCardId, machineId: lotTasks.machineId })
    for (const t of left) {
      await closeTaskActivity(tx, t.id, 'COMPLETE', now)
      if (t.machineId) await closeOpenDowntime(t.jobCardId, tx, t.machineId)
    }
    for (const m of new Set(left.map(t => t.machineId))) await refreshMachine(tx, m)
  }

  // Operations: totals of their tasks; PENDING → IN_PROGRESS → COMPLETED (all tasks done / cancelled)
  await tx.execute(sql`
    UPDATE job_cards jc SET
      good_qty = s.ok,
      reject_qty = s.rej,
      status = (CASE WHEN s.open_tasks = 0 THEN 'COMPLETED' WHEN s.started > 0 THEN 'IN_PROGRESS' ELSE 'PENDING' END)::jc_status,
      started_at = COALESCE(jc.started_at, s.first_start),
      completed_at = CASE WHEN s.open_tasks = 0 THEN COALESCE(jc.completed_at, s.last_done, ${now.toISOString()}::timestamp) ELSE NULL END
    FROM (
      SELECT t.job_card_id,
             COALESCE(sum(t.qty_ok), 0) AS ok,
             COALESCE(sum(t.qty_rejected), 0) AS rej,
             count(*) FILTER (WHERE t.status NOT IN ('DONE', 'CANCELLED')) AS open_tasks,
             count(*) FILTER (WHERE t.started_at IS NOT NULL) AS started,
             min(t.started_at) AS first_start,
             max(t.completed_at) AS last_done
      FROM lot_tasks t WHERE t.wo_id = ${woId} GROUP BY t.job_card_id
    ) s
    WHERE jc.id = s.job_card_id`)

  // Lots: COMPLETED once no piece is open, IN_PROCESS once one started anywhere
  await tx.execute(sql`
    UPDATE production_lots l SET status = (CASE
      WHEN NOT EXISTS (SELECT 1 FROM production_pieces p WHERE p.lot_id = l.id AND p.status IN ('IN_PROCESS', 'REWORK')) THEN 'COMPLETED'
      WHEN EXISTS (SELECT 1 FROM piece_operations po JOIN production_pieces p ON p.id = po.piece_id
                   WHERE p.lot_id = l.id AND po.status <> 'QUEUED') THEN 'IN_PROCESS'
      ELSE 'OPEN' END)::production_lot_status
    WHERE l.wo_id = ${woId} AND l.status <> 'ON_HOLD'`)

  return { status, qtyCompleted: Number(okLast?.n ?? 0), qtyRejected: Number(pieces?.rejected ?? 0) }
}

// ── Trial batch (first N pieces) ─────────────────────────────────────────────

/** Shop-wide default size of the trial batch (system_configs production.first_off_qty); null = not set → 5 */
export const shopTrialQty = async (tx: Db = db): Promise<number | null> => {
  const [row] = await tx.select({ v: systemConfigs.configValue }).from(systemConfigs).where(eq(systemConfigs.configKey, 'production.first_off_qty')).limit(1)
  const n = row?.v === undefined || row?.v === null || row.v === '' ? NaN : Number(row.v)
  return Number.isFinite(n) ? n : null
}

/** The trial of a task as the operator and the rules see it. */
export const taskTrial = (task: Pick<Task, 'trialQty' | 'firstOffStatus'>, rows: TaskPiece[]) =>
  trialView({
    qty: task.trialQty,
    firstOff: task.firstOffStatus,
    pieces: rows.map(r => ({ pieceId: r.pieceId, pieceNo: r.pieceNo, state: r.state })),
  })

/**
 * Pieces outside the trial batch cannot be started or recorded until the setting approval is APPROVED.
 * Throws a message naming the pieces; `pieceIds` are the pieces the action is about.
 */
export const assertNotLocked = (task: Task, rows: TaskPiece[], pieceIds: string[]) => {
  const trial = taskTrial(task, rows)
  if (trial.status === 'NOT_REQUIRED' || trial.status === 'APPROVED') return
  const locked = rows.filter(r => pieceIds.includes(r.pieceId) && pieceLockReason({ trial, pieceId: r.pieceId }))
  if (!locked.length) return
  const nos = locked.map(r => r.pieceNo).sort((a, b) => a - b)
  throw new AppError(`${nos.length === 1 ? 'Piece' : 'Pieces'} ${listNos(nos)} cannot be worked on yet — ${pieceLockReason({ trial, pieceId: locked[0].pieceId })!.toLowerCase()}`, 409)
}

// ── Mode ─────────────────────────────────────────────────────────────────────

export type WoMode = 'tasks' | 'legacy'

/** 'legacy' = released before tasks existed (job cards, no tasks): the old job-card screens and flows apply. */
export const workOrderMode = async (woId: string, tx: Db = db): Promise<WoMode> => {
  const [t] = await tx.select({ id: lotTasks.id }).from(lotTasks).where(eq(lotTasks.woId, woId)).limit(1)
  if (t) return 'tasks'
  const [jc] = await tx.select({ id: jobCards.id }).from(jobCards).where(eq(jobCards.woId, woId)).limit(1)
  return jc ? 'legacy' : 'tasks'
}

/** 'tasks' when the job card's operation is planned in tasks. */
export const workOrderModeOfJobCard = async (jobCardId: string): Promise<WoMode> => {
  const [t] = await db.select({ id: lotTasks.id }).from(lotTasks).where(eq(lotTasks.jobCardId, jobCardId)).limit(1)
  return t ? 'tasks' : 'legacy'
}

export const assertTaskMode = async (tx: Db, wo: { id: string; woNo: string }) => {
  if ((await workOrderMode(wo.id, tx)) === 'legacy') {
    throw new AppError(`${wo.woNo} was released before tasks existed — use its job cards (older screens) instead`, 409)
  }
}

// ── Release ──────────────────────────────────────────────────────────────────

export interface TaskOp {
  jobCardId: string; sequence: number; isExternal: boolean; vendorId: string | null; operationType: string | null
  /** MACHINE | MANUAL | OUTSIDE (job_cards.work_type) */
  workType?: string | null
  /** routing_operations.setting_approval_required (the step's toggle; undefined = on) */
  settingApprovalRequired?: boolean | null
  /** routing_operations.first_off_qty of the step (null = shop default) */
  firstOffQty?: number | null
}

/** One task per operation holding all the pieces (QUEUED). */
export const createLotTasks = async (tx: Db, woId: string, lotId: string, pieceIds: string[], ops: TaskOp[]) => {
  const created: { id: string; taskNo: string; jobCardId: string }[] = []
  const shopQty = await shopTrialQty(tx)
  const proveOut = await proveOutJobCards(tx, ops.map(o => o.jobCardId))
  for (const op of ops) {
    // A prove-out run (the job card runs an NC draft sent for prove-out) always waits for its first-off approval:
    // that approval is what proves the program, whatever the shop's setting approval switch says
    const firstOff = proveOut.has(op.jobCardId) ? 'PENDING' : initialFirstOff(op)
    const taskNo = await generateNumber('LOT_TASK', tx)
    const [task] = await tx.insert(lotTasks).values({
      taskNo, woId, jobCardId: op.jobCardId, lotId, sequence: op.sequence, status: 'OPEN',
      plannedQty: pieceIds.length, firstOffStatus: firstOff, isExternal: op.isExternal, vendorId: op.vendorId,
      trialQty: trialQtyFor({ required: proveOut.has(op.jobCardId) || op.settingApprovalRequired, stepQty: op.firstOffQty, shopQty, noSetup: firstOff === 'NOT_REQUIRED', pieces: pieceIds.length }),
    }).returning({ id: lotTasks.id, taskNo: lotTasks.taskNo, jobCardId: lotTasks.jobCardId })
    const rows = pieceIds.map(pieceId => ({ pieceId, jobCardId: op.jobCardId, taskId: task.id, status: 'QUEUED' as const }))
    for (let i = 0; i < rows.length; i += 1000) await tx.insert(pieceOperations).values(rows.slice(i, i + 1000))
    created.push(task)
  }
  return created
}

/** Job cards (of these) that run an NC draft sent for prove-out — see ncProgramVersions.sendForProveOut */
const proveOutJobCards = async (tx: Db, jobCardIds: string[]) => {
  if (!jobCardIds.length) return new Set<string>()
  const rows = await tx.select({ id: jobCards.id }).from(jobCards)
    .innerJoin(ncProgramVersions, eq(jobCards.ncProgramVersionId, ncProgramVersions.id))
    .where(and(inArray(jobCards.id, jobCardIds), eq(ncProgramVersions.status, 'DRAFT'), isNotNull(ncProgramVersions.trialRequestedAt)))
  return new Set(rows.map(r => r.id))
}

/** The operations of a work order, as needed to create tasks for a lot. */
const taskOpsOf = async (tx: Db, woId: string): Promise<TaskOp[]> =>
  tx.select({
    jobCardId: jobCards.id, sequence: jobCards.sequence, isExternal: jobCards.isExternal, workType: jobCards.workType, vendorId: jobCards.vendorId,
    operationType: operations.operationType, firstOffQty: routingOperations.firstOffQty,
    settingApprovalRequired: routingOperations.settingApprovalRequired,
  })
    .from(jobCards)
    .leftJoin(operations, eq(jobCards.operationId, operations.id))
    .leftJoin(routingOperations, eq(jobCards.routingOperationId, routingOperations.id))
    .where(eq(jobCards.woId, woId))
    .orderBy(asc(jobCards.sequence))

/**
 * A lot added later to a task-based work order (production lots screen) gets its own task at every operation.
 * Called inside the lot's transaction; no-op for legacy work orders.
 */
export const addTasksForNewLot = async (tx: Db, woId: string, lotId: string, pieceIds: string[]) => {
  // Locked first, then checked: a completion / cancel / hold that committed meanwhile is seen here
  const wo = await lockWorkOrder(tx, woId)
  const [t] = await tx.select({ id: lotTasks.id }).from(lotTasks).where(eq(lotTasks.woId, woId)).limit(1)
  if (!t) return []
  if (wo.status !== 'RELEASED' && wo.status !== 'IN_PROGRESS') {
    throw new AppError(`Lots can be added to a released work order (this one is ${wo.status})`, 409)
  }
  const created = await createLotTasks(tx, woId, lotId, pieceIds, await taskOpsOf(tx, woId))
  await recomputeWorkOrder(tx, woId)
  return created
}

// ── Finished goods ───────────────────────────────────────────────────────────

/** Per lot: pieces OK at the last operation and how many of them are already in finished goods. */
export const finishedGoodsRoom = async (tx: Db, woId: string) => {
  const lastId = await lastJobCardId(tx, woId)
  const lots = await tx.select({ id: productionLots.id, lotNo: productionLots.lotNo }).from(productionLots)
    .where(eq(productionLots.woId, woId)).orderBy(asc(productionLots.createdAt))
  const ok = lastId
    ? await tx.select({ lotId: productionPieces.lotId, n: sql<number>`count(*)::int` })
      .from(pieceOperations)
      .innerJoin(productionPieces, eq(pieceOperations.pieceId, productionPieces.id))
      .where(and(eq(pieceOperations.jobCardId, lastId), eq(pieceOperations.status, 'OK')))
      .groupBy(productionPieces.lotId)
    : []
  const moved = await tx.select({ lotNo: finishedGoods.lotNo, qty: sql<string>`coalesce(sum(${finishedGoods.qty}), 0)` })
    .from(finishedGoods).where(eq(finishedGoods.woId, woId)).groupBy(finishedGoods.lotNo)
  const perLot = lots.map(l => {
    const okQty = Number(ok.find(o => o.lotId === l.id)?.n ?? 0)
    const movedQty = Number(moved.find(m => m.lotNo === l.lotNo)?.qty ?? 0)
    return { ...l, okQty, movedQty, available: Math.max(0, okQty - movedQty) }
  })
  return {
    lastJobCardId: lastId,
    perLot,
    moved: perLot.reduce((s, l) => s + l.movedQty, 0),
    available: perLot.reduce((s, l) => s + l.available, 0),
  }
}

export const finishedGoodsSummary = async (woId: string) => {
  const r = await finishedGoodsRoom(db, woId)
  return { moved: r.moved, available: r.available }
}

// ── Task planning helpers (split, move, merge) ───────────────────────────────

/** New task of the same operation and lot for some not-started pieces (e.g. 60 of 100 to another machine). */
export const splitOff = async (
  tx: Db, task: Task, pieces: TaskPiece[], opts: { machineId?: string | null; operatorId?: string | null; userId?: string | null; note: string },
) => {
  const now = new Date()
  const taskNo = await generateNumber('LOT_TASK', tx)
  const [created] = await tx.insert(lotTasks).values({
    taskNo, woId: task.woId, jobCardId: task.jobCardId, lotId: task.lotId, sequence: task.sequence,
    machineId: opts.machineId ?? null, operatorId: opts.operatorId ?? null,
    queueRank: opts.machineId ? await nextQueueRank(tx, opts.machineId) : 0,
    status: opts.machineId ? 'ASSIGNED' : 'OPEN',
    plannedQty: pieces.length,
    // A new task is a new setup — unless the step needs none
    firstOffStatus: task.firstOffStatus === 'NOT_REQUIRED' ? 'NOT_REQUIRED' : 'PENDING',
    // A split-off task is a new setup: its own trial, as big as the task it came from (never more than its pieces)
    trialQty: task.firstOffStatus === 'NOT_REQUIRED' ? 0 : Math.min(task.trialQty, pieces.length),
    isExternal: task.isExternal, vendorId: task.vendorId,
    assignedBy: opts.machineId || opts.operatorId ? opts.userId ?? null : null,
    assignedAt: opts.machineId || opts.operatorId ? now : null,
    notes: opts.note,
  }).returning({ id: lotTasks.id, taskNo: lotTasks.taskNo, status: lotTasks.status })
  await tx.update(pieceOperations).set({ taskId: created.id }).where(inArray(pieceOperations.id, pieces.map(p => p.opId)))
  return created
}

/** Source and target tasks: same operation and lot, both still open. */
export const assertSameOperation = (a: Task, b: Task) => {
  if (a.id === b.id) throw new AppError('Choose another task', 422)
  if (a.jobCardId !== b.jobCardId) throw new AppError(`${a.taskNo} and ${b.taskNo} are not at the same operation`, 422)
  if (a.lotId !== b.lotId) throw new AppError(`${a.taskNo} and ${b.taskNo} are of different lots — pieces stay with their lot`, 422)
  for (const t of [a, b]) assertTaskOpen(t, 'changed')
}

/**
 * A task left without any piece that never started is cancelled. A task not started yet whose only pieces left
 * were rejected at another operation (REJECTED_EARLIER — nothing to do here) counts as empty too.
 */
export const cancelIfEmpty = async (tx: Db, task: Task) => {
  const [{ n, live }] = await tx.select({
    n: count(),
    live: sql<number>`count(*) FILTER (WHERE NOT (${pieceOperations.status} = 'QUEUED' AND ${productionPieces.status} IN ('REJECTED', 'SCRAPPED')))::int`,
  }).from(pieceOperations)
    .innerJoin(productionPieces, eq(pieceOperations.pieceId, productionPieces.id))
    .where(eq(pieceOperations.taskId, task.id))
  const neverStarted = !task.startedAt && (task.status === 'OPEN' || task.status === 'ASSIGNED')
  if (Number(n) > 0 && !(neverStarted && Number(live) === 0)) return false
  await tx.update(lotTasks).set({ status: task.startedAt ? 'DONE' : 'CANCELLED', completedAt: task.startedAt ? new Date() : null, updatedAt: new Date() })
    .where(eq(lotTasks.id, task.id))
  await closeTaskActivity(tx, task.id, 'STOP')
  if (task.machineId) {
    await closeOpenDowntime(task.jobCardId, tx, task.machineId)
    await refreshMachine(tx, task.machineId)
  }
  return true
}

// ── Running a task: helpers ──────────────────────────────────────────────────

/** The machine's last task (nothing in between) of the same routing step with a cleared first-off. */
export const reusableFirstOff = async (tx: Db, task: Task, op: Operation, machineId: string) => {
  if (!op.routingOperationId) return null
  const [last] = await tx
    .select({ id: lotTasks.id, taskNo: lotTasks.taskNo, firstOffStatus: lotTasks.firstOffStatus, routingOperationId: jobCards.routingOperationId })
    .from(lotTasks)
    .innerJoin(jobCards, eq(lotTasks.jobCardId, jobCards.id))
    .where(and(eq(lotTasks.machineId, machineId), ne(lotTasks.id, task.id), isNotNull(lotTasks.startedAt)))
    .orderBy(desc(lotTasks.startedAt))
    .limit(1)
  return last && last.routingOperationId === op.routingOperationId && FIRST_OFF_REUSABLE.includes(last.firstOffStatus) ? last : null
}

export const resumeInTx = async (tx: Db, task: Task, actor: Actor, shiftId: string | null) => {
  const now = new Date()
  // In-house work (no machine): just running again
  if (!task.machineId) {
    await tx.update(lotTasks).set({ status: 'IN_PROGRESS', updatedAt: now }).where(eq(lotTasks.id, task.id))
    return
  }
  await closeOpenDowntime(task.jobCardId, tx, task.machineId)
  await tx.update(lotTasks).set({ status: 'IN_PROGRESS', updatedAt: now }).where(eq(lotTasks.id, task.id))
  await tx.update(machines).set({ currentStatus: 'RUNNING' }).where(eq(machines.id, task.machineId))
  await logJobAction(tx, task, { operatorId: actor.operatorId, machineId: task.machineId, shiftId, action: 'RESUME' })
}

export const assertRunnable = (task: Task, action: string, allowPaused = false) => {
  if (task.isExternal) throw new AppError(`${task.taskNo} is an outsourced step — use send / receive`, 400)
  if (task.status === 'IN_PROGRESS' || (allowPaused && task.status === 'PAUSED')) return
  throw new AppError(task.status === 'PAUSED' ? `Resume ${task.taskNo} first, then ${action}` : `Start ${task.taskNo} first, then ${action}`, 409)
}

export const serialList = (pieces: { serialNo: string }[]) =>
  `Pieces: ${pieces.slice(0, 50).map(p => p.serialNo).join(', ')}${pieces.length > 50 ? ` … (${pieces.length})` : ''}`

// ── First-off ────────────────────────────────────────────────────────────────

export const employeeOfUser = async (tx: Db, userId: string | null) => {
  if (!userId) return null
  const [u] = await tx.select({ employeeId: users.employeeId }).from(users).where(eq(users.id, userId)).limit(1)
  return u?.employeeId ?? null
}
