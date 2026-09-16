import { Router } from 'express'
import { portalController } from '../controllers/portal.controller'

const router = Router()

router.post('/auth', portalController.authenticate)
router.get('/orders', portalController.getOrders)
router.get('/orders/:soId', portalController.getOrderDetails)
router.get('/orders/:soId/tracking', portalController.getOrderTracking)
router.get('/invoices', portalController.getInvoices)
router.post('/complaints', portalController.raiseComplaint)

export default router
