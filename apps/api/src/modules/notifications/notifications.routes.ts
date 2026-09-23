import { Router } from 'express'
import { notificationsController } from './notifications.controller'
import { validate } from '@/middleware/validate'
import { listNotificationsQuery, notificationIdParams, emptyQuery, emptyBody } from './notifications.validators'

// No role checks: every query is scoped to req.user.userId, so a user only ever
// sees / modifies their own notifications.
const router = Router()

router.get('/', validate({ query: listNotificationsQuery }), notificationsController.listNotifications)
router.put('/read-all', validate({ body: emptyBody }), notificationsController.markAllRead)
router.post('/read-all', validate({ body: emptyBody }), notificationsController.markAllRead)
router.get('/unread-count', validate({ query: emptyQuery }), notificationsController.getUnreadCount)
router.put('/:id/read', validate({ params: notificationIdParams, body: emptyBody }), notificationsController.markRead)
router.post('/:id/read', validate({ params: notificationIdParams, body: emptyBody }), notificationsController.markRead)
router.delete('/:id', validate({ params: notificationIdParams }), notificationsController.deleteNotification)

export default router
