import { Request, Response, NextFunction } from 'express'
import { engineeringService } from '../services/engineering.service'
import { success } from '../utils/response'

export const engineeringController = {
  // ─── DRAWINGS ────────────────────────────────────────────────────────────────

  async listDrawings(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await engineeringService.listDrawings({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
        itemId: req.query.itemId as string | undefined,
        search: req.query.search as string | undefined,
      })
      success(res, result)
    } catch (err) { next(err) }
  },

  async getDrawing(req: Request, res: Response, next: NextFunction) {
    try {
      const drawing = await engineeringService.getDrawing(req.params.id)
      success(res, drawing)
    } catch (err) { next(err) }
  },

  async uploadDrawingRevision(req: Request, res: Response, next: NextFunction) {
    try {
      const filePath = req.file?.path
      const result = await engineeringService.uploadDrawingRevision({
        itemId: req.body.itemId,
        revision: req.body.revision,
        changeNotes: req.body.changeNotes,
        filePath,
      })
      success(res, result, 'Drawing revision uploaded', 201)
    } catch (err) { next(err) }
  },

  async approveDrawingRevision(req: Request, res: Response, next: NextFunction) {
    try {
      const revision = await engineeringService.approveDrawingRevision(req.params.revId, req.user!.userId)
      success(res, revision, 'Revision approved')
    } catch (err) { next(err) }
  },

  // ─── NC PROGRAMS ──────────────────────────────────────────────────────────────

  async listNcPrograms(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await engineeringService.listNcPrograms({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
        itemId: req.query.itemId as string | undefined,
        machineId: req.query.machineId as string | undefined,
        search: req.query.search as string | undefined,
      })
      success(res, result)
    } catch (err) { next(err) }
  },

  async getNcProgram(req: Request, res: Response, next: NextFunction) {
    try {
      const prog = await engineeringService.getNcProgram(req.params.id)
      success(res, prog)
    } catch (err) { next(err) }
  },

  async uploadNcProgram(req: Request, res: Response, next: NextFunction) {
    try {
      const filePath = req.file?.path
      const result = await engineeringService.uploadNcProgram({
        itemId: req.body.itemId,
        machineId: req.body.machineId,
        programNo: req.body.programNo,
        description: req.body.description,
        notes: req.body.notes,
        filePath,
        createdBy: req.user?.userId,
      })
      success(res, result, 'NC program uploaded', 201)
    } catch (err) { next(err) }
  },

  async setCurrentNcVersion(req: Request, res: Response, next: NextFunction) {
    try {
      const version = await engineeringService.setCurrentNcVersion(req.params.vId, req.params.id)
      success(res, version, 'Version set as current')
    } catch (err) { next(err) }
  },

  // ─── PPAP ────────────────────────────────────────────────────────────────────

  async listPpapDocuments(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await engineeringService.listPpapDocuments({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
        itemId: req.query.itemId as string | undefined,
        customerId: req.query.customerId as string | undefined,
        status: req.query.status as string | undefined,
      })
      success(res, result)
    } catch (err) { next(err) }
  },

  async createPpapDocument(req: Request, res: Response, next: NextFunction) {
    try {
      const filePath = req.file?.path
      const doc = await engineeringService.createPpapDocument(req.body, filePath)
      success(res, doc, 'PPAP document created', 201)
    } catch (err) { next(err) }
  },

  async updatePpapDocument(req: Request, res: Response, next: NextFunction) {
    try {
      const filePath = req.file?.path
      const doc = await engineeringService.updatePpapDocument(req.params.id, req.body, filePath)
      success(res, doc, 'PPAP document updated')
    } catch (err) { next(err) }
  },
}
