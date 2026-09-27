import { Request, Response, NextFunction } from 'express'
import { engineeringService } from './engineering.service'
import { engineeringFlowService } from './engineeringFlow.service'
import { AI_MODEL, isAiConfigured } from '@/services/ai.service'
import { startAiJob, getAiJob } from '@/services/aiJobs'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'

// req.query / req.body / req.params are already parsed and typed by validate() — see engineering.validators.ts
const q = <T>(req: Request) => req.query as unknown as T

export const engineeringController = {
  // ─── DRAWINGS ────────────────────────────────────────────────────────────────

  listDrawings: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await engineeringService.listDrawings(q<{ page?: number; pageSize?: number; itemId?: string; search?: string }>(req)))
    } catch (err) { next(err) }
  },

  getDrawing: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await engineeringService.getDrawing(req.params.id))
    } catch (err) { next(err) }
  },

  uploadDrawingRevision: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { itemId, revision, changeNotes, drawingId, newDrawing, drawingNo, title } = req.body
      const result = await engineeringService.uploadDrawingRevision({ itemId, revision, changeNotes, drawingId, newDrawing, drawingNo, title, filePath: req.file?.path })
      success(res, result, 'Drawing revision uploaded', 201)
    } catch (err) { next(err) }
  },

  setCurrentRevision: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await engineeringService.setCurrentRevision(req.params.revId), 'Revision is now current')
    } catch (err) { next(err) }
  },

  updateDrawing: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await engineeringService.updateDrawing(req.params.id, req.body), 'Drawing updated')
    } catch (err) { next(err) }
  },

  getRevisionRoutings: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await engineeringFlowService.getRevisionRoutings(req.params.revId))
    } catch (err) { next(err) }
  },

  approveDrawingRevision: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const revision = await engineeringService.approveDrawingRevision(req.params.revId, req.user!.userId)
      success(res, revision, 'Revision approved')
    } catch (err) { next(err) }
  },

  // ─── NC PROGRAMS ──────────────────────────────────────────────────────────────

  listNcPrograms: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await engineeringService.listNcPrograms(
        q<{ page?: number; pageSize?: number; itemId?: string; machineId?: string; search?: string }>(req),
      ))
    } catch (err) { next(err) }
  },

  getNcProgram: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await engineeringService.getNcProgram(req.params.id))
    } catch (err) { next(err) }
  },

  uploadNcProgram: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { itemId, machineId, programNo, description, notes } = req.body
      const result = await engineeringService.uploadNcProgram({
        itemId, machineId, programNo, description, notes,
        filePath: req.file?.path,
        createdBy: req.user?.userId,
      })
      success(res, result, 'NC program uploaded', 201)
    } catch (err) { next(err) }
  },

  setCurrentNcVersion: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const version = await engineeringService.setCurrentNcVersion(req.params.vId, req.params.id)
      success(res, version, 'Version set as current')
    } catch (err) { next(err) }
  },

  // ─── PPAP ────────────────────────────────────────────────────────────────────

  listPpapDocuments: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await engineeringService.listPpapDocuments(
        q<{ page?: number; pageSize?: number; itemId?: string; customerId?: string; status?: 'PENDING' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' }>(req),
      ))
    } catch (err) { next(err) }
  },

  createPpapDocument: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const doc = await engineeringService.createPpapDocument(req.body, req.file?.path)
      success(res, doc, 'PPAP document created', 201)
    } catch (err) { next(err) }
  },

  updatePpapDocument: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const doc = await engineeringService.updatePpapDocument(req.params.id, req.body, req.file?.path)
      success(res, doc, 'PPAP document updated')
    } catch (err) { next(err) }
  },

  // ─── ENGINEERING FLOW (drawing → dimensions → routing → NC) ────────────────
  // AI steps run as background jobs: the response is { jobId }, poll GET /ai-jobs/:jobId.

  extractRevisionDimensions: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const revId = req.params.revId
      success(res, startAiJob('extract', req.user!.userId, () => engineeringFlowService.extractRevision(revId)), 'Extraction started', 202)
    } catch (err) { next(err) }
  },

  analyzeDrawing: async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) throw new AppError('Attach the drawing file', 400)
      const filePath = req.file.path
      success(res, startAiJob('analyze', req.user!.userId, () => engineeringFlowService.analyzeUpload(filePath)), 'Analysis started', 202)
    } catch (err) { next(err) }
  },

  createItemFromDrawing: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await engineeringFlowService.createItemFromDrawing(req.body), 'Item created from drawing', 201)
    } catch (err) { next(err) }
  },

  setDrawingVariant: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await engineeringFlowService.setVariant(req.params.revId, req.body.size), 'Size updated')
    } catch (err) { next(err) }
  },

  setDefaultTolerance: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await engineeringFlowService.setDefaultTolerance(req.params.revId, { linear: req.body.linear ?? null, angular: req.body.angular ?? null }), 'Default tolerance applied')
    } catch (err) { next(err) }
  },

  getRevisionExtraction: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await engineeringFlowService.getRevisionExtraction(req.params.revId))
    } catch (err) { next(err) }
  },

  createDimension: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await engineeringFlowService.createDimension(req.params.revId, req.body), 'Dimension created', 201)
    } catch (err) { next(err) }
  },

  updateDimension: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await engineeringFlowService.updateDimension(req.params.dimId, req.body), 'Dimension updated')
    } catch (err) { next(err) }
  },

  deleteDimension: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await engineeringFlowService.deleteDimension(req.params.dimId)
      success(res, null, 'Dimension deleted')
    } catch (err) { next(err) }
  },

  planProcess: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const revId = req.params.revId
      success(res, startAiJob('plan', req.user!.userId, () => engineeringFlowService.planProcessForRevision(revId)), 'Planning started', 202)
    } catch (err) { next(err) }
  },

  confirmPlan: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const routing = await engineeringFlowService.confirmProcessPlan(req.params.revId, req.user!.userId, req.body)
      success(res, routing, 'Routing created from process plan', 201)
    } catch (err) { next(err) }
  },

  generateNcCode: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const opId = req.params.opId
      const opts = req.body
      success(res, startAiJob('nc', req.user!.userId, () => engineeringFlowService.generateNcCodeForOperation(opId, opts)), 'NC generation started', 202)
    } catch (err) { next(err) }
  },

  saveNcProgram: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await engineeringFlowService.saveNcProgram(req.params.opId, req.user!.userId, req.body), 'NC program saved', 201)
    } catch (err) { next(err) }
  },

  getAiJob: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, getAiJob(req.params.jobId, req.user!.userId))
    } catch (err) { next(err) }
  },

  getItemFlowStatus: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await engineeringFlowService.getItemFlowStatus(req.params.itemId))
    } catch (err) { next(err) }
  },

  getAiStatus: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, { configured: isAiConfigured(), model: AI_MODEL })
    } catch (err) { next(err) }
  },
}
