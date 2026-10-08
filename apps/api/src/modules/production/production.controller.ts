import { Request, Response, NextFunction } from 'express'
import { productionService } from './production.service'
import { success, paginated } from '@/utils/response'
import type { ListWorkOrdersQuery, ListJobCardsQuery } from './production.validators'

export const productionController = {
  listWorkOrders: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const r = await productionService.listWorkOrders(req.query as unknown as ListWorkOrdersQuery)
      // Same shape as paginated() plus the KPI summary
      success(res, { ...r, limit: r.pageSize, totalPages: Math.ceil(r.total / r.pageSize) })
    } catch (err) { next(err) }
  },

  getWorkOrder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await productionService.getWorkOrder(req.params.id))
    } catch (err) { next(err) }
  },

  createWorkOrder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await productionService.createWorkOrder(req.body, req.user!.userId), 'Work order created', 201)
    } catch (err) { next(err) }
  },

  updateWorkOrder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await productionService.updateWorkOrder(req.params.id, req.body), 'Work order updated')
    } catch (err) { next(err) }
  },

  releaseWorkOrder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await productionService.releaseWorkOrder(req.params.id, req.user?.userId ?? null), 'Work order released with its tasks')
    } catch (err) { next(err) }
  },

  cancelWorkOrder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await productionService.cancelWorkOrder(req.params.id, req.body.reason), 'Work order cancelled')
    } catch (err) { next(err) }
  },

  holdWorkOrder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await productionService.holdWorkOrder(req.params.id), 'Work order put on hold')
    } catch (err) { next(err) }
  },

  getWorkOrderJobCards: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await productionService.getWorkOrderJobCards(req.params.id))
    } catch (err) { next(err) }
  },

  listJobCards: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const r = await productionService.listJobCards(req.query as unknown as ListJobCardsQuery)
      paginated(res, r.items, r.total, r.page, r.pageSize)
    } catch (err) { next(err) }
  },

  getJobCard: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await productionService.getJobCard(req.params.id))
    } catch (err) { next(err) }
  },

  assignJobCard: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { machineId, operatorId } = req.body
      success(res, await productionService.assignJobCard(req.params.id, machineId, operatorId), 'Job card assigned')
    } catch (err) { next(err) }
  },

  updateJobCard: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await productionService.updateJobCard(req.params.id, req.body), 'Job card updated')
    } catch (err) { next(err) }
  },

  regenerateQr: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await productionService.regenerateQr(req.params.id), 'QR code regenerated')
    } catch (err) { next(err) }
  },

  getScheduling: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await productionService.getScheduling())
    } catch (err) { next(err) }
  },

  getMachineCapacity: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await productionService.getMachineCapacity())
    } catch (err) { next(err) }
  },
}
