import { Request, Response, NextFunction } from 'express'
import { shopfloorService, Actor, findJobCard } from './shopfloor.service'
import { success } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import type { JobActionBody, PauseBody, LogPiecesBody, LogDowntimeBody, ActivityBody, PieceResultBody } from './shopfloor.validators'
import { hasPermission } from '@/modules/access/access.service'
import {
  jobPieces, startActivity, stopActivity, completePiece, jobTimeline, closeActivity, recordSetupActual,
} from './pieceTracking.service'
import { db } from '@/config/database'

// Supervisors (roles that plan production) may act on behalf of an operator; everyone else acts as themselves.
const isSupervisor = (req: Request) => hasPermission(req.user?.role, 'production.edit')

const ownEmployeeId = async (req: Request) =>
  req.user?.userId ? shopfloorService.resolveEmployeeId(req.user.userId) : null

/**
 * The employee an action is recorded against. Operators are always themselves (a client-sent
 * operatorId is ignored) and may only touch their own job cards; supervisors may pass one.
 */
export const resolveActor = async (req: Request, requested?: string | null): Promise<Actor> => {
  const supervisor = isSupervisor(req)
  const operatorId = (supervisor ? requested : null) ?? (await ownEmployeeId(req))
  if (!operatorId) throw new AppError('Your user account is not linked to an employee record', 400)
  return { operatorId, enforceOwner: !supervisor }
}

/** my-jobs / my-history target: operators always see their own list. */
export const resolveListOperator = async (req: Request) =>
  (isSupervisor(req) ? (req.query.operatorId as string | undefined) : undefined) ?? (await ownEmployeeId(req))

export const shopfloorController = {
  resolveQrCode: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await shopfloorService.resolveQrCode(req.params.qrCode))
    } catch (err) { next(err) }
  },

  resolveQrCodeByBody: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await shopfloorService.resolveQrCode(req.body.qrCode))
    } catch (err) { next(err) }
  },

  startJobCard: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { operatorId, machineId, shiftId } = req.body as JobActionBody
      const actor = await resolveActor(req, operatorId)
      success(res, await shopfloorService.startJobCard(req.params.id, actor, machineId, shiftId), 'Job card started')
    } catch (err) { next(err) }
  },

  pauseJobCard: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { operatorId, machineId, shiftId, reasonCategory, reason, description } = req.body as PauseBody
      const actor = await resolveActor(req, operatorId)
      const result = await shopfloorService.pauseJobCard(req.params.id, actor, machineId, shiftId, reasonCategory ?? reason, description)
      // The running activity ends with the pause; downtime runs from here
      await db.transaction((tx) => closeActivity(tx, req.params.id, 'PAUSE'))
      success(res, result, 'Job card paused')
    } catch (err) { next(err) }
  },

  resumeJobCard: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { operatorId, machineId, shiftId } = req.body as JobActionBody
      const actor = await resolveActor(req, operatorId)
      success(res, await shopfloorService.resumeJobCard(req.params.id, actor, machineId, shiftId), 'Job card resumed')
    } catch (err) { next(err) }
  },

  stopJobCard: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { operatorId, machineId, shiftId } = req.body as JobActionBody
      const actor = await resolveActor(req, operatorId)
      const result = await shopfloorService.stopJobCard(req.params.id, actor, machineId, shiftId)
      await db.transaction((tx) => closeActivity(tx, req.params.id, 'COMPLETE'))
      await recordSetupActual(req.params.id)
      success(res, result, 'Job card completed')
    } catch (err) { next(err) }
  },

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
      success(res, await shopfloorService.reopenJobCard(req.params.id, actor, openWork, machineId, shiftId), 'Job card reopened')
    } catch (err) { next(err) }
  },

  logPieces: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { operatorId, shiftId, goodQty, rejectQty, rejectReasons } = req.body as LogPiecesBody
      const actor = await resolveActor(req, operatorId)
      const result = await shopfloorService.logPieces(req.params.id, actor, shiftId, goodQty, rejectQty, rejectReasons)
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
      success(res, await shopfloorService.getJobCardStatus(req.params.id))
    } catch (err) { next(err) }
  },

  logDowntime: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as LogDowntimeBody
      const actor = await resolveActor(req, body.operatorId)
      success(res, await shopfloorService.logDowntime(body, actor.operatorId), 'Downtime logged', 201)
    } catch (err) { next(err) }
  },

  getAvailableJobs: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await shopfloorService.getAvailableJobs())
    } catch (err) { next(err) }
  },

  getMyJobs: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const operatorId = await resolveListOperator(req)
      success(res, operatorId ? await shopfloorService.getMyJobs(operatorId) : [])
    } catch (err) { next(err) }
  },

  getMyHistory: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const operatorId = await resolveListOperator(req)
      success(res, operatorId ? await shopfloorService.getMyCompletedToday(operatorId) : [])
    } catch (err) { next(err) }
  },

  getMySummary: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const operatorId = await resolveListOperator(req)
      success(res, operatorId
        ? await shopfloorService.getMySummary(operatorId)
        : { goodQty: 0, rejectQty: 0, totalQty: 0, yieldPct: 0, completedToday: 0 })
    } catch (err) { next(err) }
  },

  getMachineCurrentJob: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await shopfloorService.getMachineCurrentJob(req.params.id))
    } catch (err) { next(err) }
  },

  getDailyProductionReport: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { machineId, date } = req.query as { machineId?: string; date?: string }
      success(res, await shopfloorService.getDailyProductionReport({ machineId, date }))
    } catch (err) { next(err) }
  },

  getDowntimeReport: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { machineId, date, shiftId } = req.query as { machineId?: string; date?: string; shiftId?: string }
      success(res, await shopfloorService.getDowntimeReport({ machineId, date, shiftId }))
    } catch (err) { next(err) }
  },
}
