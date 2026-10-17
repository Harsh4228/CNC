import { Router } from 'express'
import { validate } from '@/middleware/validate'
import { listNotificationsQuery, notificationIdParams, emptyQuery, emptyBody } from './notifications.validation'
import { notificationController as notification } from './controllers/notification.controller'

// No role checks: every query is scoped to req.user.userId, so a user only ever
// sees / modifies their own notifications.
const router = Router()

router.get('/', validate({ query: listNotificationsQuery }), notification.list)
router.put('/read-all', validate({ body: emptyBody }), notification.markAllRead)
router.post('/read-all', validate({ body: emptyBody }), notification.markAllRead)
router.get('/unread-count', validate({ query: emptyQuery }), notification.unreadCount)
router.put('/:id/read', validate({ params: notificationIdParams, body: emptyBody }), notification.markRead)
router.post('/:id/read', validate({ params: notificationIdParams, body: emptyBody }), notification.markRead)
router.delete('/:id', validate({ params: notificationIdParams }), notification.remove)

export default router
