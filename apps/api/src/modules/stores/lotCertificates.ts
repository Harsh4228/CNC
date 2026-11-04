// The test certificate of a material lot or item lot (optional): one uploaded PDF / picture per lot.
import path from 'path'
import { eq } from 'drizzle-orm'
import type { Request, Response, NextFunction } from 'express'
import { db } from '@/config/database'
import { itemLots, materialLots } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { removeFile } from '@/modules/admin/operatorAvatar'

const EXTS = ['.pdf', '.jpg', '.jpeg', '.png']
const MAX_BYTES = 25 * 1024 * 1024

const certificateController = (table: typeof materialLots | typeof itemLots) => {
  const current = async (id: string) => {
    const [row] = await db.select({ certificateFile: table.certificateFile }).from(table).where(eq(table.id, id)).limit(1)
    if (!row) throw new AppError('Lot not found', 404)
    return row.certificateFile
  }
  return {
    upload: async (req: Request, res: Response, next: NextFunction) => {
      const file = req.file
      try {
        if (!file) throw new AppError('Choose a file to upload', 422)
        if (!EXTS.includes(path.extname(file.originalname).toLowerCase())) throw new AppError('Use a PDF, JPG or PNG file', 415)
        if (file.size > MAX_BYTES) throw new AppError('The file is too big — use one under 25 MB', 413)
        const before = await current(req.params.id)
        const stored = file.path.replace(/\\/g, '/')
        await db.update(table).set({ certificateFile: stored }).where(eq(table.id, req.params.id))
        if (before && before !== stored) await removeFile(before)
        success(res, { path: stored }, 'Certificate saved')
      } catch (err) {
        if (file) await removeFile(file.path)
        next(err)
      }
    },
    remove: async (req: Request, res: Response, next: NextFunction) => {
      try {
        const before = await current(req.params.id)
        await db.update(table).set({ certificateFile: null }).where(eq(table.id, req.params.id))
        await removeFile(before)
        success(res, { path: null }, 'Certificate removed')
      } catch (err) { next(err) }
    },
  }
}

export const materialLotCertificate = certificateController(materialLots)
export const itemLotCertificate = certificateController(itemLots)
