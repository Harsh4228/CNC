// Task-based production (docs/production-tasks.md §3).
//
//   Release: operations (job cards) + 1 lot with its pieces + per operation 1 task holding every piece (QUEUED).
//   Planner: assign / split / move pieces / merge tasks, machine queue order, hold / resume / cancel, finished goods.
//   Operator: take / start / pause / resume / finish a task, start and finish pieces (OK / rejected / rework),
//             activity timers, first-off request. QC decides the first-off; a supervisor may override it.
//   Outsourced steps: send pieces to the vendor, receive them back OK / rejected.
//
// Every write runs in ONE transaction that locks the work order and then the task(s) (SELECT … FOR UPDATE) — all
// writes of a work order queue behind each other, so double clicks and retries cannot double-count. Task,
// operation and work order totals are recomputed from the piece rows in the same transaction (recomputeWorkOrder).
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, like, lt, ne, notInArray, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { db } from '@/config/database'
import {
  workOrders, jobCards, itemRoutings, routingOperations, operations, machines, employees, vendors, users,
  productionLots, productionPieces, pieceOperations, lotTasks, jobTimeLogs, jobCardLogs, firstPieceApprovals,
  finishedGoods, ncr, type ActivityType,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { generateNumber } from '@/utils/numberSequence'
import { generateJobCardQR } from '@/utils/qrcode'
import { assertItemsReleased } from '@/modules/master/itemRelease'
import { writeAudit } from '@/services/auditLog'
import { emitToRoom } from '@/sockets'
import { createNotification } from '@/modules/notifications/notifications.service'
import type { Db } from '@/modules/engineering/drawingLinks'
import {
  shopfloorService, closeOpenDowntime, openDowntime, announceDowntime, bookOutput, notifyLowTools,
  type Actor, type DowntimeReason,
} from '@/modules/shopfloor/shopfloor.service'
import {
  classifyPiece, initialFirstOff, nextWoStatus, STARTABLE, COMPLETABLE, MOVABLE, OPEN_STATES, BUSY_STATES,
  FIRST_OFF_CLEARED, FIRST_OFF_REUSABLE, TERMINAL_TASK, type TaskPieceState, type TaskStatus, type FirstOffStatus,
} from './taskRules'

type Task = typeof lotTasks.$inferSelect
type WoStatus = typeof workOrders.$inferSelect['status']

const MAX_LOT_PIECES = 5000
const SETUP_ACTIVITIES: ActivityType[] = ['SETUP', 'FIRST_PIECE']
/** Per-piece activities: naming a piece that is not started yet starts it */
const PIECE_ACTIVITIES: ActivityType[] = ['LOADING', 'CYCLE', 'UNLOADING', 'INSPECTION', 'DEBURRING']

const STATE_TEXT: Record<TaskPieceState, string> = {
  READY: 'ready',
  WAITING: 'not OK at the previous operation yet',
  REJECTED_EARLIER: 'rejected at another operation',
  IN_PROCESS: 'in process',
  OK: 'already OK here',
  REJECTED: 'already rejected here',
  REWORK: 'in rework',
  AT_VENDOR: 'at the vendor',
}

const WO_BLOCK_TEXT: Partial<Record<WoStatus, string>> = {
  PLANNED: 'is not released yet',
  ON_HOLD: 'is on hold — resume it first',
  CANCELLED: 'is cancelled',
  CLOSED: 'is closed',
  COMPLETED: 'is completed',
}

/** Live updates for every screen showing this work (board, machine queues, operator tablets, dashboard) */
const announce = (event: string, data: Record<string, unknown>) => {
  emitToRoom('production', event, data)
  emitToRoom('shopfloor', event, data)
  emitToRoom('dashboard', event, data)
}

const seconds = (from: Date, to: Date) => Math.max(0, Math.round((to.getTime() - from.getTime()) / 100) / 10)
const listNos = (nos: number[]) => (nos.length > 6 ? `${nos.slice(0, 6).join(', ')} …` : nos.join(', '))

// ── Locks & context ──────────────────────────────────────────────────────────

const lockWorkOrder = async (tx: Db, woId: string) => {
  const [wo] = await tx
    .select({
      id: workOrders.id, woNo: workOrders.woNo, itemId: workOrders.itemId, qty: workOrders.qty, status: workOrders.status,
      notes: workOrders.notes,
    })
    .from(workOrders)
    .where(eq(workOrders.id, woId))
    .for('update')
  if (!wo) throw new AppError('Work order not found', 404)
  return wo
}

const assertWoOpen = (wo: { woNo: string; status: WoStatus }) => {
  const text = WO_BLOCK_TEXT[wo.status]
  if (text) throw new AppError(`Work order ${wo.woNo} ${text}`, 409)
}

const assertTaskOpen = (task: Task, action: string) => {
  if (TERMINAL_TASK.includes(task.status)) {
    throw new AppError(`Task ${task.taskNo} is ${task.status === 'DONE' ? 'finished' : 'cancelled'} — it cannot be ${action}`, 409)
  }
}

/** Operators may only act on their own tasks (or ones nobody has yet); supervisors on any. */
const assertTaskOwner = async (tx: Db, task: Task, actor: Actor) => {
  if (actor.enforceOwner && task.operatorId && task.operatorId !== actor.operatorId) {
    const [e] = await tx.select({ name: employees.name }).from(employees).where(eq(employees.id, task.operatorId)).limit(1)
    throw new AppError(`Task ${task.taskNo} is assigned to ${e?.name ?? 'another operator'}`, 409)  // 409, not 403: the web app sends every 403 to the 'no access' page
  }
}

/** The operation (job card) of a task with its routing step. */
const loadOperation = async (tx: Db, jobCardId: string) => {
  const [op] = await tx
    .select({
      id: jobCards.id, jcNo: jobCards.jcNo, woId: jobCards.woId, sequence: jobCards.sequence,
      routingOperationId: jobCards.routingOperationId, isExternal: jobCards.isExternal,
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
type Operation = Awaited<ReturnType<typeof loadOperation>>

interface ContextOptions {
  /** Allowed while the work order is on hold / cancelled (actions that only stop work) */
  anyWoStatus?: boolean
  /** Allowed on a finished / cancelled task */
  anyTaskStatus?: boolean
}

/** Locks the task's work order, then the task; checks both may still change. */
const lockTask = async (tx: Db, taskId: string, action: string, opts: ContextOptions = {}) => {
  const [ref] = await tx.select({ woId: lotTasks.woId }).from(lotTasks).where(eq(lotTasks.id, taskId)).limit(1)
  if (!ref) throw new AppError('Task not found', 404)
  const wo = await lockWorkOrder(tx, ref.woId)
  const [task] = await tx.select().from(lotTasks).where(eq(lotTasks.id, taskId)).for('update')
  if (!task) throw new AppError('Task not found', 404)
  if (!opts.anyWoStatus) assertWoOpen(wo)
  if (!opts.anyTaskStatus) assertTaskOpen(task, action)
  const op = await loadOperation(tx, task.jobCardId)
  return { wo, task, op }
}

/** Locks several tasks of one work order (in id order, so two requests never wait on each other). */
const lockTasks = async (tx: Db, taskIds: string[]) => {
  const rows = await tx.select().from(lotTasks).where(inArray(lotTasks.id, taskIds)).orderBy(asc(lotTasks.id)).for('update')
  return taskIds.map((id) => {
    const t = rows.find(r => r.id === id)
    if (!t) throw new AppError('Task not found', 404)
    return t
  })
}

/** Ref printed on NCRs / tickets: operation job card + task */
const refOf = (op: Operation, task: Task) => `${op.jcNo} / ${task.taskNo}`

// ── Pieces of a task ─────────────────────────────────────────────────────────

/** The operation before this one (next lower sequence, in-house or external); null = first operation. */
const previousJobCardId = async (tx: Db, woId: string, sequence: number) => {
  const [p] = await tx.select({ id: jobCards.id }).from(jobCards)
    .where(and(eq(jobCards.woId, woId), lt(jobCards.sequence, sequence)))
    .orderBy(desc(jobCards.sequence)).limit(1)
  return p?.id ?? null
}

const lastJobCardId = async (tx: Db, woId: string) => {
  const [p] = await tx.select({ id: jobCards.id }).from(jobCards).where(eq(jobCards.woId, woId)).orderBy(desc(jobCards.sequence)).limit(1)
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
type TaskPiece = Awaited<ReturnType<typeof taskPieces>>[number]

/**
 * The requested pieces of the task, all in an allowed state — else a message naming the pieces. Pieces in a
 * `skip` state (already done this way: a double click / retry) are left out instead.
 */
const pickPieces = (task: Task, rows: TaskPiece[], pieceIds: string[], allowed: TaskPieceState[], verb: string, skip: TaskPieceState[] = []) => {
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

const firstOffBlockText = (task: Task) => {
  switch (task.firstOffStatus) {
    case 'PENDING': return `First-off of ${task.taskNo} is not approved — request the first-off with the first piece`
    case 'REQUESTED': return `First-off of ${task.taskNo} is waiting for QC — pieces can be recorded OK once it is approved`
    case 'REJECTED': return `First-off of ${task.taskNo} was rejected — correct the setup and request it again`
    default: return `First-off of ${task.taskNo} is not cleared`
  }
}

// ── Machines, operators, timers ──────────────────────────────────────────────

/** Active machine, of the operation's machine type when the routing step names one. */
const checkMachine = async (tx: Db, machineId: string, machineType: string | null) => {
  const [m] = await tx
    .select({ id: machines.id, code: machines.code, name: machines.name, machineType: machines.machineType, isActive: machines.isActive })
    .from(machines).where(eq(machines.id, machineId)).limit(1)
  if (!m) throw new AppError('Machine not found', 404)
  if (!m.isActive) throw new AppError(`Machine ${m.code} is not active`, 422)
  if (machineType && m.machineType !== machineType) {
    throw new AppError(`${m.code} is a ${m.machineType} machine — this operation needs a ${machineType}`, 422)
  }
  return m
}

const checkOperator = async (tx: Db, operatorId: string) => {
  const [e] = await tx.select({ id: employees.id, name: employees.name, isActive: employees.isActive })
    .from(employees).where(eq(employees.id, operatorId)).limit(1)
  if (!e) throw new AppError('Operator not found', 404)
  if (!e.isActive) throw new AppError(`${e.name} is not an active employee`, 422)
  return e
}

/** Rank after the last task in the machine's queue. */
const nextQueueRank = async (tx: Db, machineId: string) => {
  const [r] = await tx.select({ max: sql<number | null>`max(${lotTasks.queueRank})` }).from(lotTasks)
    .where(and(eq(lotTasks.machineId, machineId), notInArray(lotTasks.status, TERMINAL_TASK)))
  return r?.max === null || r?.max === undefined ? 0 : Number(r.max) + 1
}

/** Machine back to IDLE once nothing runs on it any more (a breakdown / maintenance status stays). */
const refreshMachine = async (tx: Db, machineId: string | null) => {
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
const closeTaskActivity = async (tx: Db, taskId: string, reason: string, at = new Date()) => {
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
/** When the operator tapped a timer: the tablet's time when plausible, else now */
const tapTime = (clientAt?: Date | null) => {
  const now = Date.now()
  const t = clientAt?.getTime()
  return t !== undefined && !Number.isNaN(t) && Math.abs(now - t) <= TAP_TOLERANCE_MS ? new Date(t) : new Date(now)
}

/**
 * A tap time used for a log: never in the future, never before the end of the task's latest closed log — a tap
 * that reached the server late (or after a stop) cannot make logs overlap.
 */
const clampTap = async (tx: Db, taskId: string, at: Date) => {
  const now = new Date()
  const t = at > now ? now : at
  const [last] = await tx.select({ endedAt: jobTimeLogs.endedAt }).from(jobTimeLogs)
    .where(and(eq(jobTimeLogs.taskId, taskId), isNotNull(jobTimeLogs.endedAt)))
    .orderBy(desc(jobTimeLogs.endedAt)).limit(1)
  return last?.endedAt && last.endedAt > t ? last.endedAt : t
}

/** When the task was last paused (its PAUSE entry in job_card_logs, see logJobAction); null = not known. */
const pausedSince = async (tx: Db, task: Task) => {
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
const logJobAction = async (
  tx: Db, task: Task, a: { operatorId: string; machineId: string | null; shiftId: string | null; action: 'START' | 'PAUSE' | 'RESUME' | 'COMPLETE'; notes?: string | null },
) => {
  if (!a.machineId || !a.shiftId) return
  await tx.insert(jobCardLogs).values({
    jobCardId: task.jobCardId, operatorId: a.operatorId, machineId: a.machineId, shiftId: a.shiftId,
    action: a.action, timestamp: new Date(), notes: [`Task ${task.taskNo}`, a.notes].filter(Boolean).join(': '),
  })
}

const shiftOf = (operatorId: string) => shopfloorService.resolveShiftId(operatorId)
const shiftOrNull = (operatorId: string) => shopfloorService.resolveShiftId(operatorId).catch(() => null)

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

const assertTaskMode = async (tx: Db, wo: { id: string; woNo: string }) => {
  if ((await workOrderMode(wo.id, tx)) === 'legacy') {
    throw new AppError(`${wo.woNo} was released before tasks existed — use its job cards (older screens) instead`, 409)
  }
}

// ── Release ──────────────────────────────────────────────────────────────────

interface TaskOp { jobCardId: string; sequence: number; isExternal: boolean; vendorId: string | null; operationType: string | null }

/** One task per operation holding all the pieces (QUEUED). */
const createLotTasks = async (tx: Db, woId: string, lotId: string, pieceIds: string[], ops: TaskOp[]) => {
  const created: { id: string; taskNo: string; jobCardId: string }[] = []
  for (const op of ops) {
    const taskNo = await generateNumber('LOT_TASK', tx)
    const [task] = await tx.insert(lotTasks).values({
      taskNo, woId, jobCardId: op.jobCardId, lotId, sequence: op.sequence, status: 'OPEN',
      plannedQty: pieceIds.length, firstOffStatus: initialFirstOff(op), isExternal: op.isExternal, vendorId: op.vendorId,
    }).returning({ id: lotTasks.id, taskNo: lotTasks.taskNo, jobCardId: lotTasks.jobCardId })
    const rows = pieceIds.map(pieceId => ({ pieceId, jobCardId: op.jobCardId, taskId: task.id, status: 'QUEUED' as const }))
    for (let i = 0; i < rows.length; i += 1000) await tx.insert(pieceOperations).values(rows.slice(i, i + 1000))
    created.push(task)
  }
  return created
}

/** The operations of a work order, as needed to create tasks for a lot. */
const taskOpsOf = async (tx: Db, woId: string): Promise<TaskOp[]> =>
  tx.select({
    jobCardId: jobCards.id, sequence: jobCards.sequence, isExternal: jobCards.isExternal, vendorId: jobCards.vendorId,
    operationType: operations.operationType,
  })
    .from(jobCards)
    .leftJoin(operations, eq(jobCards.operationId, operations.id))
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

/**
 * Release (PLANNED → RELEASED): the operations (job cards) of the active approved routing, 1 lot = the whole
 * quantity with its pieces, and per operation 1 task holding every piece. One transaction, work order locked.
 */
export const releaseWorkOrder = async (woId: string, userId: string | null) => {
  const result = await db.transaction(async (tx) => {
    const wo = await lockWorkOrder(tx, woId)
    if (wo.status !== 'PLANNED') throw new AppError(`Work order ${wo.woNo} is ${wo.status} — only a PLANNED work order can be released`, 400)
    await assertItemsReleased([wo.itemId], 'release the work order')

    const qty = Number(wo.qty)
    if (!Number.isInteger(qty) || qty < 1) throw new AppError('The work order quantity must be a whole number of pieces to release it', 422)
    if (qty > MAX_LOT_PIECES) throw new AppError(`A work order released in one lot holds at most ${MAX_LOT_PIECES} pieces — split it into several work orders`, 422)

    const [routing] = await tx
      .select({ id: itemRoutings.id, approvedAt: itemRoutings.approvedAt, needsReview: itemRoutings.needsReview })
      .from(itemRoutings)
      .where(and(eq(itemRoutings.itemId, wo.itemId), eq(itemRoutings.isActive, true)))
      .limit(1)
    if (!routing) throw new AppError('No active routing found for item', 404)
    if (!routing.approvedAt) throw new AppError('The routing of this item is not approved yet', 422)
    if (routing.needsReview) throw new AppError('The routing must be reviewed first (the drawing changed)', 422)

    const steps = await tx
      .select({
        id: routingOperations.id, operationId: routingOperations.operationId, sequence: routingOperations.sequence,
        isExternal: routingOperations.isExternal, vendorId: routingOperations.vendorId, operationType: operations.operationType,
      })
      .from(routingOperations)
      .leftJoin(operations, eq(routingOperations.operationId, operations.id))
      .where(eq(routingOperations.routingId, routing.id))
      .orderBy(asc(routingOperations.sequence))
    if (!steps.length) throw new AppError('Active routing has no operations', 400)

    // Operations (job cards), as before
    const createdJobCards: { id: string; jcNo: string; sequence: number; status: string }[] = []
    const ops: TaskOp[] = []
    for (const step of steps) {
      const jcNo = await generateNumber('JOB_CARD', tx)
      const qrCode = await generateJobCardQR(jcNo)
      const [jc] = await tx.insert(jobCards).values({
        jcNo, woId: wo.id, operationId: step.operationId, routingOperationId: step.id, sequence: step.sequence,
        plannedQty: wo.qty, status: 'PENDING', isExternal: step.isExternal, vendorId: step.vendorId ?? null, qrCode,
      }).returning({ id: jobCards.id, jcNo: jobCards.jcNo, sequence: jobCards.sequence, status: jobCards.status })
      createdJobCards.push(jc)
      ops.push({ jobCardId: jc.id, sequence: step.sequence, isExternal: step.isExternal, vendorId: step.vendorId ?? null, operationType: step.operationType })
    }

    // 1 lot = the whole work order, pieces 1…qty
    const lotNo = await generateNumber('PRODUCTION_LOT', tx)
    const [lot] = await tx.insert(productionLots).values({ lotNo, woId: wo.id, qty, createdBy: userId })
      .returning({ id: productionLots.id, lotNo: productionLots.lotNo, qty: productionLots.qty })
    const pieceRows = Array.from({ length: qty }, (_, i) => ({
      lotId: lot.id, pieceNo: i + 1, serialNo: `${lotNo}-${String(i + 1).padStart(3, '0')}`,
    }))
    const pieceIds: string[] = []
    for (let i = 0; i < pieceRows.length; i += 500) {
      const inserted = await tx.insert(productionPieces).values(pieceRows.slice(i, i + 500)).returning({ id: productionPieces.id })
      pieceIds.push(...inserted.map(p => p.id))
    }

    const tasks = await createLotTasks(tx, wo.id, lot.id, pieceIds, ops)
    await tx.update(workOrders).set({ status: 'RELEASED' }).where(eq(workOrders.id, wo.id))

    return {
      workOrder: { id: wo.id, woNo: wo.woNo, status: 'RELEASED' as const },
      jobCards: createdJobCards,
      lot,
      tasks,
    }
  })
  emitToRoom('production', 'work-order-released', { woId, jcCount: result.jobCards.length })
  announce('tasks-changed', { woId })
  return result
}

// ── Work order hold / resume / cancel ────────────────────────────────────────

const CLOSED_WO: WoStatus[] = ['COMPLETED', 'CLOSED', 'CANCELLED']

export const holdWorkOrder = async (woId: string) => {
  const updated = await db.transaction(async (tx) => {
    const wo = await lockWorkOrder(tx, woId)
    if (CLOSED_WO.includes(wo.status)) throw new AppError(`Cannot hold a work order in ${wo.status} status`, 400)
    if (wo.status === 'ON_HOLD') throw new AppError(`Work order ${wo.woNo} is already on hold`, 400)
    const [row] = await tx.update(workOrders).set({ status: 'ON_HOLD' }).where(eq(workOrders.id, woId))
      .returning({ id: workOrders.id, woNo: workOrders.woNo, status: workOrders.status })
    // Running timers stop with the hold (no time is booked while it lasts); task statuses stay as they are
    const timed = await tx.selectDistinct({ taskId: jobTimeLogs.taskId, machineId: lotTasks.machineId }).from(jobTimeLogs)
      .innerJoin(lotTasks, eq(jobTimeLogs.taskId, lotTasks.id))
      .where(and(eq(lotTasks.woId, woId), isNull(jobTimeLogs.endedAt)))
    const now = new Date()
    for (const t of timed) if (t.taskId) await closeTaskActivity(tx, t.taskId, 'HOLD', now)
    return { row, timed }
  })
  for (const t of updated.timed) {
    announce('task-activity', { taskId: t.taskId, woId, machineId: t.machineId, activity: null, pieceId: null, clientId: null })
  }
  announce('work-order-changed', { woId, status: updated.row.status })
  return updated.row
}

/** Un-hold: back to PLANNED (not released), IN_PROGRESS (work started) or RELEASED. */
export const resumeWorkOrder = async (woId: string) => {
  const updated = await db.transaction(async (tx) => {
    const wo = await lockWorkOrder(tx, woId)
    if (wo.status !== 'ON_HOLD') throw new AppError(`Work order ${wo.woNo} is not on hold (it is ${wo.status})`, 400)
    const [{ cards }] = await tx.select({ cards: count() }).from(jobCards).where(eq(jobCards.woId, woId))
    const [{ startedTasks }] = await tx.select({ startedTasks: count() }).from(lotTasks)
      .where(and(eq(lotTasks.woId, woId), isNotNull(lotTasks.startedAt)))
    const [{ startedCards }] = await tx.select({ startedCards: count() }).from(jobCards)
      .where(and(eq(jobCards.woId, woId), isNotNull(jobCards.startedAt)))
    const status: WoStatus = Number(cards) === 0 ? 'PLANNED' : Number(startedTasks) + Number(startedCards) > 0 ? 'IN_PROGRESS' : 'RELEASED'
    await tx.update(workOrders).set({ status }).where(eq(workOrders.id, woId))
    // Pieces may all be done meanwhile
    if ((await workOrderMode(woId, tx)) === 'tasks' && Number(cards) > 0) await recomputeWorkOrder(tx, woId)
    const [row] = await tx.select({ id: workOrders.id, woNo: workOrders.woNo, status: workOrders.status })
      .from(workOrders).where(eq(workOrders.id, woId))
    return row
  })
  announce('work-order-changed', { woId, status: updated.status })
  return updated
}

/** Cancel: the open tasks are cancelled (running timers and downtime end, machines freed). */
export const cancelWorkOrder = async (woId: string, reason?: string | null) => {
  const updated = await db.transaction(async (tx) => {
    const wo = await lockWorkOrder(tx, woId)
    if (CLOSED_WO.includes(wo.status)) throw new AppError(`Cannot cancel a work order in ${wo.status} status`, 400)
    const now = new Date()
    const cancelled = await tx.update(lotTasks).set({ status: 'CANCELLED', updatedAt: now })
      .where(and(eq(lotTasks.woId, woId), notInArray(lotTasks.status, TERMINAL_TASK)))
      .returning({ id: lotTasks.id, jobCardId: lotTasks.jobCardId, machineId: lotTasks.machineId })
    for (const t of cancelled) {
      await closeTaskActivity(tx, t.id, 'STOP', now)
      if (t.machineId) await closeOpenDowntime(t.jobCardId, tx, t.machineId)
    }
    const [row] = await tx.update(workOrders)
      .set({ status: 'CANCELLED', notes: reason ? `${wo.notes ?? ''}\nCancelled: ${reason}`.trim() : wo.notes })
      .where(eq(workOrders.id, woId))
      .returning({ id: workOrders.id, woNo: workOrders.woNo, status: workOrders.status })
    for (const m of new Set(cancelled.map(t => t.machineId))) await refreshMachine(tx, m)
    if (cancelled.length) await recomputeWorkOrder(tx, woId)
    return { ...row, cancelledTasks: cancelled.length }
  })
  emitToRoom('dashboard', 'wo-cancelled', { workOrderId: woId })
  announce('work-order-changed', { woId, status: 'CANCELLED' })
  return updated
}

// ── Finished goods ───────────────────────────────────────────────────────────

/** Per lot: pieces OK at the last operation and how many of them are already in finished goods. */
const finishedGoodsRoom = async (tx: Db, woId: string) => {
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

/**
 * Moves pieces OK at the last operation into finished goods (one row per lot); default = all available.
 * expectedMoved: the finished goods total the planner saw — a retried request (already moved) is refused.
 */
export const moveToFinishedGoods = async (
  woId: string, input: { qty?: number | null; storageLocation?: string | null; expectedMoved?: number | null },
) => {
  const result = await db.transaction(async (tx) => {
    const wo = await lockWorkOrder(tx, woId)
    await assertTaskMode(tx, wo)
    if (['PLANNED', 'ON_HOLD', 'CANCELLED'].includes(wo.status)) {
      throw new AppError(`Work order ${wo.woNo} ${WO_BLOCK_TEXT[wo.status] ?? `is ${wo.status}`}`, 409)
    }
    const room = await finishedGoodsRoom(tx, woId)
    if (input.expectedMoved !== undefined && input.expectedMoved !== null && Number(input.expectedMoved) !== room.moved) {
      throw new AppError(`This was already done — ${room.moved} pcs of ${wo.woNo} are in finished goods now (not ${Number(input.expectedMoved)}). Refresh and check`, 409)
    }
    const qty = input.qty ?? room.available
    if (!Number.isInteger(qty) || qty < 1 || qty > room.available) {
      throw new AppError(room.available
        ? `Only ${room.available} pcs are OK at the last operation and not yet in finished goods`
        : 'No pieces are OK at the last operation that are not already in finished goods', 422)
    }
    let left = qty
    const created = []
    for (const lot of room.perLot) {
      if (!left) break
      const take = Math.min(left, lot.available)
      if (!take) continue
      const [fg] = await tx.insert(finishedGoods).values({
        woId, jobCardId: room.lastJobCardId, itemId: wo.itemId, lotNo: lot.lotNo, qty: String(take),
        storageLocation: input.storageLocation ?? null,
      }).returning({ id: finishedGoods.id, lotNo: finishedGoods.lotNo, qty: finishedGoods.qty, status: finishedGoods.status })
      created.push(fg)
      left -= take
    }
    return { created, moved: room.moved + qty, available: room.available - qty }
  })
  announce('finished-goods-added', { woId })
  return result
}

// ── Task planning (planner) ──────────────────────────────────────────────────

export interface AssignInput { machineId?: string | null; operatorId?: string | null; queueRank?: number | null }

/** Machine (of the operation's machine type), operator, queue position. OPEN → ASSIGNED once it has a machine. */
export const assignTask = async (taskId: string, input: AssignInput, userId: string | null) => {
  const result = await db.transaction(async (tx) => {
    const { task, op } = await lockTask(tx, taskId, 'assigned')
    if (task.isExternal) throw new AppError(`${task.taskNo} is an outsourced step — send it to the vendor instead`, 400)
    const now = new Date()
    const patch: Partial<typeof lotTasks.$inferInsert> = { updatedAt: now, assignedBy: userId, assignedAt: now }

    if (input.machineId !== undefined && input.machineId !== task.machineId) {
      if (task.status === 'IN_PROGRESS' || task.status === 'PAUSED') {
        throw new AppError(`${task.taskNo} has started on its machine — split off the pieces not started yet to move them`, 409)
      }
      if (input.machineId) {
        await checkMachine(tx, input.machineId, op.machineType)
        patch.machineId = input.machineId
        patch.queueRank = input.queueRank ?? await nextQueueRank(tx, input.machineId)
        patch.status = 'ASSIGNED'
      } else {
        patch.machineId = null
        patch.status = 'OPEN'
      }
    }
    if (input.operatorId !== undefined && input.operatorId !== task.operatorId) {
      if (input.operatorId) await checkOperator(tx, input.operatorId)
      patch.operatorId = input.operatorId
    }
    if (input.queueRank !== undefined && input.queueRank !== null && patch.queueRank === undefined) patch.queueRank = input.queueRank

    const [row] = await tx.update(lotTasks).set(patch).where(eq(lotTasks.id, taskId))
      .returning({ id: lotTasks.id, taskNo: lotTasks.taskNo, status: lotTasks.status, machineId: lotTasks.machineId, operatorId: lotTasks.operatorId, queueRank: lotTasks.queueRank })
    return { ...row, woId: task.woId }
  })
  announce('task-updated', { taskId, woId: result.woId, machineId: result.machineId })
  return result
}

/** New task of the same operation and lot for some not-started pieces (e.g. 60 of 100 to another machine). */
const splitOff = async (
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
    isExternal: task.isExternal, vendorId: task.vendorId,
    assignedBy: opts.machineId || opts.operatorId ? opts.userId ?? null : null,
    assignedAt: opts.machineId || opts.operatorId ? now : null,
    notes: opts.note,
  }).returning({ id: lotTasks.id, taskNo: lotTasks.taskNo, status: lotTasks.status })
  await tx.update(pieceOperations).set({ taskId: created.id }).where(inArray(pieceOperations.id, pieces.map(p => p.opId)))
  return created
}

/** expectedPieceCount: pieces in the task as the planner saw them (its planned qty) — a retried split is refused */
export interface SplitInput { pieceIds?: string[]; count?: number; machineId?: string | null; operatorId?: string | null; expectedPieceCount?: number | null }

export const splitTask = async (taskId: string, input: SplitInput, userId: string | null) => {
  const result = await db.transaction(async (tx) => {
    const { task, op } = await lockTask(tx, taskId, 'split')
    const rows = await taskPieces(tx, task)
    if (input.expectedPieceCount !== undefined && input.expectedPieceCount !== null) {
      const holds = rows.filter(r => r.state !== 'REJECTED_EARLIER').length
      if (holds !== input.expectedPieceCount) {
        throw new AppError(`This was already done — ${task.taskNo} now holds ${holds} pcs (not ${input.expectedPieceCount}). Refresh and check`, 409)
      }
    }
    let chosen: TaskPiece[]
    if (input.pieceIds?.length) {
      chosen = pickPieces(task, rows, input.pieceIds, MOVABLE, 'moved to another task (only pieces not started can move)').todo
    } else {
      const movable = rows.filter(r => MOVABLE.includes(r.state))
      const n = input.count ?? 0
      if (n < 1) throw new AppError('Choose the pieces or how many to split off', 422)
      if (n > movable.length) throw new AppError(`Only ${movable.length} pieces of ${task.taskNo} are not started yet`, 422)
      chosen = movable.slice(movable.length - n) // the highest piece numbers go to the new task
    }
    if (!chosen.length) throw new AppError('Choose the pieces to split off', 422)
    const counted = rows.filter(r => r.state !== 'REJECTED_EARLIER').length
    if (counted - chosen.length < 1) {
      throw new AppError(`Leave at least one piece in ${task.taskNo} — to move the whole task, assign it to the other machine instead`, 422)
    }
    if (input.machineId) {
      if (task.isExternal) throw new AppError('Outsourced steps are not run on a machine', 400)
      await checkMachine(tx, input.machineId, op.machineType)
    }
    if (input.operatorId) await checkOperator(tx, input.operatorId)
    const created = await splitOff(tx, task, chosen, {
      machineId: input.machineId, operatorId: input.operatorId, userId, note: `Split from ${task.taskNo}`,
    })
    await tx.update(lotTasks).set({ updatedAt: new Date() }).where(eq(lotTasks.id, task.id))
    await recomputeWorkOrder(tx, task.woId)
    return { task: { ...created, plannedQty: chosen.length }, from: { id: task.id, taskNo: task.taskNo }, moved: chosen.length, woId: task.woId }
  })
  announce('tasks-changed', { woId: result.woId })
  return result
}

/** Source and target tasks: same operation and lot, both still open. */
const assertSameOperation = (a: Task, b: Task) => {
  if (a.id === b.id) throw new AppError('Choose another task', 422)
  if (a.jobCardId !== b.jobCardId) throw new AppError(`${a.taskNo} and ${b.taskNo} are not at the same operation`, 422)
  if (a.lotId !== b.lotId) throw new AppError(`${a.taskNo} and ${b.taskNo} are of different lots — pieces stay with their lot`, 422)
  for (const t of [a, b]) assertTaskOpen(t, 'changed')
}

/**
 * A task left without any piece that never started is cancelled. A task not started yet whose only pieces left
 * were rejected at another operation (REJECTED_EARLIER — nothing to do here) counts as empty too.
 */
const cancelIfEmpty = async (tx: Db, task: Task) => {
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

/** Not-started pieces to another existing task of the same operation. */
export const movePieces = async (taskId: string, input: { pieceIds: string[]; toTaskId: string }) => {
  const result = await db.transaction(async (tx) => {
    const { task } = await lockTask(tx, taskId, 'changed')
    const [from, to] = await lockTasks(tx, [taskId, input.toTaskId])
    assertSameOperation(from, to)
    const rows = await taskPieces(tx, task, input.pieceIds)
    const { todo } = pickPieces(task, rows, input.pieceIds, MOVABLE, 'moved (only pieces not started can move)')
    if (!todo.length) throw new AppError('Choose the pieces to move', 422)
    await tx.update(pieceOperations).set({ taskId: to.id }).where(inArray(pieceOperations.id, todo.map(p => p.opId)))
    await tx.update(lotTasks).set({ updatedAt: new Date() }).where(inArray(lotTasks.id, [from.id, to.id]))
    const emptied = await cancelIfEmpty(tx, from)
    await recomputeWorkOrder(tx, task.woId)
    return { moved: todo.length, from: { id: from.id, taskNo: from.taskNo, emptied }, to: { id: to.id, taskNo: to.taskNo }, woId: task.woId }
  })
  announce('tasks-changed', { woId: result.woId })
  return result
}

/** All not-started pieces of task B into task A; B is cancelled when nothing is left in it. */
export const mergeTasks = async (taskId: string, fromTaskId: string) => {
  const result = await db.transaction(async (tx) => {
    const { task } = await lockTask(tx, taskId, 'changed')
    const [into, from] = await lockTasks(tx, [taskId, fromTaskId])
    assertSameOperation(into, from)
    const movable = (await taskPieces(tx, from)).filter(r => MOVABLE.includes(r.state))
    if (!movable.length) throw new AppError(`${from.taskNo} has no pieces that are not started`, 422)
    await tx.update(pieceOperations).set({ taskId: into.id }).where(inArray(pieceOperations.id, movable.map(p => p.opId)))
    await tx.update(lotTasks).set({ updatedAt: new Date() }).where(inArray(lotTasks.id, [into.id, from.id]))
    const emptied = await cancelIfEmpty(tx, from)
    await recomputeWorkOrder(tx, task.woId)
    return { moved: movable.length, into: { id: into.id, taskNo: into.taskNo }, from: { id: from.id, taskNo: from.taskNo, cancelled: emptied }, woId: task.woId }
  })
  announce('tasks-changed', { woId: result.woId })
  return result
}

/** New order of a machine's queue: the listed tasks first, in that order; the others keep theirs after them. */
export const reorderMachineQueue = async (machineId: string, taskIds: string[]) => {
  const result = await db.transaction(async (tx) => {
    const [m] = await tx.select({ code: machines.code }).from(machines).where(eq(machines.id, machineId)).limit(1)
    if (!m) throw new AppError('Machine not found', 404)
    const onMachine = and(eq(lotTasks.machineId, machineId), notInArray(lotTasks.status, TERMINAL_TASK))
    // Same lock order as every task action (work order, then task): their work orders first, in id order —
    // locking the tasks first deadlocks with an action that recomputes a work order of this queue
    const locked = new Set<string>()
    const lockWorkOrders = async (woIds: string[]) => {
      for (const id of [...new Set(woIds)].filter(w => !locked.has(w)).sort()) {
        await lockWorkOrder(tx, id)
        locked.add(id)
      }
    }
    await lockWorkOrders((await tx.select({ woId: lotTasks.woId }).from(lotTasks).where(onMachine)).map(r => r.woId))
    const queue = await tx.select({ id: lotTasks.id, taskNo: lotTasks.taskNo, queueRank: lotTasks.queueRank, woId: lotTasks.woId })
      .from(lotTasks)
      .where(onMachine)
      .orderBy(asc(lotTasks.queueRank), asc(lotTasks.createdAt), asc(lotTasks.id))
      .for('update')
    // A task assigned to the machine meanwhile: its work order too (rare)
    await lockWorkOrders(queue.map(q => q.woId))
    const wanted = [...new Set(taskIds)]
    const missing = wanted.filter(id => !queue.some(q => q.id === id))
    if (missing.length) throw new AppError(`${missing.length} of the tasks are not in the queue of ${m.code} (assign them to it first)`, 422)
    const ordered = [...wanted, ...queue.map(q => q.id).filter(id => !wanted.includes(id))]
    for (const [rank, id] of ordered.entries()) {
      if (queue.find(q => q.id === id)?.queueRank !== rank) {
        await tx.update(lotTasks).set({ queueRank: rank, updatedAt: new Date() }).where(eq(lotTasks.id, id))
      }
    }
    return { machineId, taskIds: ordered, woIds: [...new Set(queue.map(q => q.woId))] }
  })
  announce('machine-queue-changed', { machineId })
  return { machineId: result.machineId, taskIds: result.taskIds }
}

// ── Running a task (operator) ────────────────────────────────────────────────

/** An OPEN / unassigned task (or a paused one, for a shift handover) → the operator and the chosen machine. */
export const takeTask = async (taskId: string, actor: Actor, machineId?: string | null) => {
  const result = await db.transaction(async (tx) => {
    const { task, op } = await lockTask(tx, taskId, 'taken')
    if (task.isExternal) throw new AppError(`${task.taskNo} is an outsourced step — it goes to the vendor, not on a machine`, 400)
    if (task.operatorId === actor.operatorId && (!machineId || machineId === task.machineId) && task.machineId) {
      return { id: task.id, taskNo: task.taskNo, status: task.status, machineId: task.machineId, operatorId: task.operatorId, woId: task.woId }
    }
    if (task.status === 'IN_PROGRESS') throw new AppError(`${task.taskNo} is running — it can be taken over once it is paused`, 409)
    if (actor.enforceOwner && task.operatorId && task.operatorId !== actor.operatorId && task.status !== 'PAUSED') {
      await assertTaskOwner(tx, task, actor)
    }
    const mId = machineId ?? task.machineId
    if (!mId) throw new AppError('Pick the machine you will run it on', 422)
    if (task.status === 'PAUSED' && task.machineId && mId !== task.machineId) {
      throw new AppError(`${task.taskNo} is paused on its machine — take it there, or ask the planner to split off the pieces not started`, 409)
    }
    await checkMachine(tx, mId, op.machineType)
    const now = new Date()
    const [row] = await tx.update(lotTasks).set({
      operatorId: actor.operatorId,
      machineId: mId,
      status: task.status === 'OPEN' ? 'ASSIGNED' : task.status,
      ...(mId !== task.machineId && { queueRank: await nextQueueRank(tx, mId) }),
      assignedAt: now,
      updatedAt: now,
    }).where(eq(lotTasks.id, taskId))
      .returning({ id: lotTasks.id, taskNo: lotTasks.taskNo, status: lotTasks.status, machineId: lotTasks.machineId, operatorId: lotTasks.operatorId })
    return { ...row, woId: task.woId }
  })
  announce('task-updated', { taskId, woId: result.woId, machineId: result.machineId })
  return result
}

/** The machine's last task (nothing in between) of the same routing step with a cleared first-off. */
const reusableFirstOff = async (tx: Db, task: Task, op: Operation, machineId: string) => {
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

/** Start (ASSIGNED / PAUSED → IN_PROGRESS) on its machine; a paused task resumes. Machine RUNNING. */
export const startTask = async (taskId: string, actor: Actor, machineId?: string | null) => {
  const shiftId = await shiftOf(actor.operatorId)
  const result = await db.transaction(async (tx) => {
    const { task, op } = await lockTask(tx, taskId, 'started')
    if (task.isExternal) throw new AppError(`${task.taskNo} is an outsourced step — send it to the vendor instead`, 400)
    await assertTaskOwner(tx, task, actor)
    if (task.status === 'IN_PROGRESS') return { id: task.id, taskNo: task.taskNo, status: task.status, firstOffStatus: task.firstOffStatus, woId: task.woId, machineId: task.machineId }

    let mId = task.machineId
    if (machineId && machineId !== task.machineId) {
      if (task.status === 'PAUSED') throw new AppError(`${task.taskNo} is paused on its machine — resume it there`, 409)
      mId = machineId
    }
    if (!mId) throw new AppError('No machine for this task yet — pick the machine first', 422)
    await checkMachine(tx, mId, op.machineType)

    const now = new Date()
    const resuming = task.status === 'PAUSED'
    if (resuming) await closeOpenDowntime(task.jobCardId, tx, mId)

    const patch: Partial<typeof lotTasks.$inferInsert> = {
      status: 'IN_PROGRESS', startedAt: task.startedAt ?? now, operatorId: task.operatorId ?? actor.operatorId,
      machineId: mId, updatedAt: now,
    }
    if (mId !== task.machineId) patch.queueRank = await nextQueueRank(tx, mId)
    if (task.firstOffStatus === 'PENDING') {
      const reuse = await reusableFirstOff(tx, task, op, mId)
      if (reuse) Object.assign(patch, { firstOffStatus: 'REUSED' as FirstOffStatus, firstOffReusedFrom: reuse.id, firstOffAt: now, firstOffNote: `Same setup as ${reuse.taskNo}` })
    }
    const [row] = await tx.update(lotTasks).set(patch).where(eq(lotTasks.id, taskId))
      .returning({ id: lotTasks.id, taskNo: lotTasks.taskNo, status: lotTasks.status, firstOffStatus: lotTasks.firstOffStatus })
    await tx.update(machines).set({ currentStatus: 'RUNNING' }).where(eq(machines.id, mId))
    await logJobAction(tx, task, { operatorId: actor.operatorId, machineId: mId, shiftId, action: resuming ? 'RESUME' : 'START' })
    await recomputeWorkOrder(tx, task.woId)
    return { ...row, woId: task.woId, machineId: mId }
  })
  announce('task-started', { taskId, woId: result.woId, machineId: result.machineId, operatorId: actor.operatorId })
  return result
}

/** Pause with a downtime reason (BREAKDOWN raises a maintenance ticket). Allowed while the work order is on hold. */
export const pauseTask = async (taskId: string, actor: Actor, reason: DowntimeReason, notes?: string | null) => {
  const shiftId = await shiftOf(actor.operatorId)
  const result = await db.transaction(async (tx) => {
    const { task, op } = await lockTask(tx, taskId, 'paused', { anyWoStatus: true })
    await assertTaskOwner(tx, task, actor)
    if (task.status === 'PAUSED') return { id: task.id, taskNo: task.taskNo, status: task.status, woId: task.woId, machineId: task.machineId, downtime: null }
    if (task.status !== 'IN_PROGRESS' || !task.machineId) throw new AppError(`${task.taskNo} is not running`, 409)
    const now = new Date()
    await tx.update(lotTasks).set({ status: 'PAUSED', updatedAt: now }).where(eq(lotTasks.id, taskId))
    await closeTaskActivity(tx, task.id, 'PAUSE', now)
    await logJobAction(tx, task, { operatorId: actor.operatorId, machineId: task.machineId, shiftId, action: 'PAUSE', notes })
    const downtime = await openDowntime(tx, {
      jobCardId: task.jobCardId, machineId: task.machineId, operatorId: actor.operatorId, shiftId, reason, notes, refNo: refOf(op, task),
    })
    if (reason !== 'BREAKDOWN') await refreshMachine(tx, task.machineId)
    return { id: task.id, taskNo: task.taskNo, status: 'PAUSED' as const, woId: task.woId, machineId: task.machineId, downtime: { ...downtime, refNo: refOf(op, task) } }
  })
  if (result.downtime && result.machineId) {
    await announceDowntime({ machineId: result.machineId, reason, refNo: result.downtime.refNo, maintenanceTicketId: result.downtime.maintenanceTicketId })
  }
  announce('task-updated', { taskId, woId: result.woId, machineId: result.machineId })
  return {
    id: result.id, taskNo: result.taskNo, status: result.status,
    downtimeId: result.downtime?.downtimeId, maintenanceTicketId: result.downtime?.maintenanceTicketId,
  }
}

const resumeInTx = async (tx: Db, task: Task, actor: Actor, shiftId: string | null) => {
  if (!task.machineId) throw new AppError(`${task.taskNo} has no machine`, 409)
  const now = new Date()
  await closeOpenDowntime(task.jobCardId, tx, task.machineId)
  await tx.update(lotTasks).set({ status: 'IN_PROGRESS', updatedAt: now }).where(eq(lotTasks.id, task.id))
  await tx.update(machines).set({ currentStatus: 'RUNNING' }).where(eq(machines.id, task.machineId))
  await logJobAction(tx, task, { operatorId: actor.operatorId, machineId: task.machineId, shiftId, action: 'RESUME' })
}

export const resumeTask = async (taskId: string, actor: Actor) => {
  const shiftId = await shiftOf(actor.operatorId)
  const result = await db.transaction(async (tx) => {
    const { task } = await lockTask(tx, taskId, 'resumed')
    await assertTaskOwner(tx, task, actor)
    if (task.status === 'IN_PROGRESS') return { id: task.id, taskNo: task.taskNo, status: task.status, woId: task.woId, machineId: task.machineId }
    if (task.status !== 'PAUSED') throw new AppError(`${task.taskNo} is not paused`, 409)
    await resumeInTx(tx, task, actor, shiftId)
    return { id: task.id, taskNo: task.taskNo, status: 'IN_PROGRESS' as const, woId: task.woId, machineId: task.machineId }
  })
  if (result.machineId) emitToRoom('shopfloor', 'machine-status-changed', { machineId: result.machineId, status: 'RUNNING' })
  announce('task-updated', { taskId, woId: result.woId, machineId: result.machineId })
  return { id: result.id, taskNo: result.taskNo, status: result.status }
}

/**
 * Finish the task. Refused while a piece is in process / at the vendor. Pieces still to do here (ready, waiting,
 * rework) keep it open: the answer says how many — unless `splitRemaining`, which moves the not-started ones to a
 * new OPEN task first.
 */
export const completeTask = async (taskId: string, actor: Actor, opts: { splitRemaining?: boolean } = {}) => {
  const shiftId = await shiftOrNull(actor.operatorId)
  const result = await db.transaction(async (tx) => {
    const { wo, task } = await lockTask(tx, taskId, 'finished', { anyWoStatus: true, anyTaskStatus: true })
    const answer = (completed: boolean, status: TaskStatus, remainingPieces = 0, splitTo: { id: string; taskNo: string } | null = null, message?: string) => ({
      completed, id: task.id, taskNo: task.taskNo, status, remainingPieces, splitTo, message, woId: task.woId, machineId: task.machineId,
    })
    // Double tap / retry, or finished with its work order
    if (task.status === 'DONE') return answer(true, 'DONE')
    assertWoOpen(wo)
    assertTaskOpen(task, 'finished')
    await assertTaskOwner(tx, task, actor)

    const rows = await taskPieces(tx, task)
    const busy = rows.filter(r => BUSY_STATES.includes(r.state))
    if (busy.length) {
      const atVendor = busy.filter(r => r.state === 'AT_VENDOR').length
      throw new AppError(atVendor
        ? `${atVendor} piece(s) of ${task.taskNo} are still at the vendor — receive them first`
        : `${busy.length} piece(s) of ${task.taskNo} are still in process (${listNos(busy.map(b => b.pieceNo))}) — record them OK / rejected / rework first`, 409)
    }
    const open = rows.filter(r => OPEN_STATES.includes(r.state))
    let splitTo: { id: string; taskNo: string } | null = null
    if (open.length) {
      if (!opts.splitRemaining) {
        return answer(false, task.status, open.length, null,
          `${open.length} piece(s) of ${task.taskNo} are not done — move them to another task (split) or keep the task open`)
      }
      const rework = open.filter(r => r.state === 'REWORK')
      if (rework.length) throw new AppError(`${rework.length} piece(s) are in rework here (${listNos(rework.map(r => r.pieceNo))}) — finish them first`, 409)
      splitTo = await splitOff(tx, task, open, { note: `Remaining pieces of ${task.taskNo}` })
    }

    const now = new Date()
    if (task.status === 'PAUSED' && task.machineId) await closeOpenDowntime(task.jobCardId, tx, task.machineId)
    await closeTaskActivity(tx, task.id, 'COMPLETE', now)
    await tx.update(lotTasks).set({ status: 'DONE', completedAt: now, updatedAt: now }).where(eq(lotTasks.id, task.id))
    await refreshMachine(tx, task.machineId)
    await logJobAction(tx, task, { operatorId: actor.operatorId, machineId: task.machineId, shiftId, action: 'COMPLETE' })
    // Actual setup of the operation = time booked as setup / first piece on its tasks
    const [setup] = await tx.select({ sec: sql<string>`coalesce(sum(${jobTimeLogs.durationSec}), 0)` }).from(jobTimeLogs)
      .where(and(eq(jobTimeLogs.jobCardId, task.jobCardId), inArray(jobTimeLogs.activity, SETUP_ACTIVITIES)))
    const setupMin = Number(setup?.sec ?? 0) / 60
    if (setupMin > 0) await tx.update(jobCards).set({ setupTimeActualMin: setupMin.toFixed(2) }).where(eq(jobCards.id, task.jobCardId))
    await recomputeWorkOrder(tx, task.woId)
    return answer(true, 'DONE', 0, splitTo)
  })
  if (result.completed) announce('task-completed', { taskId, woId: result.woId, machineId: result.machineId })
  const { woId: _w, machineId: _m, ...rest } = result
  return rest
}

// ── Pieces (operator) ────────────────────────────────────────────────────────

const assertRunnable = (task: Task, action: string, allowPaused = false) => {
  if (task.isExternal) throw new AppError(`${task.taskNo} is an outsourced step — use send / receive`, 400)
  if (task.status === 'IN_PROGRESS' || (allowPaused && task.status === 'PAUSED')) return
  throw new AppError(task.status === 'PAUSED' ? `Resume ${task.taskNo} first, then ${action}` : `Start ${task.taskNo} first, then ${action}`, 409)
}

/** Ready (or rework) pieces → IN_PROCESS at this operation. Optional: finishing accepts ready pieces directly. */
export const startTaskPieces = async (taskId: string, actor: Actor, pieceIds: string[]) => {
  const result = await db.transaction(async (tx) => {
    const { task } = await lockTask(tx, taskId, 'worked on')
    await assertTaskOwner(tx, task, actor)
    assertRunnable(task, 'start pieces')
    const rows = await taskPieces(tx, task, pieceIds)
    const { todo, skipped } = pickPieces(task, rows, pieceIds, STARTABLE, 'started', ['IN_PROCESS'])
    if (todo.length) {
      const now = new Date()
      await tx.update(pieceOperations)
        .set({ status: 'IN_PROCESS', operatorId: actor.operatorId, machineId: task.machineId, startedAt: now, completedAt: null })
        .where(inArray(pieceOperations.id, todo.map(p => p.opId)))
      await recomputeWorkOrder(tx, task.woId)
    }
    return { started: todo.length, skipped, woId: task.woId, machineId: task.machineId }
  })
  if (result.started) announce('task-pieces', { taskId, woId: result.woId, machineId: result.machineId })
  return { started: result.started, skipped: result.skipped }
}

export interface PieceResultInput { pieceIds: string[]; result: 'OK' | 'REJECTED' | 'REWORK'; reason?: string | null; notes?: string | null }

const serialList = (pieces: { serialNo: string }[]) =>
  `Pieces: ${pieces.slice(0, 50).map(p => p.serialNo).join(', ')}${pieces.length > 50 ? ` … (${pieces.length})` : ''}`

/**
 * Bulk result for pieces of the task (ready / in process / rework). OK needs a cleared first-off; OK at the last
 * operation makes the piece OK. Rejected: the piece stops everywhere, NCR raised; tool wear for OK + rejected.
 * Rework: stays here as REWORK. Pieces already OK / rejected this way are skipped (double tap / retry).
 */
export const completeTaskPieces = async (taskId: string, actor: Actor, input: PieceResultInput) => {
  if (input.result === 'REJECTED' && !input.reason) throw new AppError('Pick the reject reason', 422)
  // Counting pieces needs the operator's shift (piece log); checked before anything is written
  const shiftId = input.result === 'REWORK' ? null : await shiftOf(actor.operatorId)
  let lowTools: { code: string; life: number }[] = []
  const result = await db.transaction(async (tx) => {
    const { task, op } = await lockTask(tx, taskId, 'worked on')
    await assertTaskOwner(tx, task, actor)
    assertRunnable(task, 'record pieces', true)
    if (input.result === 'OK' && !FIRST_OFF_CLEARED.includes(task.firstOffStatus)) throw new AppError(firstOffBlockText(task), 409)

    const rows = await taskPieces(tx, task, input.pieceIds)
    const skip: TaskPieceState[] = input.result === 'OK' ? ['OK'] : input.result === 'REJECTED' ? ['REJECTED'] : []
    const verb = input.result === 'OK' ? 'recorded OK' : input.result === 'REJECTED' ? 'rejected' : 'sent to rework'
    const { todo, skipped } = pickPieces(task, rows, input.pieceIds, COMPLETABLE, verb, skip)
    if (!todo.length) return { changed: 0, skipped, result: input.result, ncrNo: null, woId: task.woId, machineId: task.machineId }

    const now = new Date()
    const opIds = todo.map(p => p.opId)
    const pieceIds = todo.map(p => p.pieceId)
    const notStarted = todo.filter(p => p.opStatus === 'QUEUED').map(p => p.opId)
    if (notStarted.length) await tx.update(pieceOperations).set({ startedAt: now }).where(inArray(pieceOperations.id, notStarted))
    await tx.update(pieceOperations).set({
      status: input.result, completedAt: now, operatorId: actor.operatorId, machineId: task.machineId,
      rejectReason: input.result === 'OK' ? null : input.reason ?? null, notes: input.notes ?? null,
    }).where(inArray(pieceOperations.id, opIds))

    const isLast = (await lastJobCardId(tx, task.woId)) === task.jobCardId
    if (input.result === 'OK') {
      await tx.update(productionPieces).set({ status: isLast ? 'OK' : 'IN_PROCESS' }).where(inArray(productionPieces.id, pieceIds))
    } else if (input.result === 'REJECTED') {
      // Stops everywhere: its later operations stay QUEUED and are ignored
      await tx.update(productionPieces).set({ status: 'REJECTED', rejectReason: input.reason ?? null }).where(inArray(productionPieces.id, pieceIds))
    } else {
      await tx.update(productionPieces).set({ status: 'REWORK' }).where(inArray(productionPieces.id, pieceIds))
    }

    // The running per-piece activity ends with its piece
    const [running] = await tx.select({ pieceId: jobTimeLogs.pieceId }).from(jobTimeLogs)
      .where(and(eq(jobTimeLogs.taskId, task.id), isNull(jobTimeLogs.endedAt))).limit(1)
    if (running?.pieceId && pieceIds.includes(running.pieceId)) await closeTaskActivity(tx, task.id, 'PIECE_DONE', now)

    // Same bookkeeping as the quantity log: piece log, NCR for rejects, tool wear
    let ncrNo: string | null = null
    if (input.result !== 'REWORK' && shiftId) {
      const out = await bookOutput(tx, {
        jobCardId: task.jobCardId, refNo: refOf(op, task), routingOperationId: op.routingOperationId,
        operatorId: actor.operatorId, shiftId,
        goodQty: input.result === 'OK' ? todo.length : 0,
        rejectQty: input.result === 'REJECTED' ? todo.length : 0,
        reasons: input.reason ? [input.reason] : [],
        ncrDetail: input.result === 'REJECTED' ? serialList(todo) : undefined,
      })
      lowTools = out.lowTools
      ncrNo = out.ncrNo
    }
    await tx.update(lotTasks).set({ updatedAt: now }).where(eq(lotTasks.id, task.id))
    const wo = await recomputeWorkOrder(tx, task.woId)
    return { changed: todo.length, skipped, result: input.result, ncrNo, woStatus: wo.status, woId: task.woId, machineId: task.machineId }
  })
  await notifyLowTools(lowTools)
  if (result.changed) announce('task-pieces', { taskId, woId: result.woId, machineId: result.machineId, result: input.result })
  const { woId: _w, machineId: _m, ...rest } = result
  return rest
}

// ── Time ─────────────────────────────────────────────────────────────────────

/** clientAt: when the operator tapped (tapTime); clientId: the browser tab, echoed in the live event so it skips its own */
export interface TimerTap { clientAt?: Date | null; clientId?: string | null }
export interface TaskActivityInput extends TimerTap { activity: ActivityType; pieceId?: string | null; notes?: string | null }

/**
 * Starts an activity on the task (ending the running one) at the operator's tap; a paused task resumes. Per-piece
 * ones may name a piece. taskChanged: more than the timeline changed (task resumed, piece started).
 */
export const startTaskActivity = async (taskId: string, actor: Actor, input: TaskActivityInput) => {
  const tapped = tapTime(input.clientAt)
  /** The tablet's own tap time was used (not the server's arrival time) */
  const fromTablet = !!input.clientAt && tapped.getTime() === input.clientAt.getTime()
  const shift = shiftOrNull(actor.operatorId)   // looked up while the task is being locked
  const result = await db.transaction(async (tx) => {
    const { task } = await lockTask(tx, taskId, 'timed')
    await assertTaskOwner(tx, task, actor)
    if (task.isExternal) throw new AppError(`${task.taskNo} is an outsourced step — no time is booked on it`, 400)
    const shiftId = await shift
    const resumed = task.status === 'PAUSED'
    if (resumed) {
      // A tap made before the pause that reached the server after it (slow network) must not undo the pause
      const pausedAt = fromTablet ? await pausedSince(tx, task) : null
      if (pausedAt && tapped < pausedAt) throw new AppError(`Task ${task.taskNo} was paused — resume it first`, 409)
      await resumeInTx(tx, task, actor, shiftId)
    } else if (task.status !== 'IN_PROGRESS') throw new AppError(`Start ${task.taskNo} first`, 409)
    const tappedAt = await clampTap(tx, task.id, tapped)

    const pieceId = input.pieceId ?? null
    let pieceStarted = false
    if (pieceId) {
      const [piece] = await taskPieces(tx, task, [pieceId])
      if (!piece) throw new AppError(`That piece is not in task ${task.taskNo}`, 422)
      if (!COMPLETABLE.includes(piece.state)) throw new AppError(`Piece ${piece.pieceNo} is ${STATE_TEXT[piece.state]} — pick another piece`, 422)
      if (PIECE_ACTIVITIES.includes(input.activity) && STARTABLE.includes(piece.state)) {
        // The piece is now at this operation (again, for a rework)
        await tx.update(pieceOperations)
          .set({ status: 'IN_PROCESS', operatorId: actor.operatorId, machineId: task.machineId, startedAt: tappedAt, completedAt: null })
          .where(eq(pieceOperations.id, piece.opId))
        pieceStarted = true
      }
    }
    // Starts when the previous one ended: a tap that reached the server late never overlaps it
    const endedAt = await closeTaskActivity(tx, task.id, 'SWITCH', tappedAt)
    const startedAt = endedAt && endedAt > tappedAt ? endedAt : tappedAt
    const [log] = await tx.insert(jobTimeLogs).values({
      jobCardId: task.jobCardId, taskId: task.id, lotId: task.lotId, pieceId, operatorId: actor.operatorId,
      machineId: task.machineId, shiftId, activity: input.activity, startedAt, notes: input.notes ?? null,
    }).returning({ id: jobTimeLogs.id, activity: jobTimeLogs.activity, pieceId: jobTimeLogs.pieceId, startedAt: jobTimeLogs.startedAt })
    if (pieceStarted) await recomputeWorkOrder(tx, task.woId)
    return { log, taskChanged: resumed || pieceStarted, woId: task.woId, machineId: task.machineId }
  })
  announce('task-activity', {
    taskId, woId: result.woId, machineId: result.machineId, activity: input.activity, pieceId: result.log.pieceId, clientId: input.clientId ?? null,
  })
  return { log: result.log, taskChanged: result.taskChanged }
}

/** Stops the timer of the task (nothing running) at the operator's tap. Allowed while the work order is on hold. */
export const stopTaskActivity = async (taskId: string, actor: Actor, input: TimerTap = {}) => {
  const result = await db.transaction(async (tx) => {
    const { task } = await lockTask(tx, taskId, 'timed', { anyWoStatus: true, anyTaskStatus: true })
    await assertTaskOwner(tx, task, actor)
    await closeTaskActivity(tx, task.id, 'STOP', await clampTap(tx, task.id, tapTime(input.clientAt)))
    return { woId: task.woId, machineId: task.machineId }
  })
  announce('task-activity', { taskId, woId: result.woId, machineId: result.machineId, activity: null, pieceId: null, clientId: input.clientId ?? null })
  return { taskChanged: false }
}

// ── First-off ────────────────────────────────────────────────────────────────

/** Operator: the first piece after the setup is ready for QC (status REQUESTED; the piece is in process). */
export const requestFirstOff = async (taskId: string, actor: Actor, pieceId: string) => {
  const result = await db.transaction(async (tx) => {
    const { task } = await lockTask(tx, taskId, 'changed')
    await assertTaskOwner(tx, task, actor)
    if (task.isExternal) throw new AppError('Outsourced steps have no first-off', 400)
    if (task.status !== 'IN_PROGRESS') throw new AppError(`Start ${task.taskNo} first, then request the first-off`, 409)
    if (task.firstOffStatus === 'REQUESTED' && task.firstOffPieceId === pieceId) {
      return { id: task.id, taskNo: task.taskNo, firstOffStatus: task.firstOffStatus, serialNo: null as string | null, woId: task.woId, machineId: task.machineId, already: true }
    }
    if (task.firstOffStatus === 'REQUESTED') throw new AppError(`The first-off of ${task.taskNo} is already requested — waiting for QC`, 409)
    if (task.firstOffStatus !== 'PENDING' && task.firstOffStatus !== 'REJECTED') {
      throw new AppError(`The first-off of ${task.taskNo} is already cleared (${task.firstOffStatus.replace('_', ' ').toLowerCase()})`, 409)
    }
    const [piece] = await taskPieces(tx, task, [pieceId])
    if (!piece) throw new AppError(`That piece is not in task ${task.taskNo}`, 422)
    if (!COMPLETABLE.includes(piece.state)) throw new AppError(`Piece ${piece.pieceNo} is ${STATE_TEXT[piece.state]} — pick the piece you made`, 422)
    const now = new Date()
    if (piece.state !== 'IN_PROCESS') {
      await tx.update(pieceOperations)
        .set({ status: 'IN_PROCESS', operatorId: actor.operatorId, machineId: task.machineId, startedAt: now, completedAt: null })
        .where(eq(pieceOperations.id, piece.opId))
    }
    await tx.update(lotTasks).set({
      firstOffStatus: 'REQUESTED', firstOffPieceId: pieceId, firstOffRequestedAt: now,
      firstOffBy: null, firstOffAt: null, firstOffNote: null, updatedAt: now,
    }).where(eq(lotTasks.id, task.id))
    await recomputeWorkOrder(tx, task.woId)
    return { id: task.id, taskNo: task.taskNo, firstOffStatus: 'REQUESTED' as FirstOffStatus, serialNo: piece.serialNo, woId: task.woId, machineId: task.machineId, already: false }
  })
  if (!result.already) {
    emitToRoom('quality', 'first-off-requested', { taskId, woId: result.woId, taskNo: result.taskNo })
    announce('task-updated', { taskId, woId: result.woId, machineId: result.machineId })
    await createNotification(null, 'FIRST_OFF', 'First-off requested', `${result.taskNo}: piece ${result.serialNo} is ready for first-off inspection`, { taskId })
  }
  return { id: result.id, taskNo: result.taskNo, firstOffStatus: result.firstOffStatus }
}

const employeeOfUser = async (tx: Db, userId: string | null) => {
  if (!userId) return null
  const [u] = await tx.select({ employeeId: users.employeeId }).from(users).where(eq(users.id, userId)).limit(1)
  return u?.employeeId ?? null
}

/** QC: approve / reject the requested first-off (REJECTED: the operator corrects and requests again). */
export const decideFirstOff = async (taskId: string, userId: string | null, approved: boolean, note?: string | null) => {
  if (!approved && !note) throw new AppError('Say what is wrong (note) so the operator can correct the setup', 422)
  const result = await db.transaction(async (tx) => {
    const { task } = await lockTask(tx, taskId, 'changed')
    if (task.firstOffStatus !== 'REQUESTED') {
      throw new AppError(`No first-off request is waiting on ${task.taskNo} (it is ${task.firstOffStatus.replace('_', ' ').toLowerCase()})`, 409)
    }
    const now = new Date()
    const status: FirstOffStatus = approved ? 'APPROVED' : 'REJECTED'
    await tx.update(lotTasks).set({ firstOffStatus: status, firstOffBy: userId, firstOffAt: now, firstOffNote: note ?? null, updatedAt: now })
      .where(eq(lotTasks.id, task.id))
    const [fpa] = await tx.insert(firstPieceApprovals).values({
      jobCardId: task.jobCardId, approvedBy: await employeeOfUser(tx, userId), approvedAt: now,
      status: approved ? 'APPROVED' : 'REJECTED', rejectionReason: approved ? null : note ?? null,
    }).returning({ id: firstPieceApprovals.id })
    return { id: task.id, taskNo: task.taskNo, firstOffStatus: status, firstPieceApprovalId: fpa.id, woId: task.woId, machineId: task.machineId }
  })
  announce('first-off-decided', { taskId, woId: result.woId, machineId: result.machineId, status: result.firstOffStatus })
  const { woId: _w, machineId: _m, ...rest } = result
  return rest
}

/** Supervisor / admin: clear the first-off without QC; the reason goes to the task notes and the audit log. */
export const overrideFirstOff = async (taskId: string, userId: string | null, reason: string) => {
  const result = await db.transaction(async (tx) => {
    const { task } = await lockTask(tx, taskId, 'changed')
    if (FIRST_OFF_CLEARED.includes(task.firstOffStatus)) {
      throw new AppError(`The first-off of ${task.taskNo} is already cleared (${task.firstOffStatus.replace('_', ' ').toLowerCase()})`, 409)
    }
    const now = new Date()
    await tx.update(lotTasks).set({
      firstOffStatus: 'OVERRIDDEN', firstOffBy: userId, firstOffAt: now, firstOffNote: reason,
      notes: `${task.notes ?? ''}\nFirst-off overridden: ${reason}`.trim(), updatedAt: now,
    }).where(eq(lotTasks.id, task.id))
    await writeAudit(tx, {
      userId, action: 'FIRST_OFF_OVERRIDE', entityType: 'lot_task', entityId: task.id,
      oldValues: { taskNo: task.taskNo, firstOffStatus: task.firstOffStatus }, newValues: { firstOffStatus: 'OVERRIDDEN', reason },
    })
    return { id: task.id, taskNo: task.taskNo, firstOffStatus: 'OVERRIDDEN' as FirstOffStatus, woId: task.woId, machineId: task.machineId }
  })
  announce('first-off-decided', { taskId, woId: result.woId, machineId: result.machineId, status: result.firstOffStatus })
  const { woId: _w, machineId: _m, ...rest } = result
  return rest
}

// ── Outsourcing ──────────────────────────────────────────────────────────────

export interface SendInput { pieceIds?: string[]; vendorId?: string | null; challanNo: string; expectedReturn?: Date | null }

/** Ready pieces (default: all of them) to the vendor → AT_VENDOR; the task is in progress. */
export const sendToVendor = async (taskId: string, input: SendInput) => {
  const result = await db.transaction(async (tx) => {
    const { task } = await lockTask(tx, taskId, 'sent')
    if (!task.isExternal) throw new AppError(`${task.taskNo} is an in-house step — only outsourced steps go to a vendor`, 400)
    const vendorId = input.vendorId ?? task.vendorId
    if (!vendorId) throw new AppError('Pick the vendor', 422)
    const [vendor] = await tx.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.id, vendorId)).limit(1)
    if (!vendor) throw new AppError('Vendor not found', 404)

    const rows = await taskPieces(tx, task, input.pieceIds?.length ? input.pieceIds : undefined)
    const chosen = input.pieceIds?.length
      ? pickPieces(task, rows, input.pieceIds, STARTABLE, 'sent', ['AT_VENDOR']).todo
      : rows.filter(r => STARTABLE.includes(r.state))
    if (!chosen.length) throw new AppError(`No piece of ${task.taskNo} is ready to send (pieces must be OK at the previous operation)`, 422)

    const now = new Date()
    await tx.update(pieceOperations).set({ status: 'AT_VENDOR', startedAt: now, completedAt: null })
      .where(inArray(pieceOperations.id, chosen.map(p => p.opId)))
    await tx.update(lotTasks).set({
      status: 'IN_PROGRESS', startedAt: task.startedAt ?? now, vendorId, challanNo: input.challanNo, sentAt: now,
      sentQty: task.sentQty + chosen.length, expectedReturn: input.expectedReturn ?? task.expectedReturn, updatedAt: now,
    }).where(eq(lotTasks.id, task.id))
    // The operation's subcontracting fields, as before
    await tx.update(jobCards).set({ vendorId, sendDate: now, expectedReturn: input.expectedReturn ?? undefined }).where(eq(jobCards.id, task.jobCardId))
    await recomputeWorkOrder(tx, task.woId)
    return { id: task.id, taskNo: task.taskNo, sent: chosen.length, vendor, challanNo: input.challanNo, woId: task.woId }
  })
  announce('task-updated', { taskId, woId: result.woId })
  const { woId: _w, ...rest } = result
  return rest
}

export interface ReceiveInput { okPieceIds: string[]; rejectedPieceIds: string[]; reason?: string | null }

/** Pieces back from the vendor: OK / rejected like a piece result. The task is DONE once nothing is left to do. */
export const receiveFromVendor = async (taskId: string, userId: string | null, input: ReceiveInput) => {
  const okIds = [...new Set(input.okPieceIds)]
  const rejIds = [...new Set(input.rejectedPieceIds)]
  if (okIds.some(id => rejIds.includes(id))) throw new AppError('A piece cannot be both OK and rejected', 422)
  if (!okIds.length && !rejIds.length) throw new AppError('Choose the pieces received', 422)
  if (rejIds.length && !input.reason) throw new AppError('Give the reject reason', 422)
  const result = await db.transaction(async (tx) => {
    const { task, op } = await lockTask(tx, taskId, 'received')
    if (!task.isExternal) throw new AppError(`${task.taskNo} is an in-house step — nothing to receive`, 400)
    const rows = await taskPieces(tx, task, [...okIds, ...rejIds])
    const ok = pickPieces(task, rows.filter(r => okIds.includes(r.pieceId)), okIds, ['AT_VENDOR'], 'received', ['OK']).todo
    const rej = pickPieces(task, rows.filter(r => rejIds.includes(r.pieceId)), rejIds, ['AT_VENDOR'], 'received', ['REJECTED']).todo
    const now = new Date()
    const isLast = (await lastJobCardId(tx, task.woId)) === task.jobCardId
    if (ok.length) {
      await tx.update(pieceOperations).set({ status: 'OK', completedAt: now }).where(inArray(pieceOperations.id, ok.map(p => p.opId)))
      await tx.update(productionPieces).set({ status: isLast ? 'OK' : 'IN_PROCESS' }).where(inArray(productionPieces.id, ok.map(p => p.pieceId)))
    }
    let ncrNo: string | null = null
    if (rej.length) {
      await tx.update(pieceOperations).set({ status: 'REJECTED', completedAt: now, rejectReason: input.reason ?? null })
        .where(inArray(pieceOperations.id, rej.map(p => p.opId)))
      await tx.update(productionPieces).set({ status: 'REJECTED', rejectReason: input.reason ?? null })
        .where(inArray(productionPieces.id, rej.map(p => p.pieceId)))
      ncrNo = await generateNumber('NCR', tx)
      await tx.insert(ncr).values({
        ncrNo, jobCardId: task.jobCardId, qty: String(rej.length), createdBy: userId,
        description: `Rejected on receipt from the vendor (${refOf(op, task)}${task.challanNo ? `, challan ${task.challanNo}` : ''}). Reason: ${input.reason}. ${serialList(rej)}`,
      })
    }
    await tx.update(lotTasks).set({ receivedAt: now, updatedAt: now }).where(eq(lotTasks.id, task.id))
    // Nothing left at the vendor or to send: the outsourced task is done
    const left = (await taskPieces(tx, task)).filter(r => [...OPEN_STATES, ...BUSY_STATES].includes(r.state))
    if (!left.length) await tx.update(lotTasks).set({ status: 'DONE', completedAt: now }).where(eq(lotTasks.id, task.id))
    await recomputeWorkOrder(tx, task.woId)
    return { id: task.id, taskNo: task.taskNo, ok: ok.length, rejected: rej.length, ncrNo, done: !left.length, woId: task.woId }
  })
  announce('task-pieces', { taskId, woId: result.woId })
  const { woId: _w, ...rest } = result
  return rest
}
