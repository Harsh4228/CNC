import { Request, Response, NextFunction } from 'express'
import * as fs from 'fs'
import * as path from 'path'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { drawings } from '@/db/schema'
import { tableQueryFor } from '@/utils/tableQuery'
import { addToRoute, generate, listColumns, listModels, modelShape, openModel } from './cam.service'

export const camController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await listModels(req.query as never, tableQueryFor(req, res, listColumns, drawings.id)))
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await openModel(req.params.revId)) } catch (err) { next(err) }
  },

  shape: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await modelShape(req.params.revId)) } catch (err) { next(err) }
  },

  generate: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await generate(req.params.revId, req.body)) } catch (err) { next(err) }
  },

  addToRoute: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await addToRoute(req.params.revId, req.body, req.user!.userId), 'Route updated') } catch (err) { next(err) }
  },

  /** Before an upload is stored as a drawing: CAM reads STEP only. */
  onlyStepFiles: async (req: Request, _res: Response, next: NextFunction) => {
    if (!req.file || ['.step', '.stp'].includes(path.extname(req.file.path).toLowerCase())) return next()
    await fs.promises.unlink(req.file.path).catch(() => {})
    next(new AppError('Upload a STEP file (.step or .stp). Export the model from your CAD software as STEP AP214 or AP242.', 400))
  },
}
