import { Router } from 'express'
import { notificationsController } from '../controllers/notifications.controller'

const router = Router()

router.get('/', notificationsController.listNotifications)
router.put('/read-all', notificationsController.markAllRead)
router.post('/read-all', notificationsController.markAllRead)
router.get('/unread-count', notificationsController.getUnreadCount)
router.put('/:id/read', notificationsController.markRead)
router.post('/:id/read', notificationsController.markRead)
router.delete('/:id', notificationsController.markRead)

export default router
