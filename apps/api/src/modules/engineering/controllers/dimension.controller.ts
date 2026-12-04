import { Request, Response, NextFunction } from 'express'
import * as fs from 'fs'
import * as path from 'path'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { createDimension, updateDimension, deleteDimension } from '../engineeringFlow'
import { verifyDimensions, unverifyDimensions } from '../drawingQuality'
import { buildDimensionTemplate, importDimensions } from '../dimensionExcel'
import { saveDimensionBatch } from '../dimensionBatch'
import { assignDimensions, dimensionSteps, type AssignMode } from '../dimensionAssign'
import { copyDimensions, copySources } from '../dimensionCopy'

export const dimensionController = {
  /** Entered by a person → counts as verified. */
  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await createDimension(req.params.revId, req.body, req.user!.userId), 'Dimension created', 201)
    } catch (err) { next(err) }
  },

  /** Editing a value / tolerance / instrument means a person checked the row → it becomes verified. */
  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await updateDimension(req.params.dimId, req.body, req.user!.userId), 'Dimension updated')
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await deleteDimension(req.params.dimId)
      success(res, null, 'Dimension deleted')
    } catch (err) { next(err) }
  },

  /** Dimensions tab "Save": all pending edits / new rows / deleted rows of a revision. */
  saveBatch: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await saveDimensionBatch(req.params.revId, req.body, req.user!.userId)
      success(res, result, 'Dimensions saved')
    } catch (err) { next(err) }
  },

  /** Routing tab: several dimensions onto one step — linked and added to its checks */
  assign: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { dimensionIds, routingOperationId, mode } = req.body as { dimensionIds: string[]; routingOperationId: string | null; mode?: AssignMode }
      const result = await assignDimensions(req.params.revId, dimensionIds, routingOperationId, mode ?? 'move')
      success(res, result)
    } catch (err) { next(err) }
  },

  /** Routing tab: every setup each dimension is on (a dimension can be checked on several) */
  /** Older revisions of the same drawing with dimensions to copy */
  copySources: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await copySources(req.params.revId))
    } catch (err) { next(err) }
  },

  /** Starts this revision with an older revision's dimensions (to verify against the new drawing) */
  copy: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const r = await copyDimensions(req.params.revId, req.body.fromRevisionId)
      success(res, r, `${r.copied} dimension${r.copied === 1 ? '' : 's'} copied from Rev ${r.from} — check each against the new drawing`, 201)
    } catch (err) { next(err) }
  },

  steps: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await dimensionSteps(req.params.revId)) } catch (err) { next(err) }
  },

  verify: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await verifyDimensions(req.params.revId, req.user!.userId, req.body.ids)
      success(res, result, `${result.verified} dimension(s) verified`)
    } catch (err) { next(err) }
  },

  unverify: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await unverifyDimensions(req.params.revId, req.body.ids))
    } catch (err) { next(err) }
  },

  /** GET …/dimensions/template.xlsx */
  template: async (req: Request, res: Response, next: NextFunction) => {
    try {
      // ?current=true → the revision's dimensions to edit and upload again; otherwise the blank template
      const { buffer, fileName } = await buildDimensionTemplate(req.params.revId, (req.query as { current?: boolean }).current === true)
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`)
      res.send(buffer)
    } catch (err) { next(err) }
  },

  /** POST …/dimensions/import (multipart `file`, `confirm` = true to save; otherwise preview only) */
  import: async (req: Request, res: Response, next: NextFunction) => {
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
}
