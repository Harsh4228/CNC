import { Request, Response, NextFunction } from 'express'
import { notificationsService } from '../services/notifications.service'
import { success, paginated } from '../utils/response'

export const notificationsController = {
  async listNotifications(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await notificationsService.listNotifications(req.user!.userId, {
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
      })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async markRead(req: Request, res: Response, next: NextFunction) {
    try {
      const notif = await notificationsService.markRead(req.params.id, req.user!.userId)
      success(res, notif, 'Notification marked as read')
    } catch (err) { next(err) }
  },

  async markAllRead(req: Request, res: Response, next: NextFunction) {
    try {
      await notificationsService.markAllRead(req.user!.userId)
      success(res, null, 'All notifications marked as read')
    } catch (err) { next(err) }
  },

  async getUnreadCount(req: Request, res: Response, next: NextFunction) {
    try {
      const count = await notificationsService.getUnreadCount(req.user!.userId)
      success(res, { count })
    } catch (err) { next(err) }
  },
}
