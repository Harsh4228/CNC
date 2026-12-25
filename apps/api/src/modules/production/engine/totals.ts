// Batch totals and the trial batch.
import { and, asc, count, desc, eq, inArray, isNotNull, ne, notInArray, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { workOrders, jobCards, routingOperations, operations, machines, users, productionLots, productionPieces, pieceOperations, lotTasks, finishedGoods, systemConfigs, ncProgramVersions } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { bookScrapForCompletedWorkOrder } from '@/modules/scrap/scrapProduction'
import { generateNumber } from '@/utils/numberSequence'
import type { Db } from '@/modules/engineering/drawingLinks'
import { closeOpenDowntime, type Actor } from '@/modules/shopfloor/shopfloorOps'
import { initialFirstOff, nextWoStatus, TERMINAL_TASK, FIRST_OFF_REUSABLE } from '../taskRules'
import { trialView, pieceLockReason, trialQtyFor } from '../trialBatch'
import { type Operation, type Task, type TaskPiece, type WoStatus, assertTaskOpen, closeTaskActivity, highestPocketSql, lastJobCardId, listNos, lockWorkOrder, logJobAction, nextQueueRank, refreshMachine } from './rules'

// ── Totals ───────────────────────────────────────────────────────────────────

/**
 * Recomputes, from the piece rows, the counters of every task of the batch, its operations (good / reject
 * qty, status) and the batch (qty completed / rejected, status), and the lot statuses. A batch whose
 * pieces are all done becomes COMPLETED and its open tasks DONE.
 */
export const recomputeWorkOrder = async (tx: Db, woId: string) => {
  const now = new Date()
  await tx.execute(sql`
    UPDATE lot_tasks t SET (planned_qty, qty_ok, qty_rejected, qty_rework) = (
      SELECT count(*) FILTER (WHERE NOT (po.status = 'QUEUED' AND pp.status IN ('REJECTED', 'SCRAPPED', 'RETURNED')))::int,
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
    // Pieces sent back to the customer are not made pieces of this order any more
    ? await tx.select({ n: sql<number>`count(*)::int` }).from(pieceOperations)
      .innerJoin(productionPieces, eq(pieceOperations.pieceId, productionPieces.id))
      .where(and(eq(pieceOperations.jobCardId, lastId), eq(pieceOperations.status, 'OK'), ne(productionPieces.status, 'RETURNED')))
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
    // The batch's scrap enters the scrap inventory. In a savepoint: whatever goes wrong there (no weights, no scrap
    // type …) must never stop the batch from completing.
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

/**
 * 'legacy' = released before tasks existed (job cards, no tasks): the old job-card screens and flows apply.
 * A PLANNED batch is never legacy: New WO / New batch create its job cards (the chosen operations) at once, and its
 * tasks come at release — it must show the batch board with Release, not the old job-card page.
 */
export const workOrderMode = async (woId: string, tx: Db = db): Promise<WoMode> => {
  const [t] = await tx.select({ id: lotTasks.id }).from(lotTasks).where(eq(lotTasks.woId, woId)).limit(1)
  if (t) return 'tasks'
  const [wo] = await tx.select({ status: workOrders.status }).from(workOrders).where(eq(workOrders.id, woId)).limit(1)
  if (wo?.status === 'PLANNED') return 'tasks'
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

/**
 * One task per operation holding all the pieces (QUEUED). A machine step whose routing names one exact machine
 * starts in that machine's queue (ASSIGNED); the planner can still move it.
 */
export const createLotTasks = async (tx: Db, woId: string, lotId: string, pieceIds: string[], ops: TaskOp[]) => {
  const created: { id: string; taskNo: string; jobCardId: string }[] = []
  const shopQty = await shopTrialQty(tx)
  const proveOut = await proveOutJobCards(tx, ops.map(o => o.jobCardId))
  const routingMachine = await routingMachinesOf(tx, ops.map(o => o.jobCardId))
  for (const op of ops) {
    // A prove-out run (the job card runs an NC draft sent for prove-out) always waits for its first-off approval:
    // that approval is what proves the program, whatever the shop's setting approval switch says
    const firstOff = proveOut.has(op.jobCardId) ? 'PENDING' : initialFirstOff(op)
    const taskNo = await generateNumber('LOT_TASK', tx)
    const machineId = routingMachine.get(op.jobCardId) ?? null
    const [task] = await tx.insert(lotTasks).values({
      taskNo, woId, jobCardId: op.jobCardId, lotId, sequence: op.sequence,
      status: machineId ? 'ASSIGNED' : 'OPEN',
      machineId, queueRank: machineId ? await nextQueueRank(tx, machineId) : 0, assignedAt: machineId ? new Date() : null,
      plannedQty: pieceIds.length, firstOffStatus: firstOff, isExternal: op.isExternal, vendorId: op.vendorId,
      trialQty: trialQtyFor({ required: proveOut.has(op.jobCardId) || op.settingApprovalRequired, stepQty: op.firstOffQty, shopQty, noSetup: firstOff === 'NOT_REQUIRED', pieces: pieceIds.length }),
    }).returning({ id: lotTasks.id, taskNo: lotTasks.taskNo, jobCardId: lotTasks.jobCardId })
    const rows = pieceIds.map(pieceId => ({ pieceId, jobCardId: op.jobCardId, taskId: task.id, status: 'QUEUED' as const }))
    for (let i = 0; i < rows.length; i += 1000) await tx.insert(pieceOperations).values(rows.slice(i, i + 1000))
    created.push(task)
  }
  return created
}

/**
 * Job card → the exact machine its routing step runs on. Left out (task stays open for the planner) when the step
 * is not a machine step, the machine has been switched off, or it has fewer tool pockets than the setup uses.
 */
const routingMachinesOf = async (tx: Db, jobCardIds: string[]) => {
  if (!jobCardIds.length) return new Map<string, string>()
  const rows = await tx.select({
    jobCardId: jobCards.id, machineId: machines.id, pockets: machines.toolMagazineCapacity,
    needed: highestPocketSql(sql`${routingOperations.id}`),
  })
    .from(jobCards)
    .innerJoin(routingOperations, eq(jobCards.routingOperationId, routingOperations.id))
    .innerJoin(machines, eq(routingOperations.machineId, machines.id))
    .where(and(inArray(jobCards.id, jobCardIds), eq(jobCards.workType, 'MACHINE'), eq(machines.isActive, true)))
  return new Map(rows.filter(r => !(r.pockets && r.needed && r.needed > r.pockets)).map(r => [r.jobCardId, r.machineId]))
}

/** Job cards (of these) that run an NC draft sent for prove-out — see ncProgramVersions.sendForProveOut */
const proveOutJobCards = async (tx: Db, jobCardIds: string[]) => {
  if (!jobCardIds.length) return new Set<string>()
  const rows = await tx.select({ id: jobCards.id }).from(jobCards)
    .innerJoin(ncProgramVersions, eq(jobCards.ncProgramVersionId, ncProgramVersions.id))
    .where(and(inArray(jobCards.id, jobCardIds), eq(ncProgramVersions.status, 'DRAFT'), isNotNull(ncProgramVersions.trialRequestedAt)))
  return new Set(rows.map(r => r.id))
}

/** The operations of a batch, as needed to create tasks for a lot. */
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
 * A lot added later to a task-based batch (production lots screen) gets its own task at every operation.
 * Called inside the lot's transaction; no-op for legacy batches.
 */
export const addTasksForNewLot = async (tx: Db, woId: string, lotId: string, pieceIds: string[]) => {
  // Locked first, then checked: a completion / cancel / hold that committed meanwhile is seen here
  const wo = await lockWorkOrder(tx, woId)
  const [t] = await tx.select({ id: lotTasks.id }).from(lotTasks).where(eq(lotTasks.woId, woId)).limit(1)
  if (!t) return []
  if (wo.status !== 'RELEASED' && wo.status !== 'IN_PROGRESS') {
    throw new AppError(`Lots can be added to a released batch (this one is ${wo.status})`, 409)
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
      .where(and(eq(pieceOperations.jobCardId, lastId), eq(pieceOperations.status, 'OK'), ne(productionPieces.status, 'RETURNED')))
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
    live: sql<number>`count(*) FILTER (WHERE NOT (${pieceOperations.status} = 'QUEUED' AND ${productionPieces.status} IN ('REJECTED', 'SCRAPPED', 'RETURNED')))::int`,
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
