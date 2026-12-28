import { Request, Response, NextFunction } from 'express'
import * as fs from 'fs'
import * as path from 'path'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { drawings } from '@/db/schema'
import { tableQueryFor } from '@/utils/tableQuery'
import { startAiJob } from '@/services/aiJobs'
import { checkPlaces } from '../engineering/balloons/check'
import { assertOpen, listColumns, listDrawings, openDrawing, saveDrawing } from './ballooning.service'

/** Files a page picture can be made of. */
const READABLE = ['.pdf', '.png', '.jpg', '.jpeg', '.webp']

export const ballooningController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await listDrawings(req.query as never, tableQueryFor(req, res, listColumns, drawings.id)))
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await openDrawing(req.params.revId)) } catch (err) { next(err) }
  },

  save: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await saveDrawing(req.params.revId, req.body, req.user!.userId), 'Saved') } catch (err) { next(err) }
  },

  /** Second look at the places of the balloons (AI job): which point at the wrong spot, and where they should be */
  check: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, startAiJob('balloon-check', req.user!.userId, () => checkPlaces(req.params.revId)), 'Checking started', 202) } catch (err) { next(err) }
  },

  /** Before an upload is stored as a drawing: only drawings that can be shown and ballooned. */
  onlyDrawingFiles: async (req: Request, _res: Response, next: NextFunction) => {
    if (!req.file || READABLE.includes(path.extname(req.file.path).toLowerCase())) return next()
    await fs.promises.unlink(req.file.path).catch(() => {})
    next(new AppError('Upload a PDF or a picture (PNG, JPG, WEBP). Export DWG / DXF drawings to PDF first.', 400))
  },

  /** Guard in front of the reading / placing steps. */
  openOnly: async (req: Request, _res: Response, next: NextFunction) => {
    try { await assertOpen(req.params.revId); next() } catch (err) { next(err) }
  },
}
