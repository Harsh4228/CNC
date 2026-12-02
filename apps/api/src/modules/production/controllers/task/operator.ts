// Operator tablet: take, start, pause, resume, complete, pieces, trial batch, timers.
import { isOutboxRequest } from '@/middleware/idempotency'
import { assertPiecesFree, releasePieces } from '@/modules/shopfloor/pieceClaims'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { jobCards, machines, productionPieces, pieceOperations, lotTasks, jobTimeLogs, pieceMeasurements } from '@/db/schema'
import { success } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import { emitToRoom } from '@/sockets'
import { createNotification } from '@/modules/notifications/notify'
import { resolveActor, resolveListOperator } from '@/modules/shopfloor/actor'
import { closeOpenDowntime, closeMachineDowntime, openDowntime, announceDowntime, bookOutput, notifyLowTools, type DowntimeReason } from '@/modules/shopfloor/shopfloorOps'
import { STARTABLE, COMPLETABLE, OPEN_STATES, BUSY_STATES, FIRST_OFF_CLEARED, activityBlock, RESULT_FROM, resultBlock, type TaskPieceState, type TaskStatus, type FirstOffStatus } from '../../taskRules'
import { SETUP_ACTIVITIES, PIECE_ACTIVITIES, ACTIVITY_TEXT, STATE_TEXT, announce, listNos, assertWoOpen, assertTaskOpen, assertTaskOwner, lockTask, refOf, lastJobCardId, taskPieces, pickPieces, firstOffBlockText, assertNotLocked, checkMachine, nextQueueRank, refreshMachine, closeTaskActivity, tapTime, clampTap, pausedSince, logJobAction, shiftOf, shiftOrNull, recomputeWorkOrder, splitOff, reusableFirstOff, resumeInTx, assertRunnable, serialList } from '../../taskEngine'
import * as views from '../../tasks.queries'
import { sendTrialForApproval } from '../../trialApproval'
import type { ChangePieceResultBody, CompletePiecesBody, TaskActivityBody, TaskStopActivityBody, PauseTaskBody } from '../../tasks.validation'
import { type PieceResultInput, type TaskActivityInput, type TimerTap, bodyOf, handle } from './shared'
import { plannerHandlers } from './planner'
import { qcHandlers } from './firstOffAndVendors'

const operatorHandlers = {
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
      // End of shift: the job belongs to the machine now — whoever runs the machine next continues it
      if (body.endShift) await tx.update(lotTasks).set({ operatorId: null, updatedAt: new Date() }).where(eq(lotTasks.id, taskId))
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
      // Left on the machine at a shift end: the operator who resumes it carries on with it
      if (!task.operatorId && actor.operatorId) await tx.update(lotTasks).set({ operatorId: actor.operatorId }).where(eq(lotTasks.id, task.id))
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
   * Change a piece's result here after it was booked: OK → rejected (found bad later: measured out of limits, seen
   * damaged) or rejected → OK (judged usable after all). Only while the piece has not moved on to a later operation.
   * The piece log gets the correcting entry (−1 good +1 reject, or back), an NCR for a new reject; tool wear is not
   * booked again (the piece was already machined).
   */
  changePieceResult: handle(async (req, res) => {
    const body = bodyOf<ChangePieceResultBody>(req)
    const actor = await resolveActor(req, body.operatorId)
    const taskId = req.params.id
    const pieceId = req.params.pieceId
    if (body.result === 'REJECTED' && !body.reason) throw new AppError('Pick the reject reason', 422)
    assertPiecesFree([pieceId], req.user?.userId)
    const shiftId = await shiftOf(actor.operatorId)
    const result = await db.transaction(async (tx) => {
      const { task, op } = await lockTask(tx, taskId, 'worked on')
      await assertTaskOwner(tx, task, actor)
      assertRunnable(task, 'change a piece result', true)
      const [row] = await taskPieces(tx, task, [pieceId])
      if (!row) throw new AppError(`This piece is not in task ${task.taskNo}`, 404)
      const from = row.opStatus
      if (from === body.result) return { changed: 0, pieceNo: row.pieceNo, result: body.result, ncrNo: null, woId: task.woId, machineId: task.machineId }
      if (from !== 'OK' && from !== 'REJECTED') throw new AppError(`Piece ${row.pieceNo} has no result here yet — use +1 / Reject`, 409)
      // Moved on: a later operation already worked on it — change it there
      const [later] = await tx.select({ seq: jobCards.sequence }).from(pieceOperations)
        .innerJoin(jobCards, eq(jobCards.id, pieceOperations.jobCardId))
        .where(and(eq(pieceOperations.pieceId, pieceId), eq(jobCards.woId, task.woId), sql`${jobCards.sequence} > ${task.sequence}`,
          inArray(pieceOperations.status, ['IN_PROCESS', 'OK', 'REJECTED', 'REWORK', 'AT_VENDOR'])))
        .limit(1)
      if (later) throw new AppError(`Piece ${row.pieceNo} is already at the next operation — change its result there`, 409)
      if (body.result === 'OK') {
        if (!FIRST_OFF_CLEARED.includes(task.firstOffStatus)) throw new AppError(firstOffBlockText(task), 409)
        const [ng] = await tx.select({ id: pieceMeasurements.id }).from(pieceMeasurements).where(and(
          eq(pieceMeasurements.jobCardId, task.jobCardId), eq(pieceMeasurements.pieceId, pieceId), eq(pieceMeasurements.result, 'NG'))).limit(1)
        if (ng) throw new AppError(`Piece ${row.pieceNo} is measured out of limits — measure it again first`, 409)
      }
      const now = new Date()
      await tx.update(pieceOperations).set({
        status: body.result, completedAt: now, operatorId: actor.operatorId,
        rejectReason: body.result === 'OK' ? null : body.reason ?? null,
        notes: `Changed from ${from} to ${body.result}${body.notes ? `: ${body.notes}` : ''}`,
      }).where(eq(pieceOperations.id, row.opId))
      const isLast = (await lastJobCardId(tx, task.woId)) === task.jobCardId
      await tx.update(productionPieces).set(body.result === 'OK'
        ? { status: isLast ? 'OK' : 'IN_PROCESS', rejectReason: null }
        : { status: 'REJECTED', rejectReason: body.reason ?? null }).where(eq(productionPieces.id, pieceId))
      // Correcting piece log: good and reject counts move by one, no tool wear (0 pieces made)
      const out = await bookOutput(tx, {
        jobCardId: task.jobCardId, refNo: refOf(op, task), routingOperationId: op.routingOperationId,
        operatorId: actor.operatorId, shiftId,
        goodQty: body.result === 'OK' ? 1 : -1,
        rejectQty: body.result === 'OK' ? -1 : 1,
        reasons: body.reason ? [body.reason] : [],
        ncrDetail: body.result === 'REJECTED' ? `${serialList([row])} (was OK)` : undefined,
      })
      await tx.update(lotTasks).set({ updatedAt: now }).where(eq(lotTasks.id, task.id))
      await recomputeWorkOrder(tx, task.woId)
      return { changed: 1, pieceNo: row.pieceNo, result: body.result, ncrNo: out.ncrNo, woId: task.woId, machineId: task.machineId }
    })
    if (result.changed) announce('task-pieces', { taskId, woId: result.woId, machineId: result.machineId, result: result.result })
    const { woId: _w, machineId: _m, ...rest } = result
    if (req.user?.userId) releasePieces(taskId, req.user.userId, [pieceId])
    success(res, rest, 'Piece result changed')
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

/** Every handler of the routes, one object as before the split */
export const taskController = { ...plannerHandlers, ...qcHandlers, ...operatorHandlers }
