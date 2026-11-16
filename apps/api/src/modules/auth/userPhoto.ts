// A user's optional photo (Admin → Users → Edit). Stored as an upload; its path is on the row (users.photo_url).
import path from 'path'
import { eq } from 'drizzle-orm'
import type { Request, Response, NextFunction } from 'express'
import { db } from '@/config/database'
import { users } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { removeFile } from '@/modules/admin/operatorAvatar'
import { assertMayManageAccount } from './accounts'
import { auditSafely } from './audit'

const IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.webp']
const MAX_BYTES = 5 * 1024 * 1024

const actorOf = (req: Request) => ({ userId: req.user!.userId, role: req.user!.role, ip: req.ip ?? null })

/** The current photo; also checks the user exists and that this admin may manage the account */
const currentPhoto = async (req: Request) => {
  await assertMayManageAccount(actorOf(req), req.params.id)
  const [row] = await db.select({ photoUrl: users.photoUrl }).from(users).where(eq(users.id, req.params.id)).limit(1)
  if (!row) throw new AppError('User not found', 404)
  return row.photoUrl
}

export const userPhoto = {
  upload: async (req: Request, res: Response, next: NextFunction) => {
    const file = req.file
    try {
      if (!file) throw new AppError('Choose a picture to upload', 422)
      if (!IMAGE_EXTS.includes(path.extname(file.originalname).toLowerCase())) throw new AppError('Use a JPG, PNG or WebP picture', 415)
      if (file.size > MAX_BYTES) throw new AppError('The picture is too big — use one under 5 MB', 413)
      const before = await currentPhoto(req)
      const stored = file.path.replace(/\\/g, '/')
      await db.update(users).set({ photoUrl: stored, updatedAt: new Date() }).where(eq(users.id, req.params.id))
      if (before && before !== stored) await removeFile(before)
      await auditSafely({ userId: req.user!.userId, action: 'USER_PHOTO_SET', entityType: 'user', entityId: req.params.id, ipAddress: req.ip ?? null })
      success(res, { photoUrl: stored }, 'Photo saved')
    } catch (err) {
      // A refused file is not kept: the upload middleware deletes it on an error answer (it was never counted)
      next(err)
    }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const before = await currentPhoto(req)
      await db.update(users).set({ photoUrl: null, updatedAt: new Date() }).where(eq(users.id, req.params.id))
      await removeFile(before)
      await auditSafely({ userId: req.user!.userId, action: 'USER_PHOTO_REMOVED', entityType: 'user', entityId: req.params.id, ipAddress: req.ip ?? null })
      success(res, { photoUrl: null }, 'Photo removed')
    } catch (err) { next(err) }
  },
}
