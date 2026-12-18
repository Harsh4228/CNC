import { Request, Response, NextFunction } from 'express'
import * as fs from 'fs'
import * as path from 'path'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { finishingForModel, finishingFromStl, restForModel, restFromStl, roughingForModel, roughingFromStl, tiltedForModel } from './surface.service'

export const surfaceController = {
  tilted: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await tiltedForModel(req.params.revId, req.body)) } catch (err) { next(err) }
  },

  roughing: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await roughingForModel(req.params.revId, req.body)) } catch (err) { next(err) }
  },

  roughingStl: async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) throw new AppError('Choose an STL file', 400)
      const { settings, name } = req.body as { settings: never; name?: string }
      success(res, await roughingFromStl(req.file.path, name || path.parse(req.file.originalname).name.slice(0, 40), settings))
    } catch (err) { next(err) }
  },

  finishing: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await finishingForModel(req.params.revId, req.body)) } catch (err) { next(err) }
  },

  rest: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await restForModel(req.params.revId, req.body)) } catch (err) { next(err) }
  },

  finishingStl: async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) throw new AppError('Choose an STL file', 400)
      const { settings, name } = req.body as { settings: never; name?: string }
      success(res, await finishingFromStl(req.file.path, name || path.parse(req.file.originalname).name.slice(0, 40), settings))
    } catch (err) { next(err) }
  },

  restStl: async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) throw new AppError('Choose an STL file', 400)
      const { settings, name } = req.body as { settings: never; name?: string }
      success(res, await restFromStl(req.file.path, name || path.parse(req.file.originalname).name.slice(0, 40), settings))
    } catch (err) { next(err) }
  },

  /** Before an STL is read: only .stl (the upload filter lets many types through) */
  onlyStl: async (req: Request, _res: Response, next: NextFunction) => {
    if (req.file && path.extname(req.file.path).toLowerCase() === '.stl') return next()
    if (req.file) await fs.promises.unlink(req.file.path).catch(() => {})
    next(new AppError('Upload an STL (.stl) file.', 400))
  },
}
