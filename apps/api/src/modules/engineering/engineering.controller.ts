import { Request, Response, NextFunction } from 'express'
import { engineeringService } from './engineering.service'
import { engineeringFlowService } from './engineeringFlow.service'
import { AI_MODEL, isAiConfigured } from '@/services/ai.service'
import { pipelineEnabled } from '@/services/drawingPipeline/pipeline'
import { pipelineConfigured, pipelineDescription } from '@/services/llm/config'
import { startAiJob, getAiJob } from '@/services/aiJobs'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { NC_EXTENSIONS } from '@/middleware/upload'
import * as fs from 'fs'
import * as path from 'path'
import { drawingQualityService } from './drawingQuality.service'
import { buildDimensionTemplate, importDimensions } from './dimensionExcel'
import { saveDimensionBatch } from './dimensionBatch'

// req.query / req.body / req.params are already parsed and typed by validate() — see engineering.validators.ts
const q = <T>(req: Request) => req.query as unknown as T

export const engineeringController = {
  // ─── DRAWINGS ────────────────────────────────────────────────────────────────

  listDrawings: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await engineeringService.listDrawings(q<{ page?: number; pageSize?: number; itemId?: string; customerId?: string; search?: string }>(req)))
    } catch (err) { next(err) }
  },

  getDrawing: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await engineeringService.getDrawing(req.params.id))
    } catch (err) { next(err) }
  },

  /** New drawing or new revision (multipart, file required). */
  uploadDrawing: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await engineeringService.uploadDrawing({ ...req.body, filePath: req.file?.path })
      success(res, result, req.body.isRevision ? 'Drawing revision uploaded' : 'Drawing uploaded', 201)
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
        q<{ page?: number; pageSize?: number; itemId?: string; machineId?: string; routingOperationId?: string; search?: string }>(req),
      ))
    } catch (err) { next(err) }
  },

  getNcProgram: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await engineeringService.getNcProgram(req.params.id))
    } catch (err) { next(err) }
  },

  /** Upload the CAM file for a routing step → new DRAFT version. */
  uploadNcProgram: async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) throw new AppError('Choose the NC program file to upload', 400)
      const ext = path.extname(req.file.originalname).toLowerCase()
      if (!NC_EXTENSIONS.includes(ext)) {
        await fs.promises.unlink(req.file.path).catch(() => {})
        throw new AppError(`"${ext || 'no extension'}" is not an NC program file (${NC_EXTENSIONS.join(' ')})`, 400)
      }
      const { routingOperationId, programNo, machineId, controller, description, notes } = req.body
      try {
        const result = await engineeringService.uploadNcProgram({
          routingOperationId, programNo, machineId, controller, description, notes,
          filePath: req.file.path,
          createdBy: req.user!.userId,
        })
        success(res, result, 'NC program uploaded as a draft — prove it out, then release', 201)
      } catch (err) {
        await fs.promises.unlink(req.file.path).catch(() => {})
        throw err
      }
    } catch (err) { next(err) }
  },

  /** Admin only: RELEASED → PROVEN (operators no longer get it). */
  revertNcRelease: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const version = await engineeringService.revertNcRelease(req.params.id, req.params.vId, req.user!.userId, req.body.reason)
      success(res, version, 'Release reverted — release the right version again')
    } catch (err) { next(err) }
  },

  /** Admin only: approved → pending approval. */
  revertDrawingApproval: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const revision = await engineeringService.revertDrawingApproval(req.params.revId, req.user!.userId, req.body.reason)
      success(res, revision, 'Drawing approval reverted')
    } catch (err) { next(err) }
  },

  /** Dimensions tab "Save": all pending edits / new rows / deleted rows of a revision. */
  saveDimensionBatch: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await saveDimensionBatch(req.params.revId, req.body, req.user!.userId)
      success(res, result, 'Dimensions saved')
    } catch (err) { next(err) }
  },

  /** First piece OK with this version (DRAFT → PROVEN). */
  proveNcVersion: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const version = await engineeringService.proveNcVersion(req.params.id, req.params.vId, req.user!.userId)
      success(res, version, 'Version marked as proven')
    } catch (err) { next(err) }
  },

  /** PROVEN → RELEASED: the version operators get; the previous release becomes obsolete. */
  releaseNcVersion: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const version = await engineeringService.releaseNcVersion(req.params.id, req.params.vId, req.user!.userId)
      success(res, version, 'Version released to the shop floor')
    } catch (err) { next(err) }
  },

  // ─── DRAWING QUALITY (verify dimensions, Excel, Drawing vs Item) ─────────────

  verifyDimensions: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await drawingQualityService.verifyDimensions(req.params.revId, req.user!.userId, req.body.ids)
      success(res, result, `${result.verified} dimension(s) verified`)
    } catch (err) { next(err) }
  },

  unverifyDimensions: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await drawingQualityService.unverifyDimensions(req.params.revId, req.body.ids))
    } catch (err) { next(err) }
  },

  /** GET …/dimensions/template.xlsx */
  dimensionTemplate: async (req: Request, res: Response, next: NextFunction) => {
    try {
      // ?current=true → the revision's dimensions to edit and upload again; otherwise the blank template
      const { buffer, fileName } = await buildDimensionTemplate(req.params.revId, (req.query as { current?: boolean }).current === true)
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`)
      res.send(buffer)
    } catch (err) { next(err) }
  },

  /** POST …/dimensions/import (multipart `file`, `confirm` = true to save; otherwise preview only) */
  importDimensions: async (req: Request, res: Response, next: NextFunction) => {
    const filePath = req.file?.path
    try {
      if (!req.file || !filePath) throw new AppError('Choose the filled-in Excel template', 400)
      if (path.extname(req.file.originalname).toLowerCase() !== '.xlsx') throw new AppError('Upload the .xlsx template', 400)
      const buffer = await fs.promises.readFile(filePath)
      const result = await importDimensions(req.params.revId, buffer, req.body.confirm === true)
      const c = result.counts
      success(res, result, result.applied
        ? `Saved: ${c.new} added, ${c.updated} updated, ${c.removed} removed — verify the new and changed rows`
        : 'Preview ready')
    } catch (err) { next(err) } finally {
      if (filePath) await fs.promises.unlink(filePath).catch(() => {})
    }
  },

  getDrawingConflicts: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await drawingQualityService.getDrawingConflicts(req.params.itemId))
    } catch (err) { next(err) }
  },

  applyDrawingFields: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await drawingQualityService.applyDrawingFields(req.params.itemId, req.body.fields), 'Item updated from the drawing')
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
      success(res, await engineeringFlowService.createDimension(req.params.revId, req.body, req.user!.userId), 'Dimension created', 201)
    } catch (err) { next(err) }
  },

  updateDimension: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await engineeringFlowService.updateDimension(req.params.dimId, req.body, req.user!.userId), 'Dimension updated')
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
      // Drawing reading uses the v2 pipeline when EXTRACTION_PIPELINE=v2 (planning / NC stay on ai.service)
      const v2 = pipelineEnabled()
      success(res, {
        configured: isAiConfigured() || (v2 && pipelineConfigured()),
        model: AI_MODEL,
        drawingPipeline: v2 ? { version: 'v2', configured: pipelineConfigured(), ...pipelineDescription() } : { version: 'v1', configured: isAiConfigured(), extract: AI_MODEL },
      })
    } catch (err) { next(err) }
  },
}
