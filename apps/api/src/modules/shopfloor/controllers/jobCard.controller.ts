// HTTP handlers for the job-card flow: start / pause / resume / stop / reopen, piece quantity log, pieces,
// activity timers, piece results and the status view.
import { Request, Response, NextFunction } from 'express'
import { eq, desc } from 'drizzle-orm'
import { db } from '@/config/database'
import { jobCards, jobCardLogs, pieceLogs, machines, workOrders } from '@/db/schema'
import { success } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import { emitToRoom } from '@/sockets'
import type { JobActionBody, PauseBody, LogPiecesBody, ActivityBody, PieceResultBody } from '../shopfloor.validation'
import { resolveActor } from '../actor'
import { round, withProgress } from '../shopfloor.helpers'
import {
  findJobCard, findLegacyJobCard, assertStatus, assertOwner, resolveShiftId, closeOpenDowntime, openDowntime,
  announceDowntime, resumeJobCard, logPieces, type DowntimeReason,
} from '../shopfloorOps'
import {
  jobPieces, startActivity, stopActivity, completePiece, jobTimeline, closeActivity, recordSetupActual,
} from '../pieceTracking'

export const jobCardController = {
  startJobCard: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { operatorId, machineId, shiftId } = req.body as JobActionBody
      const actor = await resolveActor(req, operatorId)
      const id = req.params.id

      const jc = await findLegacyJobCard(id)
      assertStatus(jc, ['PENDING', 'ASSIGNED', 'PAUSED'], 'start')
      assertOwner(jc, actor)
      if (jc.isExternal) throw new AppError(`${jc.jcNo} is an outsourced operation — it goes to the vendor through subcontracting, not on a machine`, 400)

      const resolvedMachineId = machineId ?? jc.machineId
      if (!resolvedMachineId) throw new AppError('No machine assigned to this job card. Please select a machine.', 400)

      const resolvedShiftId = shiftId ?? await resolveShiftId(actor.operatorId)

      // Starting a paused card behaves like resume: close its open downtime
      if (jc.status === 'PAUSED') await closeOpenDowntime(id)

      await db
        .update(jobCards)
        .set({
          status: 'IN_PROGRESS',
          startedAt: jc.startedAt ?? new Date(),
          operatorId: jc.operatorId ?? actor.operatorId,
          machineId: jc.machineId ?? resolvedMachineId,
        })
        .where(eq(jobCards.id, id))

      await db.insert(jobCardLogs).values({
        jobCardId: id,
        operatorId: actor.operatorId,
        machineId: resolvedMachineId,
        shiftId: resolvedShiftId,
        action: 'START',
        timestamp: new Date(),
      })

      await db.update(machines).set({ currentStatus: 'RUNNING' }).where(eq(machines.id, resolvedMachineId))

      emitToRoom('shopfloor', 'job-started', { jobCardId: id, machineId: resolvedMachineId, operatorId: actor.operatorId })
      emitToRoom('dashboard', 'job-started', { jobCardId: id })

      success(res, { jobCardId: id, status: 'IN_PROGRESS' }, 'Job card started')
    } catch (err) { next(err) }
  },

  pauseJobCard: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { operatorId, machineId, shiftId, reasonCategory, reason, description } = req.body as PauseBody
      const actor = await resolveActor(req, operatorId)
      const id = req.params.id

      const jc = await findLegacyJobCard(id)
      assertStatus(jc, ['IN_PROGRESS'], 'pause')
      assertOwner(jc, actor)

      const resolvedMachineId = machineId ?? jc.machineId
      if (!resolvedMachineId) throw new AppError('No machine assigned to this job card', 400)
      const resolvedShiftId = shiftId ?? await resolveShiftId(actor.operatorId)
      const resolvedReason: DowntimeReason = (reasonCategory ?? reason) ?? 'OTHER'
      const notes = description ?? undefined

      await db.update(jobCards).set({ status: 'PAUSED' }).where(eq(jobCards.id, id))

      await db.insert(jobCardLogs).values({
        jobCardId: id,
        operatorId: actor.operatorId,
        machineId: resolvedMachineId,
        shiftId: resolvedShiftId,
        action: 'PAUSE',
        timestamp: new Date(),
        notes,
      })

      // Log downtime; BREAKDOWN auto-creates a maintenance ticket
      const { downtimeId, maintenanceTicketId } = await openDowntime(db, {
        jobCardId: id, machineId: resolvedMachineId, operatorId: actor.operatorId, shiftId: resolvedShiftId,
        reason: resolvedReason, notes, refNo: jc.jcNo,
      })
      if (resolvedReason !== 'BREAKDOWN') {
        await db.update(machines).set({ currentStatus: 'IDLE' }).where(eq(machines.id, resolvedMachineId))
      }
      await announceDowntime({ machineId: resolvedMachineId, reason: resolvedReason, refNo: jc.jcNo, maintenanceTicketId })

      const result = { jobCardId: id, status: 'PAUSED', downtimeId, maintenanceTicketId }
      // The running activity ends with the pause; downtime runs from here
      await db.transaction((tx) => closeActivity(tx, req.params.id, 'PAUSE'))
      success(res, result, 'Job card paused')
    } catch (err) { next(err) }
  },

  resumeJobCard: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { operatorId, machineId, shiftId } = req.body as JobActionBody
      const actor = await resolveActor(req, operatorId)
      success(res, await resumeJobCard(req.params.id, actor, machineId, shiftId), 'Job card resumed')
    } catch (err) { next(err) }
  },

  stopJobCard: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { operatorId, machineId, shiftId } = req.body as JobActionBody
      const actor = await resolveActor(req, operatorId)
      const id = req.params.id

      const jc = await findLegacyJobCard(id)
      assertStatus(jc, ['IN_PROGRESS', 'PAUSED'], 'complete')
      assertOwner(jc, actor)

      const resolvedMachineId = machineId ?? jc.machineId
      if (!resolvedMachineId) throw new AppError('No machine assigned to this job card', 400)
      const resolvedShiftId = shiftId ?? await resolveShiftId(actor.operatorId)

      if (jc.status === 'PAUSED') await closeOpenDowntime(id)

      const completedAt = new Date()
      await db.update(jobCards).set({ status: 'COMPLETED', completedAt }).where(eq(jobCards.id, id))
      await db.insert(jobCardLogs).values({ jobCardId: id, operatorId: actor.operatorId, machineId: resolvedMachineId, shiftId: resolvedShiftId, action: 'COMPLETE', timestamp: completedAt })
      await db.update(machines).set({ currentStatus: 'IDLE' }).where(eq(machines.id, resolvedMachineId))

      emitToRoom('shopfloor', 'machine-status-changed', { machineId: resolvedMachineId, status: 'IDLE' })
      emitToRoom('dashboard', 'job-completed', { jobCardId: id })

      const result = { jobCardId: id, status: 'COMPLETED' }
      await db.transaction((tx) => closeActivity(tx, req.params.id, 'COMPLETE'))
      await recordSetupActual(req.params.id)
      success(res, result, 'Job card completed')
    } catch (err) { next(err) }
  },

  /**
   * Reopens a completed job card (finished by mistake, or pieces still to do) and puts it back in progress.
   * Operators may reopen their own card only while work is still open; supervisors may reopen any card.
   * The work order must still be open.
   */
  reopenJobCard: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { operatorId, machineId, shiftId } = req.body as JobActionBody
      const actor = await resolveActor(req, operatorId)
      // Work still open at this operation: unfinished pieces of its lots, or the quantity not yet made
      const jp = await jobPieces(req.params.id)
      let openWork: number
      if (jp.lots.length) {
        openWork = jp.pieces.filter(p => !['OK', 'REJECTED', 'REJECTED_EARLIER'].includes(p.state)).length
      } else {
        const jc = await findJobCard(req.params.id)
        openWork = Math.max(0, Number(jc.plannedQty ?? 0) - Number(jc.goodQty ?? 0))
      }

      const id = req.params.id
      const jc = await findLegacyJobCard(id)
      assertStatus(jc, ['COMPLETED'], 'reopen')
      assertOwner(jc, actor)
      if (jc.isExternal) throw new AppError('Outsourced operations are handled in subcontracting, not on the shop floor', 400)
      const [wo] = await db.select({ status: workOrders.status, woNo: workOrders.woNo }).from(workOrders).where(eq(workOrders.id, jc.woId)).limit(1)
      if (wo && ['COMPLETED', 'CLOSED', 'CANCELLED'].includes(wo.status)) {
        throw new AppError(`Work order ${wo.woNo} is ${wo.status.toLowerCase()} — its job cards cannot be reopened`, 400)
      }
      if (actor.enforceOwner && openWork <= 0) {
        throw new AppError('All pieces of this job card are finished — ask your supervisor if it must be reopened', 400)
      }
      const resolvedMachineId = machineId ?? jc.machineId
      if (!resolvedMachineId) throw new AppError('No machine assigned to this job card', 400)
      const resolvedShiftId = shiftId ?? await resolveShiftId(actor.operatorId)

      await db.update(jobCards).set({ status: 'IN_PROGRESS', completedAt: null }).where(eq(jobCards.id, id))
      await db.insert(jobCardLogs).values({
        jobCardId: id, operatorId: actor.operatorId, machineId: resolvedMachineId, shiftId: resolvedShiftId,
        action: 'RESUME', timestamp: new Date(), notes: 'Reopened after completion',
      })
      await db.update(machines).set({ currentStatus: 'RUNNING' }).where(eq(machines.id, resolvedMachineId))

      emitToRoom('shopfloor', 'job-started', { jobCardId: id, woId: jc.woId, machineId: resolvedMachineId, operatorId: actor.operatorId })
      emitToRoom('dashboard', 'job-started', { jobCardId: id, woId: jc.woId })
      success(res, { jobCardId: id, status: 'IN_PROGRESS' }, 'Job card reopened')
    } catch (err) { next(err) }
  },

  logPieces: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { operatorId, shiftId, goodQty, rejectQty, rejectReasons } = req.body as LogPiecesBody
      const actor = await resolveActor(req, operatorId)
      const result = await logPieces(req.params.id, actor, shiftId, goodQty, rejectQty, rejectReasons)
      success(res, result, 'Pieces logged')
    } catch (err) { next(err) }
  },

  // ── Pieces & activity timeline ───────────────────────────────────────────
  jobPieces: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await jobPieces(req.params.id))
    } catch (err) { next(err) }
  },

  startActivity: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as ActivityBody
      const actor = await resolveActor(req, body.operatorId)
      success(res, await startActivity(req.params.id, actor, body), 'Timer started')
    } catch (err) { next(err) }
  },

  stopActivity: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await resolveActor(req, (req.body as { operatorId?: string }).operatorId)
      success(res, await stopActivity(req.params.id, actor), 'Timer stopped')
    } catch (err) { next(err) }
  },

  completePiece: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as PieceResultBody
      const actor = await resolveActor(req, body.operatorId)
      success(res, await completePiece(req.params.id, req.params.pieceId, actor, body), 'Piece recorded')
    } catch (err) { next(err) }
  },

  timeline: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await jobTimeline(req.params.id))
    } catch (err) { next(err) }
  },

  getJobCardStatus: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [jc] = await db
        .select({
          id: jobCards.id,
          jcNo: jobCards.jcNo,
          status: jobCards.status,
          plannedQty: jobCards.plannedQty,
          goodQty: jobCards.goodQty,
          rejectQty: jobCards.rejectQty,
          startedAt: jobCards.startedAt,
          completedAt: jobCards.completedAt,
        })
        .from(jobCards)
        .where(eq(jobCards.id, id))
        .limit(1)
      if (!jc) throw new AppError('Job card not found', 404)

      const [logs, pieceLs] = await Promise.all([
        db
          .select({ id: jobCardLogs.id, action: jobCardLogs.action, timestamp: jobCardLogs.timestamp, notes: jobCardLogs.notes })
          .from(jobCardLogs)
          .where(eq(jobCardLogs.jobCardId, id))
          .orderBy(desc(jobCardLogs.timestamp)),
        db
          .select({ id: pieceLogs.id, goodQty: pieceLogs.goodQty, rejectQty: pieceLogs.rejectQty, loggedAt: pieceLogs.loggedAt })
          .from(pieceLogs)
          .where(eq(pieceLogs.jobCardId, id))
          .orderBy(desc(pieceLogs.loggedAt)),
      ])

      const end = jc.completedAt ?? new Date()
      const runningMinutes = jc.startedAt && ['IN_PROGRESS', 'COMPLETED'].includes(jc.status)
        ? Math.max(0, (end.getTime() - jc.startedAt.getTime()) / 60000)
        : 0
      const good = Number(jc.goodQty)

      success(res, {
        ...withProgress(jc),
        runningMinutes: Math.round(runningMinutes),
        // Wall-clock minutes per good piece since start (pauses included)
        avgCycleTimeMin: good > 0 && runningMinutes > 0 ? round(runningMinutes / good) : null,
        logs,
        pieceLogs: pieceLs,
      })
    } catch (err) { next(err) }
  },
}
