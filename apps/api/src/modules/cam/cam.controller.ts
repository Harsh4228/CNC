import { Request, Response, NextFunction } from 'express'
import * as fs from 'fs'
import * as path from 'path'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { drawings } from '@/db/schema'
import { tableQueryFor } from '@/utils/tableQuery'
import { addToRoute, generate, generateByHand, proposeByLibrary, listColumns, listModels, modelShape, openModel } from './cam.service'

import { clearEdits, getEdits, saveEdits } from './camModelEdits.service'
import { getAssembly, saveAssembly } from './camAssembly.service'
import { isParasolidNative, readNativeSolid } from './nativeCad'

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
    try { success(res, await modelShape(req.params.revId, req.query as never)) } catch (err) { next(err) }
  },

  generate: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await generate(req.params.revId, req.body)) } catch (err) { next(err) }
  },

  lathe: async (req: Request, res: Response, next: NextFunction) => {
    try { const { plan, ...input } = req.body; success(res, await generate(req.params.revId, input, plan)) } catch (err) { next(err) }
  },

  manual: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await generateByHand(req.params.revId, req.body)) } catch (err) { next(err) }
  },

  propose: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await proposeByLibrary(req.params.revId, req.body)) } catch (err) { next(err) }
  },

  getAssembly: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await getAssembly(req.params.revId, req.query as never)) } catch (err) { next(err) }
  },

  saveAssembly: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await saveAssembly(req.params.revId, req.body, req.user!.userId), 'Part choice saved') } catch (err) { next(err) }
  },

  getEdits: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await getEdits(req.params.revId)) } catch (err) { next(err) }
  },

  saveEdits: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await saveEdits(req.params.revId, req.body, req.user!.userId), 'Model edits saved') } catch (err) { next(err) }
  },

  clearEdits: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await clearEdits(req.params.revId, req.user!.userId), 'Model edits removed') } catch (err) { next(err) }
  },

  addToRoute: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await addToRoute(req.params.revId, req.body, req.user!.userId), 'Route updated') } catch (err) { next(err) }
  },

  /**
   * Before an upload is stored as a drawing: CAM reads STEP, IGES, Parasolid (.x_t / .x_b) and the part files of NX,
   * SolidWorks and Solid Edge (their Parasolid solid). A part file without a readable solid (a Creo .prt) is refused here
   * with what to export instead, not stored to fail later.
   */
  onlyStepFiles: async (req: Request, _res: Response, next: NextFunction) => {
    if (!req.file) return next()
    const ext = path.extname(req.file.path).toLowerCase()
    if (['.step', '.stp', '.igs', '.iges', '.x_t'].includes(ext)) return next()
    if (isParasolidNative(req.file.path)) {
      try {
        readNativeSolid(await fs.promises.readFile(req.file.path), req.file.originalname || req.file.path)
        return next()
      } catch (err) {
        await fs.promises.unlink(req.file.path).catch(() => {})
        return next(new AppError((err as Error).message, 422))
      }
    }
    await fs.promises.unlink(req.file.path).catch(() => {})
    next(new AppError('Upload a STEP (.step, .stp), IGES (.igs, .iges), Parasolid (.x_t, .x_b), NX (.prt), SolidWorks (.sldprt) or Solid Edge (.par) file.', 400))
  },
}
