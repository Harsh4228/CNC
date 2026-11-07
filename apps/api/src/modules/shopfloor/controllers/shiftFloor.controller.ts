// Shift-floor actions the operator and shift reports are built on:
//   breaks (operator picks the kind; the machine keeps running or is stopped with a reason),
//   handover (operator → operator, shift → shift, late start; the operator OR a supervisor records it, and whoever
//   did not record it is notified), urgent stop (stop now, keep the piece or send it to rework),
//   P1 pre-empt (supervisor: pause what runs, put the P1 task first in the machine's queue).
// Every write is one transaction that locks the work order and task like the other task actions.
import { Request, Response, NextFunction, RequestHandler } from 'express'
import { and, asc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  lotTasks, jobTimeLogs, pieceOperations, productionPieces, operatorBreaks, shiftHandovers, downtimeLogs, employees, users, machines,
  workOrders,
} from '@/db/schema'
import { success } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import { createNotification } from '@/modules/notifications/notify'
import { hasPermission } from '@/modules/access/rolePermissions'
import { resolveActor } from '../actor'
import { openDowntime, closeOpenDowntime, announceDowntime, type DowntimeReason } from '../shopfloorOps'
import {
  lockTask, assertTaskOwner, closeTaskActivity, logJobAction, shiftOf, shiftOrNull, refreshMachine, resumeInTx, refOf,
  checkMachine, checkOperator, nextQueueRank, announce, assertWoOpen, type Task,
} from '@/modules/production/taskEngine'
import type { Db } from '@/modules/engineering/drawingLinks'
import type { z } from 'zod'
import type { startBreakBody, endBreakBody, handoverBody, urgentStopBody, preemptBody } from '../shopfloor.validation'

const handle = (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  async (req, res, next: NextFunction) => {
    try { await fn(req, res) } catch (err) { next(err) }
  }

/** A time the caller gave: never in the future, never more than a day back; otherwise now. */
const MAX_BACKDATE_MS = 24 * 3_600_000
const whenOf = (given: Date | null | undefined, now = new Date()) => {
  if (!given) return now
  if (given.getTime() > now.getTime() + 60_000) throw new AppError('That time is in the future', 422)
  if (now.getTime() - given.getTime() > MAX_BACKDATE_MS) throw new AppError('That time is more than a day ago — ask a manager to correct it', 422)
  return given.getTime() > now.getTime() ? now : given
}

const isSupervisor = (req: Request) => hasPermission(req.user?.role, 'production.edit')

/** Tells an employee (through their login) something was recorded about them by someone else. */
const tell = async (employeeId: string | null | undefined, title: string, message: string, data: Record<string, unknown>) => {
  if (!employeeId) return
  const [u] = await db.select({ id: users.id }).from(users).where(eq(users.employeeId, employeeId)).limit(1)
  if (u) await createNotification(u.id, 'SHIFT_RECORD', title, message, data)
}

const nameOf = async (tx: Db, employeeId: string | null) => {
  if (!employeeId) return null
  const [e] = await tx.select({ name: employees.name }).from(employees).where(eq(employees.id, employeeId)).limit(1)
  return e?.name ?? null
}

/** The employee behind a login (null for a login with no employee record) */
const employeeOf = async (userId: string | undefined | null) => {
  if (!userId) return null
  const [u] = await db.select({ employeeId: users.employeeId }).from(users).where(eq(users.id, userId)).limit(1)
  return u?.employeeId ?? null
}

/** The task an operator is running right now (one operator never runs two machines at once). */
const runningTaskOf = async (tx: Db, operatorId: string) => {
  const rows = await tx.select({ id: lotTasks.id }).from(lotTasks)
    .where(and(eq(lotTasks.operatorId, operatorId), eq(lotTasks.status, 'IN_PROGRESS')))
  if (rows.length > 1) throw new AppError('This operator has more than one task running — stop one first', 409)
  return rows[0]?.id ?? null
}

const DEFAULT_STOP_REASON: Record<string, DowntimeReason> = { LUNCH: 'LUNCH_BREAK', TEA: 'OTHER', WASHROOM: 'OTHER', OTHER: 'OTHER' }

export const shiftFloorController = {
  // ── Breaks ────────────────────────────────────────────────────────────────
  /** The operator's open break (null = not on break) */
  currentBreak: handle(async (req, res) => {
    const q = req.query as { operatorId?: string }
    const actor = await resolveActor(req, q.operatorId)
    const [b] = await db.select().from(operatorBreaks)
      .where(and(eq(operatorBreaks.operatorId, actor.operatorId), isNull(operatorBreaks.endedAt))).limit(1)
    success(res, b ?? null)
  }),

  /**
   * Start a break. machineRunning=true: the machine keeps cycling, nothing else changes. machineRunning=false: the
   * operator's running task is paused (timer closed, downtime opened with the reason) and resumed when the break ends.
   */
  startBreak: handle(async (req, res) => {
    const body = req.body as z.infer<typeof startBreakBody>
    const actor = await resolveActor(req, body.operatorId)
    const recordedBy = req.user?.userId ?? null
    const onBehalf = (await employeeOf(recordedBy)) !== actor.operatorId
    const startedAt = whenOf(body.startedAt)
    const reason: DowntimeReason = body.machineRunning ? 'OTHER' : (body.stopReason ?? DEFAULT_STOP_REASON[body.breakType])
    const shiftId = await shiftOrNull(actor.operatorId)
    if (!body.machineRunning && !shiftId) throw new AppError('No shift is set for this operator — set one before stopping the machine for a break', 422)

    const result = await db.transaction(async (tx) => {
      await checkOperator(tx, actor.operatorId)
      const [open] = await tx.select({ id: operatorBreaks.id, breakType: operatorBreaks.breakType }).from(operatorBreaks)
        .where(and(eq(operatorBreaks.operatorId, actor.operatorId), isNull(operatorBreaks.endedAt))).for('update').limit(1)
      if (open) throw new AppError(`Already on a ${open.breakType.toLowerCase()} break — end it first`, 409)

      let task: Task | null = null
      let machineId: string | null = body.machineId ?? null
      let downtime: Awaited<ReturnType<typeof openDowntime>> | null = null
      let refNo = ''
      const runningId = await runningTaskOf(tx, actor.operatorId)
      if (runningId) {
        const locked = await lockTask(tx, runningId, 'paused', { anyWoStatus: true })
        task = locked.task
        machineId = task.machineId
        refNo = refOf(locked.op, task)
        // In-house work (no machine): the task just pauses for the break, no machine downtime
        if (!body.machineRunning && !task.machineId) {
          await closeTaskActivity(tx, task.id, 'BREAK', startedAt)
          await tx.update(lotTasks).set({ status: 'PAUSED', updatedAt: new Date() }).where(eq(lotTasks.id, task.id))
        } else if (!body.machineRunning && task.machineId) {
          await closeTaskActivity(tx, task.id, 'BREAK', startedAt)
          await tx.update(lotTasks).set({ status: 'PAUSED', updatedAt: new Date() }).where(eq(lotTasks.id, task.id))
          await logJobAction(tx, task, { operatorId: actor.operatorId, machineId: task.machineId, shiftId, action: 'PAUSE', notes: `${body.breakType} break` })
          downtime = await openDowntime(tx, {
            jobCardId: task.jobCardId, machineId: task.machineId, operatorId: actor.operatorId, shiftId: shiftId!, reason,
            notes: `${body.breakType} break${body.notes ? `: ${body.notes}` : ''}`, refNo,
          })
          await tx.update(downtimeLogs).set({ startTime: startedAt }).where(eq(downtimeLogs.id, downtime.downtimeId))
          await refreshMachine(tx, task.machineId)
        }
      }
      const [row] = await tx.insert(operatorBreaks).values({
        operatorId: actor.operatorId, machineId, shiftId, taskId: !body.machineRunning ? task?.id ?? null : null,
        breakType: body.breakType, startedAt, machineRunning: body.machineRunning,
        stopReason: body.machineRunning ? null : reason, notes: body.notes ?? null, recordedBy,
      }).returning()
      return { row, machineId, woId: task?.woId ?? null, taskId: task?.id ?? null, paused: !body.machineRunning && !!task, downtime, refNo }
    })
    if (result.downtime && result.machineId) await announceDowntime({ machineId: result.machineId, reason, refNo: result.refNo })
    if (result.taskId) announce('task-updated', { taskId: result.taskId, woId: result.woId, machineId: result.machineId })
    if (onBehalf) {
      await tell(actor.operatorId, 'Break recorded for you',
        `A ${body.breakType.toLowerCase()} break was recorded for you from ${startedAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}. Machine ${body.machineRunning ? 'kept running' : 'stopped'}.`,
        { breakId: result.row.id })
    }
    success(res, result.row, 'Break started', 201)
  }),

  /** End the open break; a machine stopped for it is resumed (the operator then starts the next timer). */
  endBreak: handle(async (req, res) => {
    const body = req.body as z.infer<typeof endBreakBody>
    const actor = await resolveActor(req, body.operatorId)
    const recordedBy = req.user?.userId ?? null
    const onBehalf = (await employeeOf(recordedBy)) !== actor.operatorId
    const shiftId = await shiftOrNull(actor.operatorId)
    const result = await db.transaction(async (tx) => {
      const [b] = await tx.select().from(operatorBreaks)
        .where(and(eq(operatorBreaks.operatorId, actor.operatorId), isNull(operatorBreaks.endedAt))).for('update').limit(1)
      if (!b) throw new AppError('No break is open for this operator', 409)
      const endedAt = whenOf(body.endedAt)
      if (endedAt < b.startedAt) throw new AppError('The break cannot end before it started', 422)
      await tx.update(operatorBreaks).set({ endedAt }).where(eq(operatorBreaks.id, b.id))
      let resumed = false
      let woId: string | null = null
      if (b.taskId) {
        const { wo, task } = await lockTask(tx, b.taskId, 'resumed', { anyWoStatus: true, anyTaskStatus: true })
        woId = task.woId
        if (task.status === 'PAUSED') {
          try { assertWoOpen(wo) } catch { return { b, endedAt, resumed: false, woId, machineId: task.machineId, taskId: task.id } }
          await resumeInTx(tx, task, actor, shiftId)
          resumed = true
        }
        return { b, endedAt, resumed, woId, machineId: task.machineId, taskId: task.id }
      }
      return { b, endedAt, resumed, woId, machineId: b.machineId, taskId: null as string | null }
    })
    if (result.taskId) announce('task-updated', { taskId: result.taskId, woId: result.woId, machineId: result.machineId })
    if (onBehalf) await tell(actor.operatorId, 'Break ended for you', 'Your break was ended by someone else. Start your next timer when you are back at the machine.', { breakId: result.b.id })
    success(res, { id: result.b.id, endedAt: result.endedAt, taskResumed: result.resumed }, 'Break ended')
  }),

  // ── Handover ──────────────────────────────────────────────────────────────
  /**
   * Operator (or shift) change on a machine. endedAt = when the outgoing operator really stopped, startedAt = when the
   * incoming one really started — a gap between them is shown on the reports as "no operator". A piece cycling at the
   * handover stays on the machine: its cycle time continues under the incoming operator.
   * Without fromOperator it is a late start: the first operator of the shift arrived after the shift began.
   */
  handover: handle(async (req, res) => {
    const body = req.body as z.infer<typeof handoverBody>
    const recordedBy = req.user?.userId ?? null
    const recorderEmp = await employeeOf(recordedBy)
    const supervisor = isSupervisor(req)
    const now = new Date()
    const startedAt = whenOf(body.startedAt, now)
    const endedAt = body.fromOperatorId ? whenOf(body.endedAt, now) : null
    if (endedAt && startedAt < endedAt) throw new AppError('The incoming operator cannot start before the outgoing one stopped', 422)
    if (body.fromOperatorId && body.fromOperatorId === body.toOperatorId) throw new AppError('Choose two different operators', 422)
    if (!supervisor && recorderEmp !== body.toOperatorId && recorderEmp !== body.fromOperatorId) {
      throw new AppError('Only the outgoing or the incoming operator (or a supervisor) can record a handover', 409)
    }
    const kind = body.fromOperatorId ? body.kind ?? 'OPERATOR_CHANGE' : 'LATE_START'

    const result = await db.transaction(async (tx) => {
      await checkOperator(tx, body.toOperatorId)
      if (body.fromOperatorId) await checkOperator(tx, body.fromOperatorId)
      const [m] = await tx.select({ id: machines.id, code: machines.code }).from(machines).where(eq(machines.id, body.machineId)).limit(1)
      if (!m) throw new AppError('Machine not found', 404)

      // The task on the machine: the one named, else the one running
      let taskId = body.taskId ?? null
      if (!taskId) {
        const [running] = await tx.select({ id: lotTasks.id }).from(lotTasks)
          .where(and(eq(lotTasks.machineId, body.machineId), eq(lotTasks.status, 'IN_PROGRESS'))).limit(2)
        taskId = running?.id ?? null
      }
      // The incoming operator may not be running a task on another machine
      const busyElsewhere = await runningTaskOf(tx, body.toOperatorId)
      if (busyElsewhere && busyElsewhere !== taskId) throw new AppError('The incoming operator is still running another task — stop it first', 409)

      let midCycle = false
      let woId: string | null = null
      if (taskId) {
        const { task } = await lockTask(tx, taskId, 'handed over', { anyWoStatus: true })
        woId = task.woId
        if (task.machineId !== body.machineId) throw new AppError(`${task.taskNo} is not on that machine`, 409)
        if (body.fromOperatorId && task.operatorId && task.operatorId !== body.fromOperatorId) {
          throw new AppError(`${task.taskNo} is not with the outgoing operator`, 409)
        }
        const [open] = await tx.select({ id: jobTimeLogs.id, activity: jobTimeLogs.activity, pieceId: jobTimeLogs.pieceId, startedAt: jobTimeLogs.startedAt })
          .from(jobTimeLogs).where(and(eq(jobTimeLogs.taskId, task.id), isNull(jobTimeLogs.endedAt))).limit(1)
        if (open && endedAt && endedAt < open.startedAt) throw new AppError('The handover time is before the running timer started', 422)
        midCycle = !!open && open.activity === 'CYCLE'
        if (open) await closeTaskActivity(tx, task.id, 'HANDOVER', endedAt ?? startedAt)
        await tx.update(lotTasks).set({ operatorId: body.toOperatorId, updatedAt: now }).where(eq(lotTasks.id, task.id))
        // The cycle carries on under the incoming operator, on the same piece
        if (open && midCycle) {
          await tx.insert(jobTimeLogs).values({
            jobCardId: task.jobCardId, taskId: task.id, lotId: task.lotId, pieceId: open.pieceId, operatorId: body.toOperatorId,
            machineId: task.machineId, shiftId: await shiftOrNull(body.toOperatorId), activity: 'CYCLE', startedAt,
            notes: 'Continued after handover',
          })
        }
      }
      const [row] = await tx.insert(shiftHandovers).values({
        kind, machineId: body.machineId, taskId, fromOperatorId: body.fromOperatorId ?? null, toOperatorId: body.toOperatorId,
        endedAt, startedAt, midCycle, notes: body.notes ?? null, recordedBy, notifiedAt: null,
      }).returning()
      return { row, woId, taskId, machineCode: m.code, from: await nameOf(tx, body.fromOperatorId ?? null), to: await nameOf(tx, body.toOperatorId) }
    })

    // Whoever did not record it is told (a manager recording for two operators tells both)
    const clock = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    const gap = endedAt ? Math.round((startedAt.getTime() - endedAt.getTime()) / 60000) : 0
    const text = result.row.kind === 'LATE_START'
      ? `${result.to} started on ${result.machineCode} at ${clock(startedAt)}.`
      : `${result.from} → ${result.to} on ${result.machineCode}: left ${clock(endedAt!)}, started ${clock(startedAt)}${gap > 0 ? ` (${gap} min with no operator)` : ''}${result.row.midCycle ? '; a piece was mid-cycle and continues' : ''}.`
    const told: string[] = []
    for (const emp of [body.fromOperatorId, body.toOperatorId]) {
      if (emp && emp !== recorderEmp) { await tell(emp, 'Handover recorded', text, { handoverId: result.row.id }); told.push(emp) }
    }
    if (told.length) await db.update(shiftHandovers).set({ notifiedAt: new Date() }).where(eq(shiftHandovers.id, result.row.id))
    if (result.taskId) announce('task-updated', { taskId: result.taskId, woId: result.woId, machineId: body.machineId })
    success(res, { ...result.row, gapMinutes: Math.max(0, gap) }, 'Handover recorded', 201)
  }),

  /** Handovers of a machine or operator in a period, for the screens that show who took over from whom */
  handovers: handle(async (req, res) => {
    const q = req.query as { machineId?: string; operatorId?: string; from?: string; to?: string }
    const from = q.from ? new Date(q.from) : new Date(Date.now() - 2 * 86_400_000)
    const to = q.to ? new Date(q.to) : new Date()
    const rows = await db.select().from(shiftHandovers)
      .where(and(
        q.machineId ? eq(shiftHandovers.machineId, q.machineId) : undefined,
        q.operatorId ? sql`(${shiftHandovers.toOperatorId} = ${q.operatorId} or ${shiftHandovers.fromOperatorId} = ${q.operatorId})` : undefined,
        gte(shiftHandovers.startedAt, from),
        lte(shiftHandovers.startedAt, to),
      ))
      .orderBy(asc(shiftHandovers.startedAt)).limit(200)
    success(res, rows)
  }),

  // ── Urgent stop ───────────────────────────────────────────────────────────
  /**
   * Stop the machine now. The piece in the machine is kept (resume later on the same machine, its cycle time continues)
   * or sent to rework. A piece to be scrapped is rejected through the normal reject action, which works on a paused task.
   */
  urgentStop: handle(async (req, res) => {
    const body = req.body as z.infer<typeof urgentStopBody>
    const actor = await resolveActor(req, body.operatorId)
    const shiftId = await shiftOf(actor.operatorId)
    const taskId = req.params.id
    const result = await db.transaction(async (tx) => {
      const { task, op } = await lockTask(tx, taskId, 'stopped', { anyWoStatus: true })
      await assertTaskOwner(tx, task, actor)
      if (task.status === 'PAUSED') return { already: true as const, task, kept: 0, reworked: 0 }
      if (task.status !== 'IN_PROGRESS' || !task.machineId) throw new AppError(`${task.taskNo} is not running`, 409)
      const now = new Date()
      await closeTaskActivity(tx, task.id, 'URGENT_STOP', now)
      await tx.update(lotTasks).set({ status: 'PAUSED', updatedAt: now }).where(eq(lotTasks.id, task.id))
      await logJobAction(tx, task, { operatorId: actor.operatorId, machineId: task.machineId, shiftId, action: 'PAUSE', notes: `Urgent stop: ${body.reason}` })
      const downtime = await openDowntime(tx, {
        jobCardId: task.jobCardId, machineId: task.machineId, operatorId: actor.operatorId, shiftId, reason: 'URGENT_JOB',
        notes: `Urgent stop: ${body.reason}`, refNo: refOf(op, task),
      })
      await refreshMachine(tx, task.machineId)

      const inProcess = await tx.select({ opId: pieceOperations.id, pieceId: pieceOperations.pieceId }).from(pieceOperations)
        .where(and(eq(pieceOperations.taskId, task.id), eq(pieceOperations.status, 'IN_PROCESS')))
      let reworked = 0
      if (inProcess.length && body.piece === 'REWORK') {
        await tx.update(pieceOperations).set({ status: 'REWORK', completedAt: now, operatorId: actor.operatorId, machineId: task.machineId, rejectReason: null, notes: `Urgent stop: ${body.reason}` })
          .where(inArray(pieceOperations.id, inProcess.map(p => p.opId)))
        await tx.update(productionPieces).set({ status: 'REWORK' }).where(inArray(productionPieces.id, inProcess.map(p => p.pieceId)))
        reworked = inProcess.length
      }
      return { already: false as const, task, kept: body.piece === 'KEEP' ? inProcess.length : 0, reworked, downtime, refNo: refOf(op, task) }
    })
    if (!result.already) {
      await announceDowntime({ machineId: result.task.machineId!, reason: 'URGENT_JOB', refNo: result.refNo })
      announce('task-updated', { taskId, woId: result.task.woId, machineId: result.task.machineId })
    }
    success(res, { taskNo: result.task.taskNo, status: 'PAUSED', piecesKept: result.kept, piecesToRework: result.reworked }, result.already ? 'Task was already stopped' : 'Machine stopped')
  }),

  // ── P1 pre-empt ───────────────────────────────────────────────────────────
  /**
   * Supervisor: a P1 lot has to run now. The running task on the machine is paused (reason P1_LOT, its piece stays in
   * the machine) and the P1 task goes first in that machine's queue. The paused task resumes from the queue afterwards.
   */
  preempt: handle(async (req, res) => {
    const body = req.body as z.infer<typeof preemptBody>
    const actor = await resolveActor(req, null)
    const shiftId = await shiftOf(actor.operatorId)
    const runningId = req.params.id
    const result = await db.transaction(async (tx) => {
      const { task: running, op } = await lockTask(tx, runningId, 'pre-empted', { anyWoStatus: true })
      if (running.status !== 'IN_PROGRESS' || !running.machineId) throw new AppError(`${running.taskNo} is not running`, 409)
      const { task: p1, op: p1op } = await lockTask(tx, body.p1TaskId, 'started')
      if (p1.id === running.id) throw new AppError('Choose a different task for the P1 lot', 422)
      if (p1.isExternal) throw new AppError(`${p1.taskNo} is an outsourced step`, 422)
      if (p1.machineId && p1.machineId !== running.machineId) throw new AppError(`${p1.taskNo} is on another machine — move it to this machine first`, 409)
      await checkMachine(tx, running.machineId, p1op.machineType)

      const now = new Date()
      await closeTaskActivity(tx, running.id, 'PREEMPT', now)
      await tx.update(lotTasks).set({ status: 'PAUSED', updatedAt: now }).where(eq(lotTasks.id, running.id))
      await logJobAction(tx, running, { operatorId: actor.operatorId, machineId: running.machineId, shiftId, action: 'PAUSE', notes: `P1 lot ${p1.taskNo}` })
      await openDowntime(tx, {
        jobCardId: running.jobCardId, machineId: running.machineId, operatorId: actor.operatorId, shiftId, reason: 'P1_LOT',
        notes: `Pre-empted by P1 task ${p1.taskNo}${body.notes ? `: ${body.notes}` : ''}`, refNo: refOf(op, running),
      })

      // P1 first in the queue: one rank before the lowest open one
      const [{ minRank }] = await tx.select({ minRank: sql<number | null>`min(${lotTasks.queueRank})` }).from(lotTasks)
        .where(and(eq(lotTasks.machineId, running.machineId), sql`${lotTasks.status} not in ('DONE','CANCELLED')`))
      const firstRank = minRank === null || minRank === undefined ? 0 : Number(minRank) - 1
      await tx.update(lotTasks).set({
        machineId: running.machineId, status: p1.status === 'OPEN' ? 'ASSIGNED' : p1.status, queueRank: firstRank,
        assignedBy: req.user?.userId ?? null, assignedAt: now, updatedAt: now,
      }).where(eq(lotTasks.id, p1.id))
      await refreshMachine(tx, running.machineId)
      const [woP1] = await tx.select({ woNo: workOrders.woNo }).from(workOrders).where(eq(workOrders.id, p1.woId)).limit(1)
      return { running, p1, machineId: running.machineId, woNo: woP1?.woNo, refNo: refOf(op, running), p1Operator: p1.operatorId }
    })
    await announceDowntime({ machineId: result.machineId, reason: 'P1_LOT', refNo: result.refNo })
    announce('task-updated', { taskId: result.running.id, woId: result.running.woId, machineId: result.machineId })
    announce('task-updated', { taskId: result.p1.id, woId: result.p1.woId, machineId: result.machineId })
    // The operator who was running is told their task was pre-empted
    await tell(result.running.operatorId, 'Your task was stopped for a P1 lot',
      `${result.running.taskNo} was paused so ${result.p1.taskNo}${result.woNo ? ` (${result.woNo})` : ''} can run first. Your task stays on the machine and resumes after it.`,
      { taskId: result.running.id, p1TaskId: result.p1.id })
    success(res, { pausedTask: result.running.taskNo, p1Task: result.p1.taskNo, machineId: result.machineId }, 'P1 lot is first on the machine')
  }),
}

// Used by tests / other modules
export { nextQueueRank }
