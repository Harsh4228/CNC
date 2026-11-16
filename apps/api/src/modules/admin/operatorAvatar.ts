// The one profile picture every operator's badge shows (Admin → Settings). Stored as an upload; its path is the
// OPERATOR_AVATAR company setting. Staff read it; admins (admin.settings) upload or remove it.
import path from 'path'
import { eq } from 'drizzle-orm'
import type { Request, Response, NextFunction } from 'express'
import { db } from '@/config/database'
import { env } from '@/config/env'
import { systemConfigs } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { upsertConfig } from './admin.helpers'
import { deleteTrackedFile } from '@/platform/uploads'

const KEY = 'OPERATOR_AVATAR'
const IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.webp']
const MAX_BYTES = 2 * 1024 * 1024

const current = async () => {
  const [row] = await db.select({ v: systemConfigs.configValue }).from(systemConfigs).where(eq(systemConfigs.configKey, KEY)).limit(1)
  return row?.v || null
}

/**
 * Delete a stored picture file (only inside the upload folder; a missing file is fine) and take it off the
 * company's storage total. Only for files that were kept — a refused new upload is removed by the upload middleware.
 */
export const removeFile = async (p: string | null) => {
  if (!p) return
  const abs = path.resolve(p)
  if (!abs.startsWith(path.resolve(env.UPLOAD_DIR))) return
  await deleteTrackedFile(abs)
}

export const operatorAvatarController = {
  get: async (_req: Request, res: Response, next: NextFunction) => {
    try { success(res, { path: await current() }) } catch (err) { next(err) }
  },

  upload: async (req: Request, res: Response, next: NextFunction) => {
    const file = req.file
    try {
      if (!file) throw new AppError('Choose a picture to upload', 422)
      const ext = path.extname(file.originalname).toLowerCase()
      if (!IMAGE_EXTS.includes(ext)) throw new AppError('Use a JPG, PNG or WebP picture', 415)
      if (file.size > MAX_BYTES) throw new AppError('The picture is too big — use one under 2 MB', 413)
      const stored = file.path.replace(/\\/g, '/')
      const before = await current()
      await upsertConfig(KEY, stored, 'COMPANY', req.user?.userId)
      if (before && before !== stored) await removeFile(before)
      success(res, { path: stored }, 'Profile picture saved')
    } catch (err) {
      // A refused file is not kept: the upload middleware deletes it on an error answer (it was never counted)
      next(err)
    }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const before = await current()
      await upsertConfig(KEY, '', 'COMPANY', req.user?.userId)
      await removeFile(before)
      success(res, { path: null }, 'Profile picture removed')
    } catch (err) { next(err) }
  },
}
