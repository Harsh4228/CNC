import { Request, Response, NextFunction } from 'express'
import { engineeringService } from './engineering.service'
import { success } from '@/utils/response'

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

  updateDrawing: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await engineeringService.updateDrawing(req.params.id, req.body), 'Drawing updated')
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
}
