import { Request, Response, NextFunction } from 'express'
import { shopfloorService, Actor } from './shopfloor.service'
import { success } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import type { JobActionBody, PauseBody, LogPiecesBody, LogDowntimeBody } from './shopfloor.validators'

// Supervisors may act on behalf of an operator; everyone else acts as themselves.
const SUPERVISOR_ROLES = ['ADMIN', 'MANAGER']
const isSupervisor = (req: Request) => SUPERVISOR_ROLES.includes(req.user?.role ?? '')

const ownEmployeeId = async (req: Request) =>
  req.user?.userId ? shopfloorService.resolveEmployeeId(req.user.userId) : null

/**
 * The employee an action is recorded against. Operators are always themselves (a client-sent
 * operatorId is ignored) and may only touch their own job cards; supervisors may pass one.
 */
const resolveActor = async (req: Request, requested?: string | null): Promise<Actor> => {
  const supervisor = isSupervisor(req)
  const operatorId = (supervisor ? requested : null) ?? (await ownEmployeeId(req))
  if (!operatorId) throw new AppError('Your user account is not linked to an employee record', 400)
  return { operatorId, enforceOwner: !supervisor }
}

/** my-jobs / my-history target: operators always see their own list. */
const resolveListOperator = async (req: Request) =>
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
      success(res, await shopfloorService.stopJobCard(req.params.id, actor, machineId, shiftId), 'Job card completed')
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
