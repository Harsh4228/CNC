// HTTP handlers for task-based production (docs/production-tasks.md §3, §4).
//
//   Planner: work order board / pieces, resume, finished goods; assign / split / move pieces / merge tasks, machine
//            queue order. QC decides the first-off; a supervisor may override it. Outsourced steps: send pieces to
//            the vendor, receive them back OK / rejected.
//   Operator: take / start / pause / resume / finish a task, start and finish pieces (OK / rejected / rework),
//             activity timers, first-off request.
//
// Planner handlers act as the logged-in user; shop-floor handlers resolve the operator like the job-card flow
// (operators are themselves, supervisors may pass operatorId). Every write runs in ONE transaction that locks the
// work order and then the task(s) — the locks, piece states, timers and totals are in ../taskEngine.ts.
import { isOutboxRequest } from '@/middleware/idempotency'
import { Request, Response, NextFunction, RequestHandler } from 'express'
import { proveFromFirstOff } from '@/modules/engineering/ncProgramVersions'
import { assertPiecesFree, releasePieces } from '@/modules/shopfloor/pieceClaims'
import { and, asc, count, eq, inArray, isNotNull, isNull, notInArray, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  workOrders, jobCards, machines, vendors, productionPieces, pieceOperations, lotTasks, jobTimeLogs, firstPieceApprovals,
  finishedGoods, ncr, pieceMeasurements, jobWorkChallans, type ActivityType,
} from '@/db/schema'
import { success } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import { generateNumber } from '@/utils/numberSequence'
import { writeAudit } from '@/services/auditLog'
import { emitToRoom } from '@/sockets'
import { createNotification } from '@/modules/notifications/notify'
import { resolveActor, resolveListOperator } from '@/modules/shopfloor/actor'
import {
  closeOpenDowntime, closeMachineDowntime, openDowntime, announceDowntime, bookOutput, notifyLowTools, type DowntimeReason,
} from '@/modules/shopfloor/shopfloorOps'
import {
  STARTABLE, COMPLETABLE, MOVABLE, OPEN_STATES, BUSY_STATES, FIRST_OFF_CLEARED, TERMINAL_TASK, activityBlock, RESULT_FROM, resultBlock,
  type TaskPieceState, type TaskStatus, type FirstOffStatus,
} from '../taskRules'
import {
  SETUP_ACTIVITIES, PIECE_ACTIVITIES, ACTIVITY_TEXT, STATE_TEXT, WO_BLOCK_TEXT, announce, listNos,
  lockWorkOrder, assertWoOpen, assertTaskOpen, assertTaskOwner, lockTask, lockTasks, refOf,
  lastJobCardId, taskPieces, pickPieces, firstOffBlockText, assertNotLocked,
  checkMachine, assertPockets, checkOperator, nextQueueRank, refreshMachine, closeTaskActivity, tapTime, clampTap, pausedSince, logJobAction,
  shiftOf, shiftOrNull, recomputeWorkOrder, workOrderMode, assertTaskMode, finishedGoodsRoom,
  splitOff, assertSameOperation, cancelIfEmpty, reusableFirstOff, resumeInTx, assertRunnable, serialList, employeeOfUser,
  type WoStatus, type TaskPiece,
} from '../taskEngine'
import * as views from '../tasks.queries'
import { sendTrialForApproval } from '../trialApproval'
import { createChallanOnSend, bookReceiptOnChallans } from '../jobWork'
import type {
  AssignTaskBody, SplitTaskBody, DistributeTaskBody, PlanMachinesBody, SendTaskBody, ReceiveTaskBody, CompletePiecesBody, TaskActivityBody, TaskStopActivityBody, PauseTaskBody,
} from '../tasks.validation'

const handle = (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  async (req: Request, res: Response, next: NextFunction) => {
    try { await fn(req, res) } catch (err) { next(err) }
  }

const userIdOf = (req: Request) => req.user?.userId ?? null
const bodyOf = <T>(req: Request) => req.body as T

/** In-house / outside work is never put on a machine */
const noMachine = (op: { workType?: string | null }, taskNo: string) =>
  new AppError(`${taskNo} is ${op.workType === 'OUTSIDE' ? 'outside work (a vendor does it)' : 'in-house work without a machine'} — it is not put on a machine`, 400)

export interface AssignInput { machineId?: string | null; operatorId?: string | null; queueRank?: number | null }

/** expectedPieceCount: pieces in the task as the planner saw them (its planned qty) — a retried split is refused */
export interface SplitInput { pieceIds?: string[]; count?: number; machineId?: string | null; operatorId?: string | null; expectedPieceCount?: number | null }

export interface PieceResultInput { pieceIds: string[]; result: 'OK' | 'REJECTED' | 'REWORK'; reason?: string | null; notes?: string | null; startFirst?: boolean }

/** clientAt: when the operator tapped (tapTime); clientId: the browser tab, echoed in the live event so it skips its own */
export interface TimerTap { clientAt?: Date | null; clientId?: string | null }
export interface TaskActivityInput extends TimerTap { activity: ActivityType; label?: string | null; pieceId?: string | null; notes?: string | null }

export interface SendInput { pieceIds?: string[]; vendorId?: string | null; challanNo?: string; expectedReturn?: Date | null; vehicleNo?: string }

export interface ReceiveInput { okPieceIds: string[]; rejectedPieceIds: string[]; reason?: string | null }

export const taskController = {
  // ── Work order (planner) ────────────────────────────────────────────────
  board: handle(async (req, res) => success(res, await views.workOrderBoard(req.params.id))),
  pieces: handle(async (req, res) => success(res, await views.workOrderPieces(req.params.id))),
  /** Un-hold: back to PLANNED (not released), IN_PROGRESS (work started) or RELEASED. */
  resumeWorkOrder: handle(async (req, res) => {
    const woId = req.params.id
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
    success(res, updated, 'Work order resumed')
  }),
  /**
   * Moves pieces OK at the last operation into finished goods (one row per lot); default = all available.
   * expectedMoved: the finished goods total the planner saw — a retried request (already moved) is refused.
   */
  finishedGoods: handle(async (req, res) => {
    const body = bodyOf<{ qty?: number; storageLocation?: string | null; expectedMoved?: number }>(req)
    const woId = req.params.id
    const input: { qty?: number | null; storageLocation?: string | null; expectedMoved?: number | null } = body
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
    success(res, result, 'Moved to finished goods', 201)
  }),

  // ── Tasks (planner) ─────────────────────────────────────────────────────
  /** Machine (of the operation's machine type), operator, queue position. OPEN → ASSIGNED once it has a machine. */
  assign: handle(async (req, res) => {
    const taskId = req.params.id
    const input: AssignInput = bodyOf<AssignTaskBody>(req)
    const userId = userIdOf(req)
    const result = await db.transaction(async (tx) => {
      const { task, op } = await lockTask(tx, taskId, 'assigned')
      if (task.isExternal) throw new AppError(`${task.taskNo} is an outsourced step — send it to the vendor instead`, 400)
      if (input.machineId && op.workType !== 'MACHINE') throw noMachine(op, task.taskNo)
      const now = new Date()
      const patch: Partial<typeof lotTasks.$inferInsert> = { updatedAt: now, assignedBy: userId, assignedAt: now }

      if (input.machineId !== undefined && input.machineId !== task.machineId) {
        if (task.status === 'IN_PROGRESS' || task.status === 'PAUSED') {
          throw new AppError(`${task.taskNo} has started on its machine — split off the pieces not started yet to move them`, 409)
        }
        if (input.machineId) {
          await checkMachine(tx, input.machineId, op.machineType, { anyType: true })
          await assertPockets(tx, input.machineId, task.jobCardId)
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
    success(res, result, 'Task assigned')
  }),
  /**
   * A task's pieces not started onto one or more machines in one go (e.g. 100 pcs → VMC-1 60 + VMC-2 40); the counts
   * must add up to those pieces. The part on the task's own machine stays in this task. Before the task starts, the
   * first part otherwise moves this task to its machine; once it has started (pieces in process stay where they
   * are), every other part becomes a new task of the same operation at the end of its machine's queue.
   */
  distribute: handle(async (req, res) => {
    const taskId = req.params.id
    const input = bodyOf<DistributeTaskBody>(req)
    const userId = userIdOf(req)
    const result = await db.transaction(async (tx) => {
      const { task, op } = await lockTask(tx, taskId, 'assigned')
      if (task.isExternal) throw new AppError(`${task.taskNo} is an outsourced step — send it to the vendor instead`, 400)
      if (op.workType !== 'MACHINE') throw noMachine(op, task.taskNo)
      const started = task.status === 'IN_PROGRESS' || task.status === 'PAUSED'
      const rows = await taskPieces(tx, task)
      const movable = rows.filter(r => MOVABLE.includes(r.state))
      if (input.expectedPieceCount !== undefined && input.expectedPieceCount !== null && input.expectedPieceCount !== movable.length) {
        throw new AppError(`This was already done — ${task.taskNo} now holds ${movable.length} pcs to place (not ${input.expectedPieceCount}). Refresh and check`, 409)
      }
      const total = input.parts.reduce((s, p) => s + p.count, 0)
      if (total !== movable.length) {
        throw new AppError(`The machine counts add up to ${total} pcs, but ${task.taskNo} has ${movable.length} pcs to place — they must be equal`, 422)
      }
      for (const p of input.parts) {
        await checkMachine(tx, p.machineId, op.machineType, { anyType: true })
        await assertPockets(tx, p.machineId, task.jobCardId)
      }

      const now = new Date()
      // Which part stays in this task: the one on its own machine; else (not started) the first one moves it
      const stayIdx = input.parts.findIndex(p => p.machineId === task.machineId)
      const keep = stayIdx >= 0 ? input.parts[stayIdx] : started ? null : input.parts[0]
      const rest = input.parts.filter(p => p !== keep)
      if (!keep && rows.filter(r => r.state !== 'REJECTED_EARLIER').length - movable.length < 1) {
        throw new AppError(`Keep some pieces of ${task.taskNo} on its machine`, 422)
      }
      // Highest piece numbers go to the other machines, the lowest stay here (as a split does)
      let end = movable.length
      const created: { id: string; taskNo: string; machineId: string; count: number }[] = []
      for (const p of rest) {
        const chosen = movable.slice(end - p.count, end)
        end -= p.count
        const t = await splitOff(tx, task, chosen, { machineId: p.machineId, userId, note: `Split from ${task.taskNo}` })
        created.push({ id: t.id, taskNo: t.taskNo, machineId: p.machineId, count: p.count })
      }
      const patch: Partial<typeof lotTasks.$inferInsert> = { updatedAt: now }
      if (keep && keep.machineId !== task.machineId) {
        patch.machineId = keep.machineId
        patch.queueRank = await nextQueueRank(tx, keep.machineId)
        patch.status = 'ASSIGNED'
        patch.assignedBy = userId
        patch.assignedAt = now
      }
      await tx.update(lotTasks).set(patch).where(eq(lotTasks.id, task.id))
      await recomputeWorkOrder(tx, task.woId)
      return {
        woId: task.woId,
        tasks: [
          ...(keep ? [{ id: task.id, taskNo: task.taskNo, machineId: keep.machineId, count: keep.count }] : []),
          ...created,
        ],
      }
    })
    announce('tasks-changed', { woId: result.woId })
    for (const t of result.tasks) announce('task-updated', { taskId: t.id, woId: result.woId, machineId: t.machineId })
    success(res, result, result.tasks.length > 1 ? `Split onto ${result.tasks.length} machines` : 'Task assigned')
  }),
  /**
   * Plan Machines: one operation's pieces not started yet onto the chosen machines with the given counts, whatever
   * tasks it has now. A task already on a chosen machine keeps its place (and its pieces in process); a task not
   * started can be moved to another chosen machine; any machine still missing gets a new task. Pieces not started
   * move between them to match the counts, and a task left without pieces is closed.
   */
  planMachines: handle(async (req, res) => {
    const jobCardId = req.params.id
    const input = bodyOf<PlanMachinesBody>(req)
    const userId = userIdOf(req)
    const result = await db.transaction(async (tx) => {
      const ids = (await tx.select({ id: lotTasks.id }).from(lotTasks)
        .where(and(eq(lotTasks.jobCardId, jobCardId), notInArray(lotTasks.status, TERMINAL_TASK), eq(lotTasks.isExternal, false))))
        .map(r => r.id)
      if (!ids.length) throw new AppError('This operation has no open work to plan — release the work order first', 422)
      const { op, task: first } = await lockTask(tx, ids[0], 'planned')
      if (op.workType !== 'MACHINE') throw noMachine(op, first.taskNo)
      const tasks = await lockTasks(tx, ids)
      if (new Set(tasks.map(t => t.lotId)).size > 1) {
        throw new AppError('This operation runs in more than one lot — plan each lot from the work order board', 422)
      }
      const pieces = new Map<string, TaskPiece[]>()
      for (const t of tasks) pieces.set(t.id, (await taskPieces(tx, t)).filter(r => MOVABLE.includes(r.state)))
      const total = [...pieces.values()].reduce((s, list) => s + list.length, 0)
      if (input.expectedPieceCount !== undefined && input.expectedPieceCount !== null && input.expectedPieceCount !== total) {
        throw new AppError(`This changed meanwhile — ${total} pcs of this operation are not started now (not ${input.expectedPieceCount}). Refresh and check`, 409)
      }
      const sum = input.parts.reduce((s, p) => s + p.count, 0)
      if (sum !== total) throw new AppError(`The machine counts add up to ${sum} pcs, but ${total} pcs of this operation are not started — they must be equal`, 422)
      for (const p of input.parts) {
        if (!p.machineId) continue
        await checkMachine(tx, p.machineId, op.machineType, { anyType: true })
        await assertPockets(tx, p.machineId, jobCardId)
      }

      const isStarted = (t: (typeof tasks)[number]) => t.status === 'IN_PROGRESS' || t.status === 'PAUSED'
      // Which task carries each part: one already on that machine, else a task not started that can move there
      const used = new Set<string>()
      const target = new Map<number, (typeof tasks)[number]>()
      input.parts.forEach((p, i) => {
        const t = tasks.find(x => !used.has(x.id) && x.machineId === p.machineId)
        if (t) { used.add(t.id); target.set(i, t) }
      })
      input.parts.forEach((p, i) => {
        if (target.has(i)) return
        const t = tasks.find(x => !used.has(x.id) && !isStarted(x))
        if (t) { used.add(t.id); target.set(i, t) }
      })

      // Surplus pieces (highest numbers first) go into a pool, then fill the parts that are short
      const pool: TaskPiece[] = []
      for (const t of tasks) {
        const i = [...target.entries()].find(([, x]) => x.id === t.id)?.[0]
        const keep = i === undefined ? 0 : input.parts[i].count
        const list = pieces.get(t.id)!
        if (list.length > keep) pool.push(...list.slice(keep))
      }
      const now = new Date()
      const touched: { id: string; taskNo: string; machineId: string | null; count: number }[] = []
      for (const [i, p] of input.parts.entries()) {
        const t = target.get(i)
        if (t) {
          const have = Math.min(pieces.get(t.id)!.length, p.count)
          const add = pool.splice(0, p.count - have)
          if (add.length) await tx.update(pieceOperations).set({ taskId: t.id }).where(inArray(pieceOperations.id, add.map(x => x.opId)))
          if (t.machineId !== p.machineId) {
            await tx.update(lotTasks).set({
              machineId: p.machineId, status: p.machineId ? 'ASSIGNED' : 'OPEN',
              queueRank: p.machineId ? await nextQueueRank(tx, p.machineId) : 0,
              assignedBy: userId, assignedAt: now, updatedAt: now,
            }).where(eq(lotTasks.id, t.id))
          } else {
            await tx.update(lotTasks).set({ updatedAt: now }).where(eq(lotTasks.id, t.id))
          }
          touched.push({ id: t.id, taskNo: t.taskNo, machineId: p.machineId, count: p.count })
        } else {
          const take = pool.splice(0, p.count)
          const created = await splitOff(tx, tasks[0], take, { machineId: p.machineId, userId, note: 'Planned on Plan machines' })
          touched.push({ id: created.id, taskNo: created.taskNo, machineId: p.machineId, count: p.count })
        }
      }
      // Tasks left without pieces are closed
      for (const t of tasks) if (!touched.some(x => x.id === t.id)) await cancelIfEmpty(tx, t)
      await recomputeWorkOrder(tx, tasks[0].woId)
      return { woId: tasks[0].woId, tasks: touched }
    })
    announce('tasks-changed', { woId: result.woId })
    for (const t of result.tasks) announce('task-updated', { taskId: t.id, woId: result.woId, machineId: t.machineId })
    success(res, result, 'Machines planned')
  }),
  /** New task of the same operation and lot for some not-started pieces (e.g. 60 of 100 to another machine). */
  split: handle(async (req, res) => {
    const taskId = req.params.id
    const input: SplitInput = bodyOf<SplitTaskBody>(req)
    const userId = userIdOf(req)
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
        if (op.workType !== 'MACHINE') throw noMachine(op, task.taskNo)
        await checkMachine(tx, input.machineId, op.machineType, { anyType: true })
        await assertPockets(tx, input.machineId, task.jobCardId)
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
    success(res, result, 'Task split', 201)
  }),
  /** Not-started pieces to another existing task of the same operation. */
  movePieces: handle(async (req, res) => {
    const { pieceIds, toTaskId } = bodyOf<{ pieceIds: string[]; toTaskId: string }>(req)
    const taskId = req.params.id
    const input: { pieceIds: string[]; toTaskId: string } = { pieceIds, toTaskId }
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
    success(res, result, 'Pieces moved')
  }),
  /** All not-started pieces of task B into task A; B is cancelled when nothing is left in it. */
  merge: handle(async (req, res) => {
    const taskId = req.params.id
    const fromTaskId = bodyOf<{ fromTaskId: string }>(req).fromTaskId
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
    success(res, result, 'Tasks merged')
  }),
  machineQueues: handle(async (req, res) =>
    success(res, await views.machineQueues((req.query as { machineType?: string }).machineType ?? null))),
  /** New order of a machine's queue: the listed tasks first, in that order; the others keep theirs after them. */
  reorderQueue: handle(async (req, res) => {
    const { machineId, taskIds } = bodyOf<{ machineId: string; taskIds: string[] }>(req)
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
    success(res, { machineId: result.machineId, taskIds: result.taskIds }, 'Queue updated')
  }),

  // ── First-off (QC / supervisor) ─────────────────────────────────────────
  firstOffRequests: handle(async (_req, res) => success(res, await views.firstOffRequests())),
  /** QC: approve / reject the requested first-off (REJECTED: the operator corrects and requests again). */
  decideFirstOff: handle(async (req, res) => {
    const { approved, note } = bodyOf<{ approved: boolean; note?: string | null }>(req)
    const taskId = req.params.id
    const userId = userIdOf(req)
    if (!approved && !note) throw new AppError('Say what is wrong (note) so the operator can correct the setup', 422)
    const result = await db.transaction(async (tx) => {
      const { task } = await lockTask(tx, taskId, 'changed')
      if (task.firstOffStatus !== 'REQUESTED') {
        throw new AppError(`No first-off request is waiting on ${task.taskNo} (it is ${task.firstOffStatus.replace('_', ' ').toLowerCase()})`, 409)
      }
      // A trial batch is decided on its setting approval report (measurements, inspector, then quality) — not here
      if (task.trialQty > 0 && task.settingApprovalId) {
        throw new AppError(`${task.taskNo} is decided on its setting approval report — open the report to approve or reject it`, 409)
      }
      const now = new Date()
      const status: FirstOffStatus = approved ? 'APPROVED' : 'REJECTED'
      await tx.update(lotTasks).set({ firstOffStatus: status, firstOffBy: userId, firstOffAt: now, firstOffNote: note ?? null, updatedAt: now })
        .where(eq(lotTasks.id, task.id))
      const [fpa] = await tx.insert(firstPieceApprovals).values({
        jobCardId: task.jobCardId, approvedBy: await employeeOfUser(tx, userId), approvedAt: now,
        status: approved ? 'APPROVED' : 'REJECTED', rejectionReason: approved ? null : note ?? null,
      }).returning({ id: firstPieceApprovals.id })
      // The run of an NC program sent for prove-out: this approval proves the program
      if (approved) await proveFromFirstOff(tx, task.id, userId)
      return { id: task.id, taskNo: task.taskNo, firstOffStatus: status, firstPieceApprovalId: fpa.id, woId: task.woId, machineId: task.machineId }
    })
    announce('first-off-decided', { taskId, woId: result.woId, machineId: result.machineId, status: result.firstOffStatus })
    const { woId: _w, machineId: _m, ...rest } = result
    success(res, rest, approved ? 'First-off approved' : 'First-off rejected')
  }),
  /** Supervisor / admin: clear the first-off without QC; the reason goes to the task notes and the audit log. */
  overrideFirstOff: handle(async (req, res) => {
    const taskId = req.params.id
    const userId = userIdOf(req)
    const reason = bodyOf<{ reason: string }>(req).reason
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
    success(res, rest, 'First-off overridden')
  }),

  // ── Outsourcing ─────────────────────────────────────────────────────────
  /** Ready pieces (default: all of them) to the vendor → AT_VENDOR; the task is in progress. */
  send: handle(async (req, res) => {
    const taskId = req.params.id
    const input: SendInput = bodyOf<SendTaskBody>(req)
    const result = await db.transaction(async (tx) => {
      const { task, op } = await lockTask(tx, taskId, 'sent')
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
      // No date given: back in the step's usual vendor days
      const expectedReturn = input.expectedReturn
        ?? task.expectedReturn
        ?? (op.vendorDays ? new Date(now.getTime() + op.vendorDays * 86_400_000) : null)
      await tx.update(pieceOperations).set({ status: 'AT_VENDOR', startedAt: now, completedAt: null })
        .where(inArray(pieceOperations.id, chosen.map(p => p.opId)))
      // The GST delivery challan of this send (numbered when none was typed)
      const challanNo = await createChallanOnSend(tx, {
        taskId: task.id, woId: task.woId, jobCardId: task.jobCardId, vendorId, process: op.operationName ?? null,
        qty: chosen.length, challanNo: input.challanNo, expectedReturn, userId: userIdOf(req), at: now,
      })
      if (input.vehicleNo) await tx.update(jobWorkChallans).set({ vehicleNo: input.vehicleNo }).where(eq(jobWorkChallans.challanNo, challanNo))
      await tx.update(lotTasks).set({
        status: 'IN_PROGRESS', startedAt: task.startedAt ?? now, vendorId, challanNo, sentAt: now,
        sentQty: task.sentQty + chosen.length, expectedReturn, updatedAt: now,
      }).where(eq(lotTasks.id, task.id))
      // The operation's subcontracting fields, as before
      await tx.update(jobCards).set({ vendorId, sendDate: now, expectedReturn: expectedReturn ?? undefined }).where(eq(jobCards.id, task.jobCardId))
      await recomputeWorkOrder(tx, task.woId)
      return { id: task.id, taskNo: task.taskNo, sent: chosen.length, vendor, challanNo, woId: task.woId }
    })
    announce('task-updated', { taskId, woId: result.woId })
    const { woId: _w, ...rest } = result
    success(res, rest, 'Sent to vendor')
  }),
  /** Pieces back from the vendor: OK / rejected like a piece result. The task is DONE once nothing is left to do. */
  receive: handle(async (req, res) => {
    const taskId = req.params.id
    const userId = userIdOf(req)
    const input: ReceiveInput = bodyOf<ReceiveTaskBody>(req)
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
      // The pieces come off the job-work challans they went out on (ITC-04)
      await bookReceiptOnChallans(tx, { taskId: task.id, ok: ok.length, rejected: rej.length, at: now, userId })
      // Nothing left at the vendor or to send: the outsourced task is done
      const left = (await taskPieces(tx, task)).filter(r => [...OPEN_STATES, ...BUSY_STATES].includes(r.state))
      if (!left.length) await tx.update(lotTasks).set({ status: 'DONE', completedAt: now }).where(eq(lotTasks.id, task.id))
      await recomputeWorkOrder(tx, task.woId)
      return { id: task.id, taskNo: task.taskNo, ok: ok.length, rejected: rej.length, ncrNo, done: !left.length, woId: task.woId }
    })
    announce('task-pieces', { taskId, woId: result.woId })
    const { woId: _w, ...rest } = result
    success(res, rest, 'Received from vendor')
  }),

  // ── Operator ────────────────────────────────────────────────────────────
  myQueue: handle(async (req, res) => {
    const operatorId = await resolveListOperator(req)
    // The tablet sends the machine it is signed in at: that machine's whole queue comes first
    const machineId = typeof req.query.machineId === 'string' ? req.query.machineId : undefined
    success(res, operatorId ? await views.myQueue(operatorId, machineId) : { machines: [], canTake: [] })
  }),
  taskDetail: handle(async (req, res) => success(res, await views.taskDetail(req.params.id))),
  /** An OPEN / unassigned task (or a paused one, for a shift handover) → the operator and the chosen machine. */
  take: handle(async (req, res) => {
    const body = bodyOf<{ operatorId?: string | null; machineId?: string | null }>(req)
    const taskId = req.params.id
    const actor = await resolveActor(req, body.operatorId)
    const machineId = body.machineId
    const result = await db.transaction(async (tx) => {
      const { task, op } = await lockTask(tx, taskId, 'taken')
      if (task.isExternal) throw new AppError(`${task.taskNo} is an outsourced step — it goes to the vendor, not on a machine`, 400)
      // In-house work has no machine: taking it makes it mine, wherever I am signed in
      const manual = op.workType === 'MANUAL'
      if (task.operatorId === actor.operatorId && (manual || ((!machineId || machineId === task.machineId) && task.machineId))) {
        return { id: task.id, taskNo: task.taskNo, status: task.status, machineId: task.machineId, operatorId: task.operatorId, woId: task.woId }
      }
      if (task.status === 'IN_PROGRESS') throw new AppError(`${task.taskNo} is running — it can be taken over once it is paused`, 409)
      if (actor.enforceOwner && task.operatorId && task.operatorId !== actor.operatorId && task.status !== 'PAUSED') {
        await assertTaskOwner(tx, task, actor)
      }
      const mId = manual ? null : machineId ?? task.machineId
      if (!manual && !mId) throw new AppError('Pick the machine you will run it on', 422)
      if (mId && task.status === 'PAUSED' && task.machineId && mId !== task.machineId) {
        throw new AppError(`${task.taskNo} is paused on its machine — take it there, or ask the planner to split off the pieces not started`, 409)
      }
      if (mId) await checkMachine(tx, mId, op.machineType)
      const now = new Date()
      const [row] = await tx.update(lotTasks).set({
        operatorId: actor.operatorId,
        machineId: mId,
        status: task.status === 'OPEN' ? 'ASSIGNED' : task.status,
        ...(mId && mId !== task.machineId && { queueRank: await nextQueueRank(tx, mId) }),
        assignedAt: now,
        updatedAt: now,
      }).where(eq(lotTasks.id, taskId))
        .returning({ id: lotTasks.id, taskNo: lotTasks.taskNo, status: lotTasks.status, machineId: lotTasks.machineId, operatorId: lotTasks.operatorId })
      return { ...row, woId: task.woId }
    })
    announce('task-updated', { taskId, woId: result.woId, machineId: result.machineId })
    success(res, result, 'Task taken')
  }),
  /** Start (ASSIGNED / PAUSED → IN_PROGRESS) on its machine; a paused task resumes. Machine RUNNING. */
  start: handle(async (req, res) => {
    const body = bodyOf<{ operatorId?: string | null; machineId?: string | null }>(req)
    const taskId = req.params.id
    const actor = await resolveActor(req, body.operatorId)
    const machineId = body.machineId
    const shiftId = await shiftOf(actor.operatorId)
    const result = await db.transaction(async (tx) => {
      const { task, op } = await lockTask(tx, taskId, 'started')
      if (task.isExternal) throw new AppError(`${task.taskNo} is an outsourced step — send it to the vendor instead`, 400)
      await assertTaskOwner(tx, task, actor)
      if (task.status === 'IN_PROGRESS') return { id: task.id, taskNo: task.taskNo, status: task.status, firstOffStatus: task.firstOffStatus, woId: task.woId, machineId: task.machineId }

      // In-house work runs without a machine
      const manual = op.workType === 'MANUAL'
      let mId = manual ? null : task.machineId
      if (!manual && machineId && machineId !== task.machineId) {
        if (task.status === 'PAUSED') throw new AppError(`${task.taskNo} is paused on its machine — resume it there`, 409)
        mId = machineId
      }
      if (!manual && !mId) throw new AppError('No machine for this task yet — pick the machine first', 422)
      if (mId) await checkMachine(tx, mId, op.machineType)

      const now = new Date()
      const resuming = task.status === 'PAUSED'
      // Work starting on the machine ends any stop open on it (this job's or one left open by another job)
      if (mId) await closeMachineDowntime(mId, tx)
      else if (resuming && task.machineId) await closeOpenDowntime(task.jobCardId, tx, task.machineId)

      const patch: Partial<typeof lotTasks.$inferInsert> = {
        status: 'IN_PROGRESS', startedAt: task.startedAt ?? now, operatorId: task.operatorId ?? actor.operatorId,
        machineId: mId, updatedAt: now,
      }
      if (mId && mId !== task.machineId) patch.queueRank = await nextQueueRank(tx, mId)
      if (mId && task.firstOffStatus === 'PENDING') {
        const reuse = await reusableFirstOff(tx, task, op, mId)
        if (reuse) Object.assign(patch, { firstOffStatus: 'REUSED' as FirstOffStatus, firstOffReusedFrom: reuse.id, firstOffAt: now, firstOffNote: `Same setup as ${reuse.taskNo}` })
      }
      const [row] = await tx.update(lotTasks).set(patch).where(eq(lotTasks.id, taskId))
        .returning({ id: lotTasks.id, taskNo: lotTasks.taskNo, status: lotTasks.status, firstOffStatus: lotTasks.firstOffStatus })
      if (mId) await tx.update(machines).set({ currentStatus: 'RUNNING' }).where(eq(machines.id, mId))
      await logJobAction(tx, task, { operatorId: actor.operatorId, machineId: mId, shiftId, action: resuming ? 'RESUME' : 'START' })
      await recomputeWorkOrder(tx, task.woId)
      return { ...row, woId: task.woId, machineId: mId }
    })
    announce('task-started', { taskId, woId: result.woId, machineId: result.machineId, operatorId: actor.operatorId })
    success(res, result, 'Task started')
  }),
  /** Pause with a downtime reason (BREAKDOWN raises a maintenance ticket). Allowed while the work order is on hold. */
  pause: handle(async (req, res) => {
    const body = bodyOf<PauseTaskBody>(req)
    const taskId = req.params.id
    const actor = await resolveActor(req, body.operatorId)
    const reason: DowntimeReason = body.reason
    const notes: string | null | undefined = body.notes
    const shiftId = await shiftOf(actor.operatorId)
    const result = await db.transaction(async (tx) => {
      const { task, op } = await lockTask(tx, taskId, 'paused', { anyWoStatus: true })
      await assertTaskOwner(tx, task, actor)
      if (task.status === 'PAUSED') return { id: task.id, taskNo: task.taskNo, status: task.status, woId: task.woId, machineId: task.machineId, downtime: null }
      if (task.status !== 'IN_PROGRESS') throw new AppError(`${task.taskNo} is not running`, 409)
      const now = new Date()
      await tx.update(lotTasks).set({ status: 'PAUSED', updatedAt: now }).where(eq(lotTasks.id, taskId))
      await closeTaskActivity(tx, task.id, 'PAUSE', now)
      // In-house work (no machine): paused, without machine downtime
      if (!task.machineId) return { id: task.id, taskNo: task.taskNo, status: 'PAUSED' as const, woId: task.woId, machineId: null, downtime: null }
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
    success(res, {
      id: result.id, taskNo: result.taskNo, status: result.status,
      downtimeId: result.downtime?.downtimeId, maintenanceTicketId: result.downtime?.maintenanceTicketId,
    }, 'Task paused')
  }),
  resume: handle(async (req, res) => {
    const body = bodyOf<{ operatorId?: string | null }>(req)
    const taskId = req.params.id
    const actor = await resolveActor(req, body.operatorId)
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
    success(res, { id: result.id, taskNo: result.taskNo, status: result.status }, 'Task resumed')
  }),
  /**
   * Finish the task. Refused while a piece is in process / at the vendor. Pieces still to do here (ready, waiting,
   * rework) keep it open: the answer says how many — unless `splitRemaining`, which moves the not-started ones to a
   * new OPEN task first.
   */
  complete: handle(async (req, res) => {
    const body = bodyOf<{ operatorId?: string | null; splitRemaining?: boolean }>(req)
    const taskId = req.params.id
    const actor = await resolveActor(req, body.operatorId)
    const opts: { splitRemaining?: boolean } = { splitRemaining: body.splitRemaining }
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
    success(res, rest, rest.completed ? 'Task finished' : rest.message ?? 'Pieces still to do')
  }),
  /** Ready (or rework) pieces → IN_PROCESS at this operation. Optional: finishing accepts ready pieces directly. */
  startPieces: handle(async (req, res) => {
    const body = bodyOf<{ operatorId?: string | null; pieceIds: string[] }>(req)
    const taskId = req.params.id
    const actor = await resolveActor(req, body.operatorId)
    const pieceIds = body.pieceIds
    const result = await db.transaction(async (tx) => {
      const { task } = await lockTask(tx, taskId, 'worked on')
      await assertTaskOwner(tx, task, actor)
      assertRunnable(task, 'start pieces')
      const rows = await taskPieces(tx, task)
      assertNotLocked(task, rows, pieceIds)
      const { todo, skipped } = pickPieces(task, rows.filter(r => pieceIds.includes(r.pieceId)), pieceIds, STARTABLE, 'started', ['IN_PROCESS'])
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
    success(res, { started: result.started, skipped: result.skipped }, 'Pieces started')
  }),
  /**
   * Bulk result for pieces of the task (ready / in process / rework). OK needs a cleared first-off; OK at the last
   * operation makes the piece OK. Rejected: the piece stops everywhere, NCR raised; tool wear for OK + rejected.
   * Rework: stays here as REWORK. Pieces already OK / rejected this way are skipped (double tap / retry).
   */
  completePieces: handle(async (req, res) => {
    const body = bodyOf<CompletePiecesBody>(req)
    const actor = await resolveActor(req, body.operatorId)
    const taskId = req.params.id
    const input: PieceResultInput = body
    if (input.result === 'REJECTED' && !input.reason) throw new AppError('Pick the reject reason', 422)
    // Pieces another operator has open right now (measuring / recording) are theirs
    assertPiecesFree(input.pieceIds, req.user?.userId)
    // Counting pieces needs the operator's shift (piece log); checked before anything is written
    const shiftId = input.result === 'REWORK' ? null : await shiftOf(actor.operatorId)
    let lowTools: { code: string; life: number }[] = []
    const result = await db.transaction(async (tx) => {
      const { task, op } = await lockTask(tx, taskId, 'worked on')
      await assertTaskOwner(tx, task, actor)
      assertRunnable(task, 'record pieces', true)
      if (input.result === 'OK' && !FIRST_OFF_CLEARED.includes(task.firstOffStatus)) throw new AppError(firstOffBlockText(task), 409)

      const rows = await taskPieces(tx, task)
      assertNotLocked(task, rows, input.pieceIds)
      const skip: TaskPieceState[] = input.result === 'OK' ? ['OK'] : input.result === 'REJECTED' ? ['REJECTED'] : []
      const verb = input.result === 'OK' ? 'recorded OK' : input.result === 'REJECTED' ? 'rejected' : 'sent to rework'
      // Proper order: no OK / rework during setup, and only for pieces actually machined here
      const [runningNow] = await tx.select({ activity: jobTimeLogs.activity }).from(jobTimeLogs)
        .where(and(eq(jobTimeLogs.taskId, task.id), isNull(jobTimeLogs.endedAt))).limit(1)
      const wanted = new Set(input.pieceIds)
      // startFirst: a piece not started yet is started and recorded in this one step (the tablet's "+1")
      const notMachined = input.startFirst ? [] : rows.filter(r => wanted.has(r.pieceId) && !skip.includes(r.state) && STARTABLE.includes(r.state)).map(r => r.pieceNo)
      const orderBlock = resultBlock(input.result, { runningActivity: runningNow?.activity ?? null, notMachined })
      if (orderBlock) throw new AppError(orderBlock, 409)
      const allowed = input.startFirst ? [...new Set([...RESULT_FROM[input.result], ...STARTABLE])] : RESULT_FROM[input.result]
      const { todo, skipped } = pickPieces(task, rows, input.pieceIds, allowed, verb, skip)
      if (!todo.length) return { changed: 0, skipped, result: input.result, ncrNo: null, woId: task.woId, machineId: task.machineId }
      // A piece measured out of limits at this operation is not OK: reject it, send it to rework, or measure it again
      if (input.result === 'OK') {
        const ng = await tx.selectDistinct({ pieceId: pieceMeasurements.pieceId }).from(pieceMeasurements).where(and(
          eq(pieceMeasurements.jobCardId, task.jobCardId), inArray(pieceMeasurements.pieceId, todo.map(p => p.pieceId)), eq(pieceMeasurements.result, 'NG'),
        ))
        if (ng.length) {
          const ngIds = new Set(ng.map(r => r.pieceId))
          const nos = todo.filter(p => ngIds.has(p.pieceId)).map(p => p.pieceNo)
          throw new AppError(`${nos.length === 1 ? 'Piece' : 'Pieces'} ${listNos(nos)} measured out of limits — reject, send to rework, or measure again`, 409)
        }
      }

      // When the operator tapped (a result replayed from the offline outbox keeps its time)
      const now = tapTime(body.clientAt, isOutboxRequest(req))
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
    if (req.user?.userId) releasePieces(taskId, req.user.userId, input.pieceIds)
    success(res, rest, 'Pieces recorded')
  }),
  /**
   * Operator: the first N pieces (the trial batch) are made — send them for setting approval. Creates the setting
   * approval report for the task (status REQUESTED); the other pieces stay locked until quality approves it.
   */
  sendTrial: handle(async (req, res) => {
    const body = bodyOf<{ operatorId?: string | null }>(req)
    const taskId = req.params.id
    const actor = await resolveActor(req, body.operatorId)
    const result = await db.transaction(async (tx) => {
      const { task } = await lockTask(tx, taskId, 'changed')
      await assertTaskOwner(tx, task, actor)
      if (task.isExternal) throw new AppError('Outsourced steps have no setting approval', 400)
      if (task.status !== 'IN_PROGRESS') throw new AppError(`Start ${task.taskNo} first, then send the first pieces`, 409)
      const sent = await sendTrialForApproval(tx, task, actor.operatorId)
      return { ...sent, taskNo: task.taskNo, woId: task.woId, machineId: task.machineId }
    })
    emitToRoom('quality', 'first-off-requested', { taskId, woId: result.woId, taskNo: result.taskNo })
    announce('task-updated', { taskId, woId: result.woId, machineId: result.machineId })
    await createNotification(null, 'FIRST_OFF', 'Setting approval requested', `${result.taskNo}: the first ${result.qty} piece${result.qty === 1 ? '' : 's'} wait for setting approval ${result.approvalNo}`, { taskId, settingApprovalId: result.settingApprovalId })
    success(res, { id: taskId, taskNo: result.taskNo, settingApprovalId: result.settingApprovalId, approvalNo: result.approvalNo, qty: result.qty }, 'Sent for setting approval')
  }),
  /** Operator: the first piece after the setup is ready for QC (status REQUESTED; the piece is in process). */
  requestFirstOff: handle(async (req, res) => {
    const body = bodyOf<{ operatorId?: string | null; pieceId: string }>(req)
    if (!body.pieceId) throw new AppError('Choose the first-off piece', 422)
    const taskId = req.params.id
    const actor = await resolveActor(req, body.operatorId)
    const pieceId = body.pieceId
    const result = await db.transaction(async (tx) => {
      const { task } = await lockTask(tx, taskId, 'changed')
      await assertTaskOwner(tx, task, actor)
      if (task.isExternal) throw new AppError('Outsourced steps have no first-off', 400)
      if (task.trialQty > 0) throw new AppError(`${task.taskNo} has a trial batch of ${task.trialQty} — send the first pieces for setting approval instead`, 409)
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
    success(res, { id: result.id, taskNo: result.taskNo, firstOffStatus: result.firstOffStatus }, 'First-off requested')
  }),
  // Timers answer with the task's new timeline: the tablet shows it without loading the whole task again
  /**
   * Starts an activity on the task (ending the running one) at the operator's tap; a paused task resumes. Per-piece
   * ones may name a piece. taskChanged: more than the timeline changed (task resumed, piece started).
   */
  startActivity: handle(async (req, res) => {
    const body = bodyOf<TaskActivityBody>(req)
    const taskId = req.params.id
    const actor = await resolveActor(req, body.operatorId)
    const input: TaskActivityInput = body
    const tapped = tapTime(input.clientAt, isOutboxRequest(req))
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
      const blocked = activityBlock(
        { perPiece: PIECE_ACTIVITIES.includes(input.activity), needsMachine: SETUP_ACTIVITIES.includes(input.activity), label: ACTIVITY_TEXT[input.activity] },
        { pieceId, machineId: task.machineId },
      )
      if (blocked) throw new AppError(blocked, 422)
      let pieceStarted = false
      if (pieceId) {
        const all = await taskPieces(tx, task)
        const piece = all.find(r => r.pieceId === pieceId)
        if (!piece) throw new AppError(`That piece is not in task ${task.taskNo}`, 422)
        if (!COMPLETABLE.includes(piece.state)) throw new AppError(`Piece ${piece.pieceNo} is ${STATE_TEXT[piece.state]} — pick another piece`, 422)
        assertNotLocked(task, all, [pieceId])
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
        machineId: task.machineId, shiftId, activity: input.activity, label: input.label ?? null, startedAt, notes: input.notes ?? null,
      }).returning({ id: jobTimeLogs.id, activity: jobTimeLogs.activity, pieceId: jobTimeLogs.pieceId, startedAt: jobTimeLogs.startedAt })
      if (pieceStarted) await recomputeWorkOrder(tx, task.woId)
      return { log, taskChanged: resumed || pieceStarted, woId: task.woId, machineId: task.machineId }
    })
    announce('task-activity', {
      taskId, woId: result.woId, machineId: result.machineId, activity: input.activity, pieceId: result.log.pieceId, clientId: input.clientId ?? null,
    })
    const { taskChanged } = result
    success(res, { timeline: await views.taskTimeline(req.params.id), taskChanged }, 'Timer started')
  }),
  /** Stops the timer of the task (nothing running) at the operator's tap. Allowed while the work order is on hold. */
  stopActivity: handle(async (req, res) => {
    const body = bodyOf<TaskStopActivityBody>(req)
    const taskId = req.params.id
    const actor = await resolveActor(req, body.operatorId)
    const input: TimerTap = body
    const result = await db.transaction(async (tx) => {
      const { task } = await lockTask(tx, taskId, 'timed', { anyWoStatus: true, anyTaskStatus: true })
      await assertTaskOwner(tx, task, actor)
      await closeTaskActivity(tx, task.id, 'STOP', await clampTap(tx, task.id, tapTime(input.clientAt, isOutboxRequest(req))))
      return { woId: task.woId, machineId: task.machineId }
    })
    announce('task-activity', { taskId, woId: result.woId, machineId: result.machineId, activity: null, pieceId: null, clientId: input.clientId ?? null })
    const taskChanged = false
    success(res, { timeline: await views.taskTimeline(req.params.id), taskChanged }, 'Timer stopped')
  }),
}
