// The one photo of a tool / cutting insert. Stored as an upload; its path is on the row (image_url).
import path from 'path'
import { eq } from 'drizzle-orm'
import type { Request, Response, NextFunction } from 'express'
import { db } from '@/config/database'
import { cuttingInserts, tools } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { removeFile } from '@/modules/admin/operatorAvatar'

const IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.webp']
const MAX_BYTES = 5 * 1024 * 1024

const photoController = (table: typeof tools | typeof cuttingInserts, what: string) => {
  const currentPath = async (id: string) => {
    const [row] = await db.select({ imageUrl: table.imageUrl }).from(table).where(eq(table.id, id)).limit(1)
    if (!row) throw new AppError(`${what} not found`, 404)
    return row.imageUrl
  }
  return {
    upload: async (req: Request, res: Response, next: NextFunction) => {
      const file = req.file
      try {
        if (!file) throw new AppError('Choose a picture to upload', 422)
        if (!IMAGE_EXTS.includes(path.extname(file.originalname).toLowerCase())) throw new AppError('Use a JPG, PNG or WebP picture', 415)
        if (file.size > MAX_BYTES) throw new AppError('The picture is too big — use one under 5 MB', 413)
        const before = await currentPath(req.params.id)
        const stored = file.path.replace(/\\/g, '/')
        await db.update(table).set({ imageUrl: stored }).where(eq(table.id, req.params.id))
        if (before && before !== stored) await removeFile(before)
        success(res, { imageUrl: stored }, 'Photo saved')
      } catch (err) {
        // A refused file is not kept (the upload middleware also removes it on an error answer)
        if (file) await removeFile(file.path)
        next(err)
      }
    },

    remove: async (req: Request, res: Response, next: NextFunction) => {
      try {
        const before = await currentPath(req.params.id)
        await db.update(table).set({ imageUrl: null }).where(eq(table.id, req.params.id))
        await removeFile(before)
        success(res, { imageUrl: null }, 'Photo removed')
      } catch (err) { next(err) }
    },
  }
}

export const toolPhoto = photoController(tools, 'Tool')
export const insertPhoto = photoController(cuttingInserts, 'Cutting insert')
