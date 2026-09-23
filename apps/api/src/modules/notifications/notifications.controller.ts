import { Request, Response, NextFunction } from 'express'
import { notificationsService, type ListNotificationsParams } from './notifications.service'
import { success } from '@/utils/response'

export const notificationsController = {
  listNotifications: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await notificationsService.listNotifications(
        req.user!.userId,
        req.query as unknown as ListNotificationsParams,
      )
      success(res, {
        ...result,
        limit: result.pageSize,
        totalPages: Math.ceil(result.total / result.pageSize),
      })
    } catch (err) { next(err) }
  },

  markRead: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const notif = await notificationsService.markRead(req.params.id, req.user!.userId)
      success(res, notif, 'Notification marked as read')
    } catch (err) { next(err) }
  },

  markAllRead: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await notificationsService.markAllRead(req.user!.userId)
      success(res, null, 'All notifications marked as read')
    } catch (err) { next(err) }
  },

  getUnreadCount: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, { count: await notificationsService.getUnreadCount(req.user!.userId) })
    } catch (err) { next(err) }
  },

  deleteNotification: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await notificationsService.deleteNotification(req.params.id, req.user!.userId)
      success(res, { id: req.params.id }, 'Notification deleted')
    } catch (err) { next(err) }
  },
}
