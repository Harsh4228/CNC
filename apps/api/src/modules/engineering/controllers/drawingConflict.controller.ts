// Drawing vs Item: the primary drawing's reading compared with the item; the user picks what to take over.
import { Request, Response, NextFunction } from 'express'
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { items } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { getDrawingConflicts, proposedValues, type DrawingItemField } from '../drawingQuality'

export const drawingConflictController = {
  /** Where the primary drawing's reading disagrees with (or would fill) the item. Secondary drawings never count. */
  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await getDrawingConflicts(req.params.itemId))
    } catch (err) { next(err) }
  },

  /** Takes the chosen fields from the primary drawing's reading onto the item. */
  apply: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const itemId = req.params.itemId
      const fields = req.body.fields as DrawingItemField[]
      const { values } = await proposedValues(itemId)
      if (!values) throw new AppError('The primary drawing has not been read yet', 422)
      const update: Partial<typeof items.$inferInsert> = {}
      for (const field of fields) {
        const v = values[field]
        if (!v) continue
        if (field === 'name') update.name = v.slice(0, 255)
        else if (field === 'materialSpec') update.materialSpec = v.slice(0, 255)
        else if (field === 'customerPartNo') update.customerPartNo = v.slice(0, 100)
        else if (field === 'weightKg') update.weightKg = v
        else update.description = v
      }
      if (!Object.keys(update).length) throw new AppError('Nothing to apply', 400)
      await db.update(items).set(update).where(eq(items.id, itemId))
      success(res, await getDrawingConflicts(itemId), 'Item updated from the drawing')
    } catch (err) { next(err) }
  },
}
