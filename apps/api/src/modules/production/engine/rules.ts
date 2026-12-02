// Task-based production (docs/production-tasks.md §3) — the shared part: locks, piece states, timers, totals,
// mode, and what other code calls (addTasksForNewLot from the lots screen, read models in tasks.queries.ts).
// The actions themselves (release, assign, split, take, start, pause, finish, pieces, timers, first-off,
// outsourcing, finished goods) are in controllers/task.controller.ts and controllers/workOrder.controller.ts.
//
// Every write runs in ONE transaction that locks the work order and then the task(s) (SELECT … FOR UPDATE) — all
// writes of a work order queue behind each other, so double clicks and retries cannot double-count. Task,
// operation and work order totals are recomputed from the piece rows in the same transaction (recomputeWorkOrder).
// Texts, locks, task context, pieces of a task, machines / operators / timers.
import { and, asc, desc, eq, inArray, isNotNull, isNull, like, lt, notInArray, or, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { workOrders, jobCards, routingOperations, operations, machines, employees, productionPieces, pieceOperations, lotTasks, jobTimeLogs, jobCardLogs, type ActivityType } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { emitToRoom } from '@/sockets'
import type { Db } from '@/modules/engineering/drawingLinks'
import { resolveShiftId, type Actor } from '@/modules/shopfloor/shopfloorOps'
import { classifyPiece, TERMINAL_TASK, type TaskPieceState } from '../taskRules'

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
/**
 * A job belongs to its machine, not to one operator: whoever works the machine now carries on with it (another shift,
 * a relief operator). The task passes to them — a timer still running for the one before is closed first, so the work
 * done so far stays booked on the operator who did it and everything from now on is booked on the new one.
 */
export const assertTaskOwner = async (tx: Db, task: Task, actor: Actor) => {
  if (actor.enforceOwner && task.operatorId && task.operatorId !== actor.operatorId) {
    if (!actor.operatorId) {
      const [e] = await tx.select({ name: employees.name }).from(employees).where(eq(employees.id, task.operatorId)).limit(1)
      throw new AppError(`Task ${task.taskNo} is with ${e?.name ?? 'another operator'} — sign in as an operator to continue it`, 409)
    }
    await closeTaskActivity(tx, task.id, 'HANDOVER')
    await tx.update(lotTasks).set({ operatorId: actor.operatorId, updatedAt: new Date() }).where(eq(lotTasks.id, task.id))
    task.operatorId = actor.operatorId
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
