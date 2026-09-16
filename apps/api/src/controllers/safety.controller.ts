import { Request, Response, NextFunction } from 'express'
import { safetyService } from '../services/safety.service'
import { success, paginated } from '../utils/response'

export const safetyController = {
  async listIncidents(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await safetyService.listIncidents({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
        status: req.query.status as string,
      })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getIncident(req: Request, res: Response, next: NextFunction) {
    try {
      const incident = await safetyService.getIncident(req.params.id)
      success(res, incident)
    } catch (err) { next(err) }
  },

  async createIncident(req: Request, res: Response, next: NextFunction) {
    try {
      const incident = await safetyService.createIncident({ ...req.body, reportedBy: req.body.reportedBy ?? req.user?.userId })
      success(res, incident, 'Safety incident reported', 201)
    } catch (err) { next(err) }
  },

  async updateIncident(req: Request, res: Response, next: NextFunction) {
    try {
      const incident = await safetyService.updateIncident(req.params.id, req.body)
      success(res, incident, 'Safety incident updated')
    } catch (err) { next(err) }
  },

  async closeIncident(req: Request, res: Response, next: NextFunction) {
    try {
      const incident = await safetyService.closeIncident(req.params.id)
      success(res, incident, 'Safety incident closed')
    } catch (err) { next(err) }
  },

  async listDocuments(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await safetyService.listDocuments({ page: Number(req.query.page) || 1, pageSize: Number(req.query.pageSize) || 20 })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getDocument(req: Request, res: Response, next: NextFunction) {
    try {
      const doc = await safetyService.getDocument(req.params.id)
      success(res, doc)
    } catch (err) { next(err) }
  },

  async createDocument(req: Request, res: Response, next: NextFunction) {
    try {
      const doc = await safetyService.createDocument(req.body)
      success(res, doc, 'Safety document created', 201)
    } catch (err) { next(err) }
  },

  async uploadDocument(req: Request, res: Response, next: NextFunction) {
    try {
      const filePath = (req as any).file?.path ?? null
      const doc = await safetyService.createDocument({ ...req.body, filePath })
      success(res, doc, 'Safety document uploaded', 201)
    } catch (err) { next(err) }
  },

  async updateDocument(req: Request, res: Response, next: NextFunction) {
    try {
      const doc = await safetyService.updateDocument(req.params.id, req.body)
      success(res, doc, 'Safety document updated')
    } catch (err) { next(err) }
  },

  async deleteDocument(req: Request, res: Response, next: NextFunction) {
    try {
      await safetyService.deleteDocument(req.params.id)
      success(res, null, 'Safety document deleted')
    } catch (err) { next(err) }
  },

  async getExpiringDocuments(req: Request, res: Response, next: NextFunction) {
    try {
      const docs = await safetyService.getExpiringDocuments()
      success(res, docs)
    } catch (err) { next(err) }
  },
}
