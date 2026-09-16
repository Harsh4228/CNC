import { Request, Response, NextFunction } from 'express'
import { shopfloorService } from '../services/shopfloor.service'
import { success } from '../utils/response'

export const shopfloorController = {
  async resolveQrCode(req: Request, res: Response, next: NextFunction) {
    try {
      const jc = await shopfloorService.resolveQrCode(req.params.qrCode)
      success(res, jc)
    } catch (err) { next(err) }
  },

  async resolveQrCodeByBody(req: Request, res: Response, next: NextFunction) {
    try {
      const qrCode = req.body.qrCode as string
      const jc = await shopfloorService.resolveQrCode(qrCode)
      success(res, jc)
    } catch (err) { next(err) }
  },

  async startJobCard(req: Request, res: Response, next: NextFunction) {
    try {
      const { operatorId, machineId, shiftId } = req.body
      const result = await shopfloorService.startJobCard(req.params.id, operatorId, machineId, shiftId)
      success(res, result, 'Job card started')
    } catch (err) { next(err) }
  },

  async pauseJobCard(req: Request, res: Response, next: NextFunction) {
    try {
      const { operatorId, machineId, shiftId, reasonCategory, reason, description } = req.body
      const result = await shopfloorService.pauseJobCard(req.params.id, operatorId, machineId, shiftId, reasonCategory ?? reason, description)
      success(res, result, 'Job card paused')
    } catch (err) { next(err) }
  },

  async resumeJobCard(req: Request, res: Response, next: NextFunction) {
    try {
      const { operatorId, machineId, shiftId } = req.body
      const result = await shopfloorService.resumeJobCard(req.params.id, operatorId, machineId, shiftId)
      success(res, result, 'Job card resumed')
    } catch (err) { next(err) }
  },

  async stopJobCard(req: Request, res: Response, next: NextFunction) {
    try {
      const { operatorId, machineId, shiftId } = req.body
      const result = await shopfloorService.stopJobCard(req.params.id, operatorId, machineId, shiftId)
      success(res, result, 'Job card completed')
    } catch (err) { next(err) }
  },

  async logPieces(req: Request, res: Response, next: NextFunction) {
    try {
      const { operatorId, shiftId, goodQty, rejectQty, rejectReasons } = req.body
      const result = await shopfloorService.logPieces(req.params.id, operatorId, shiftId, goodQty, rejectQty, rejectReasons)
      success(res, result, 'Pieces logged')
    } catch (err) { next(err) }
  },

  async getJobCardStatus(req: Request, res: Response, next: NextFunction) {
    try {
      const status = await shopfloorService.getJobCardStatus(req.params.id)
      success(res, status)
    } catch (err) { next(err) }
  },

  async logDowntime(req: Request, res: Response, next: NextFunction) {
    try {
      const log = await shopfloorService.logDowntime(req.body)
      success(res, log, 'Downtime logged', 201)
    } catch (err) { next(err) }
  },

  async getAvailableJobs(req: Request, res: Response, next: NextFunction) {
    try {
      const jobs = await shopfloorService.getAvailableJobs()
      success(res, jobs)
    } catch (err) { next(err) }
  },

  async getMyJobs(req: Request, res: Response, next: NextFunction) {
    try {
      let operatorId = req.query.operatorId as string
      if (!operatorId && req.user?.userId) {
        operatorId = (await shopfloorService.resolveEmployeeId(req.user.userId)) ?? ''
      }
      const jobs = operatorId ? await shopfloorService.getMyJobs(operatorId) : []
      success(res, jobs)
    } catch (err) { next(err) }
  },

  async getMachineCurrentJob(req: Request, res: Response, next: NextFunction) {
    try {
      const job = await shopfloorService.getMachineCurrentJob(req.params.id)
      success(res, job)
    } catch (err) { next(err) }
  },

  async getMyHistory(req: Request, res: Response, next: NextFunction) {
    try {
      let operatorId = req.query.operatorId as string
      if (!operatorId && req.user?.userId) {
        operatorId = (await shopfloorService.resolveEmployeeId(req.user.userId)) ?? ''
      }
      const jobs = operatorId ? await shopfloorService.getMyCompletedToday(operatorId) : []
      success(res, jobs)
    } catch (err) { next(err) }
  },

  async getDailyProductionReport(req: Request, res: Response, next: NextFunction) {
    try {
      const report = await shopfloorService.getDailyProductionReport({
        machineId: req.query.machineId as string | undefined,
        date: req.query.date as string | undefined,
      })
      success(res, report)
    } catch (err) { next(err) }
  },

  async getDowntimeReport(req: Request, res: Response, next: NextFunction) {
    try {
      const report = await shopfloorService.getDowntimeReport({
        machineId: req.query.machineId as string | undefined,
        date: req.query.date as string | undefined,
        shiftId: req.query.shiftId as string | undefined,
      })
      success(res, report)
    } catch (err) { next(err) }
  },
}
