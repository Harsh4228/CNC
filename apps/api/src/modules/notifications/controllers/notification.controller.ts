import { Request, Response, NextFunction } from 'express'
import { eq, count, desc } from 'drizzle-orm'
import { db } from '@/config/database'
import { notifications } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import type { ListNotificationsParams } from '../notifications.types'
import { notificationColumns, ownedBy, countUnread } from '../notifications.helpers'

// Every query is scoped to req.user.userId — a user only ever sees / modifies their own notifications.

export const notificationController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.userId
      const params = req.query as unknown as ListNotificationsParams
      const page = params.page ?? 1
      const pageSize = params.pageSize ?? 20
      const where = params.unreadOnly ? ownedBy(userId, eq(notifications.isRead, false)) : ownedBy(userId)

      const [items, [{ total }], unreadCount] = await Promise.all([
        db
          .select(notificationColumns)
          .from(notifications)
          .where(where)
          .orderBy(desc(notifications.createdAt))
          .limit(pageSize)
          .offset((page - 1) * pageSize),
        db.select({ total: count() }).from(notifications).where(where),
        countUnread(userId),
      ])

      const result = { items, total: Number(total), page, pageSize, unreadCount }
      success(res, {
        ...result,
        limit: result.pageSize,
        totalPages: Math.ceil(result.total / result.pageSize),
      })
    } catch (err) { next(err) }
  },

  markRead: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const userId = req.user!.userId
      const [notif] = await db
        .update(notifications)
        .set({ isRead: true })
        .where(ownedBy(userId, eq(notifications.id, id)))
        .returning({ id: notifications.id, isRead: notifications.isRead })
      if (!notif) throw new AppError('Notification not found', 404)
      success(res, notif, 'Notification marked as read')
    } catch (err) { next(err) }
  },

  markAllRead: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.userId
      await db
        .update(notifications)
        .set({ isRead: true })
        .where(ownedBy(userId, eq(notifications.isRead, false)))
      success(res, null, 'All notifications marked as read')
    } catch (err) { next(err) }
  },

  unreadCount: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, { count: await countUnread(req.user!.userId) })
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const userId = req.user!.userId
      const [notif] = await db
        .delete(notifications)
        .where(ownedBy(userId, eq(notifications.id, id)))
        .returning({ id: notifications.id })
      if (!notif) throw new AppError('Notification not found', 404)
      success(res, { id: req.params.id }, 'Notification deleted')
    } catch (err) { next(err) }
  },
}
