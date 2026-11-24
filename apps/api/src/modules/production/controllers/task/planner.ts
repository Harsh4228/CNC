// Planner: work order board, assigning, distributing, splitting and moving pieces, machine queues.
import { and, asc, count, eq, inArray, isNotNull, notInArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { workOrders, jobCards, machines, pieceOperations, lotTasks, finishedGoods } from '@/db/schema'
import { success } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import { MOVABLE, TERMINAL_TASK } from '../../taskRules'
import { WO_BLOCK_TEXT, announce, lockWorkOrder, lockTask, lockTasks, lastJobCardId, taskPieces, pickPieces, checkMachine, assertPockets, checkOperator, nextQueueRank, recomputeWorkOrder, workOrderMode, assertTaskMode, finishedGoodsRoom, splitOff, assertSameOperation, cancelIfEmpty, type WoStatus, type TaskPiece } from '../../taskEngine'
import * as views from '../../tasks.queries'
import type { AssignTaskBody, SplitTaskBody, DistributeTaskBody, PlanMachinesBody } from '../../tasks.validation'
import { type AssignInput, type SplitInput, bodyOf, handle, noMachine, userIdOf } from './shared'

export const plannerHandlers = {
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
}
