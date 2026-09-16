import { Router } from 'express'
import { hrController } from '../controllers/hr.controller'
import { requireAny } from '../middleware/rbac'

const router = Router()

router.get('/productivity', requireAny('ADMIN', 'MANAGER', 'HR'), hrController.getProductivity)
router.get('/productivity/:employeeId', requireAny('ADMIN', 'MANAGER', 'HR'), hrController.getEmployeeProductivityTrend)

router.get('/incentives', requireAny('ADMIN', 'MANAGER', 'HR'), hrController.listIncentives)
router.post('/incentives/calculate', requireAny('ADMIN', 'MANAGER', 'HR'), hrController.calculateIncentives)
router.post('/incentives/:id/approve', requireAny('ADMIN', 'MANAGER'), hrController.approveIncentive)
router.post('/incentives/:id/pay', requireAny('ADMIN', 'MANAGER'), hrController.payIncentive)

router.get('/training-records', requireAny('ADMIN', 'MANAGER', 'HR'), hrController.listTrainingRecords)
router.post('/training-records', requireAny('ADMIN', 'MANAGER', 'HR'), hrController.createTrainingRecord)
router.get('/training-records/:id', requireAny('ADMIN', 'MANAGER', 'HR'), hrController.getTrainingRecord)
router.put('/training-records/:id', requireAny('ADMIN', 'MANAGER', 'HR'), hrController.updateTrainingRecord)
router.delete('/training-records/:id', requireAny('ADMIN', 'MANAGER', 'HR'), hrController.deleteTrainingRecord)
// Aliases used by frontend
router.get('/training/expiring', requireAny('ADMIN', 'MANAGER', 'HR'), hrController.getExpiringCertifications)
router.get('/training', requireAny('ADMIN', 'MANAGER', 'HR'), hrController.listTrainingRecords)
router.post('/training', requireAny('ADMIN', 'MANAGER', 'HR'), hrController.createTrainingRecord)
router.get('/training/:id', requireAny('ADMIN', 'MANAGER', 'HR'), hrController.getTrainingRecord)
router.put('/training/:id', requireAny('ADMIN', 'MANAGER', 'HR'), hrController.updateTrainingRecord)
router.delete('/training/:id', requireAny('ADMIN', 'MANAGER', 'HR'), hrController.deleteTrainingRecord)

router.get('/certifications-expiring', requireAny('ADMIN', 'MANAGER', 'HR'), hrController.getExpiringCertifications)

export default router
