import { Router } from 'express'
import { safetyController } from '../controllers/safety.controller'
import { requireAny } from '../middleware/rbac'

const router = Router()

router.get('/incidents', safetyController.listIncidents)
router.post('/incidents', safetyController.createIncident)
router.get('/incidents/:id', safetyController.getIncident)
router.put('/incidents/:id', requireAny('ADMIN', 'MANAGER', 'SAFETY'), safetyController.updateIncident)
router.post('/incidents/:id/close', requireAny('ADMIN', 'MANAGER', 'SAFETY'), safetyController.closeIncident)

router.get('/documents/expiring', safetyController.getExpiringDocuments)
router.get('/documents', safetyController.listDocuments)
router.post('/documents/upload', requireAny('ADMIN', 'MANAGER', 'SAFETY'), safetyController.uploadDocument)
router.post('/documents', requireAny('ADMIN', 'MANAGER', 'SAFETY'), safetyController.createDocument)
router.get('/documents/:id', safetyController.getDocument)
router.put('/documents/:id', requireAny('ADMIN', 'MANAGER', 'SAFETY'), safetyController.updateDocument)
router.delete('/documents/:id', requireAny('ADMIN', 'MANAGER', 'SAFETY'), safetyController.deleteDocument)

export default router
