import { Request, Response, NextFunction } from 'express'
import { safetyService, type ListIncidentsParams, type ListDocumentsParams } from './safety.service'
import { success, paginated } from '@/utils/response'

// req.query / req.body / req.params are already parsed and typed by validate() — see safety.validators.ts
export const safetyController = {
  listIncidents: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await safetyService.listIncidents(req.query as unknown as ListIncidentsParams)
      // Paginated shape + register-wide KPI summary
      success(res, { ...result, limit: result.pageSize, totalPages: Math.ceil(result.total / result.pageSize) })
    } catch (err) { next(err) }
  },

  getIncident: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await safetyService.getIncident(req.params.id))
    } catch (err) { next(err) }
  },

  createIncident: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const incident = await safetyService.createIncident(req.body, req.user?.userId)
      success(res, incident, 'Safety incident reported', 201)
    } catch (err) { next(err) }
  },

  updateIncident: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const incident = await safetyService.updateIncident(req.params.id, req.body)
      success(res, incident, 'Safety incident updated')
    } catch (err) { next(err) }
  },

  closeIncident: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const incident = await safetyService.closeIncident(req.params.id, req.body.correctiveAction)
      success(res, incident, 'Safety incident closed')
    } catch (err) { next(err) }
  },

  listDocuments: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await safetyService.listDocuments(req.query as unknown as ListDocumentsParams)
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  getDocument: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await safetyService.getDocument(req.params.id))
    } catch (err) { next(err) }
  },

  // Handles both JSON and multipart (optional `file`) bodies
  createDocument: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const doc = await safetyService.createDocument({ ...req.body, filePath: req.file?.path ?? null })
      success(res, doc, req.file ? 'Safety document uploaded' : 'Safety document created', 201)
    } catch (err) { next(err) }
  },

  updateDocument: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const doc = await safetyService.updateDocument(req.params.id, {
        ...req.body,
        ...(req.file && { filePath: req.file.path }),
      })
      success(res, doc, 'Safety document updated')
    } catch (err) { next(err) }
  },

  deleteDocument: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await safetyService.deleteDocument(req.params.id)
      success(res, null, 'Safety document deleted')
    } catch (err) { next(err) }
  },

  getExpiringDocuments: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await safetyService.getExpiringDocuments((req.query as { days?: number }).days))
    } catch (err) { next(err) }
  },
}
