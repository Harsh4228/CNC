// Import from NX: preview (upload → proposed steps), confirm (reviewed steps → routing) and the NX journal download.
import { Request, Response, NextFunction } from 'express'
import fs from 'fs'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { findRouting } from '@/modules/master/controllers/routing.controller'
import { NX_EXPORT_JOURNAL } from './nxExportJournal'
import { confirmNxImport, previewNxImport } from './nxImport.service'
import type { NxImportConfirm, NxPreviewQuery } from './nxImport.validation'

export const nxImportController = {
  /** The journal text to run in NX (Tools → Journal → Play) */
  journal: (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.setHeader('Content-Type', 'text/x-python; charset=utf-8')
      res.setHeader('Content-Disposition', 'attachment; filename="spindleiq_export_cam.py"')
      res.end(NX_EXPORT_JOURNAL)
    } catch (err) { next(err) }
  },

  /** multipart: one file — the NX export (.json) or the NX part (.prt). Nothing is saved. */
  preview: async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) throw new AppError('Choose the NX export (.json) or the NX part file (.prt)', 400)
      success(res, await previewNxImport(req.params.itemId, req.file, (req.query as NxPreviewQuery).groupBy))
    } catch (err) {
      if (req.file) await fs.promises.unlink(req.file.path).catch(() => { /* already gone */ })
      next(err)
    }
  },

  confirm: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as NxImportConfirm
      const done = await confirmNxImport(req.params.itemId, req.user!.userId, req.ip, body.steps, body.source)
      const message = `Routing made from NX: ${done.steps} step${done.steps === 1 ? '' : 's'}${done.newTools.length ? `, ${done.newTools.length} new tool${done.newTools.length === 1 ? '' : 's'} added to the tool master` : ''}`
      success(res, await findRouting(done.routingId), message, 201)
    } catch (err) { next(err) }
  },
}
