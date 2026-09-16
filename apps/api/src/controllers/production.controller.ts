import { Request, Response, NextFunction } from 'express'
import { productionService } from '../services/production.service'
import { success, paginated } from '../utils/response'

export const productionController = {
  async listWorkOrders(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await productionService.listWorkOrders({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize ?? req.query.limit) || 20,
        status: req.query.status as string,
        itemId: req.query.itemId as string,
        search: req.query.search as string,
      })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getWorkOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const wo = await productionService.getWorkOrder(req.params.id)
      success(res, wo)
    } catch (err) { next(err) }
  },

  async createWorkOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const wo = await productionService.createWorkOrder(req.body, req.user!.userId)
      success(res, wo, 'Work order created', 201)
    } catch (err) { next(err) }
  },

  async updateWorkOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const wo = await productionService.updateWorkOrder(req.params.id, req.body)
      success(res, wo, 'Work order updated')
    } catch (err) { next(err) }
  },

  async releaseWorkOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await productionService.releaseWorkOrder(req.params.id)
      success(res, result, 'Work order released with job cards')
    } catch (err) { next(err) }
  },

  async getWorkOrderJobCards(req: Request, res: Response, next: NextFunction) {
    try {
      const jcs = await productionService.getWorkOrderJobCards(req.params.id)
      success(res, jcs)
    } catch (err) { next(err) }
  },

  async listJobCards(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await productionService.listJobCards({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
        status: req.query.status as string | undefined,
        machineId: req.query.machineId as string | undefined,
        operatorId: req.query.operatorId as string | undefined,
        search: req.query.search as string | undefined,
        woId: req.query.woId as string | undefined,
      })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getJobCard(req: Request, res: Response, next: NextFunction) {
    try {
      const jc = await productionService.getJobCard(req.params.id)
      success(res, jc)
    } catch (err) { next(err) }
  },

  async assignJobCard(req: Request, res: Response, next: NextFunction) {
    try {
      const { machineId, operatorId } = req.body
      const jc = await productionService.assignJobCard(req.params.id, machineId, operatorId)
      success(res, jc, 'Job card assigned')
    } catch (err) { next(err) }
  },

  async getScheduling(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await productionService.getScheduling()
      success(res, data)
    } catch (err) { next(err) }
  },

  async getMachineCapacity(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await productionService.getMachineCapacity()
      success(res, data)
    } catch (err) { next(err) }
  },

  async cancelWorkOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const wo = await productionService.cancelWorkOrder(req.params.id, req.body.reason)
      success(res, wo, 'Work order cancelled')
    } catch (err) { next(err) }
  },

  async holdWorkOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const wo = await productionService.holdWorkOrder(req.params.id)
      success(res, wo, 'Work order put on hold')
    } catch (err) { next(err) }
  },

  async updateJobCard(req: Request, res: Response, next: NextFunction) {
    try {
      const jc = await productionService.updateJobCard(req.params.id, req.body)
      success(res, jc, 'Job card updated')
    } catch (err) { next(err) }
  },

  async regenerateQr(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await productionService.regenerateQr(req.params.id)
      success(res, result, 'QR code regenerated')
    } catch (err) { next(err) }
  },
}
