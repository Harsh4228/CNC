import { Router } from 'express'
import { productionController } from '../controllers/production.controller'
import { requireAny } from '../middleware/rbac'

const router = Router()

router.get('/work-orders', productionController.listWorkOrders)
router.post('/work-orders', requireAny('ADMIN', 'MANAGER'), productionController.createWorkOrder)
router.get('/work-orders/:id', productionController.getWorkOrder)
router.put('/work-orders/:id', requireAny('ADMIN', 'MANAGER'), productionController.updateWorkOrder)
router.post('/work-orders/:id/release', requireAny('ADMIN', 'MANAGER'), productionController.releaseWorkOrder)
router.post('/work-orders/:id/cancel', requireAny('ADMIN', 'MANAGER'), productionController.cancelWorkOrder)
router.post('/work-orders/:id/hold', requireAny('ADMIN', 'MANAGER'), productionController.holdWorkOrder)
router.get('/work-orders/:id/job-cards', productionController.getWorkOrderJobCards)

router.get('/job-cards', productionController.listJobCards)
router.get('/job-cards/:id', productionController.getJobCard)
router.put('/job-cards/:id', requireAny('ADMIN', 'MANAGER'), productionController.updateJobCard)
router.put('/job-cards/:id/assign', requireAny('ADMIN', 'MANAGER'), productionController.assignJobCard)
router.post('/job-cards/:id/generate-qr', requireAny('ADMIN', 'MANAGER'), productionController.regenerateQr)

router.get('/scheduling', productionController.getScheduling)
router.get('/capacity', productionController.getMachineCapacity)

export default router
