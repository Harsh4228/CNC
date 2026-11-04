// Files of one routing step, opened by the operator on the tablet: drawing, setup sheet, fixture / clamping photo.
// They are part of the process, so changing one puts an approved routing back to Draft.
import path from 'path'
import { eq } from 'drizzle-orm'
import type { Request, Response, NextFunction } from 'express'
import { db } from '@/config/database'
import { itemRoutings, routingOperations } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { removeFile } from '@/modules/admin/operatorAvatar'
import { markRoutingEdited } from './itemRouting'
import type { RoutingFileKind } from './routingFileKinds'

const COLUMN = { drawing: 'drawingFile', 'setup-sheet': 'setupSheetFile', 'fixture-photo': 'fixturePhotoFile' } as const
const EXTS = ['.pdf', '.jpg', '.jpeg', '.png']
const MAX_BYTES = 25 * 1024 * 1024

const loadStep = async (id: string) => {
  const [step] = await db.select({
    routingId: routingOperations.routingId, isActive: itemRoutings.isActive,
    drawingFile: routingOperations.drawingFile, setupSheetFile: routingOperations.setupSheetFile, fixturePhotoFile: routingOperations.fixturePhotoFile,
  }).from(routingOperations)
    .innerJoin(itemRoutings, eq(routingOperations.routingId, itemRoutings.id))
    .where(eq(routingOperations.id, id)).limit(1)
  if (!step) throw new AppError('Routing step not found', 404)
  if (!step.isActive) throw new AppError('This is an old routing kept for job-card history — edit the item\'s current routing', 409)
  return step
}

const save = async (routingId: string, stepId: string, column: (typeof COLUMN)[RoutingFileKind], value: string | null) => {
  await db.transaction(async (tx) => {
    await tx.update(routingOperations).set({ [column]: value }).where(eq(routingOperations.id, stepId))
    await markRoutingEdited(tx, routingId)
  })
}

export const routingFilesController = {
  upload: async (req: Request, res: Response, next: NextFunction) => {
    const file = req.file
    try {
      if (!file) throw new AppError('Choose a file to upload', 422)
      if (!EXTS.includes(path.extname(file.originalname).toLowerCase())) throw new AppError('Use a PDF, JPG or PNG file', 415)
      if (file.size > MAX_BYTES) throw new AppError('The file is too big — use one under 25 MB', 413)
      const column = COLUMN[req.params.kind as RoutingFileKind]
      const step = await loadStep(req.params.id)
      const stored = file.path.replace(/\\/g, '/')
      await save(step.routingId, req.params.id, column, stored)
      const before = step[column]
      if (before && before !== stored) await removeFile(before)
      success(res, { path: stored }, 'File saved')
    } catch (err) {
      // A refused file is not kept (the upload middleware also removes it on an error answer)
      if (file) await removeFile(file.path)
      next(err)
    }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const column = COLUMN[req.params.kind as RoutingFileKind]
      const step = await loadStep(req.params.id)
      await save(step.routingId, req.params.id, column, null)
      await removeFile(step[column])
      success(res, { path: null }, 'File removed')
    } catch (err) { next(err) }
  },
}
