import { Router } from 'express'
import { shopfloorController } from '../controllers/shopfloor.controller'
import { requireAny } from '../middleware/rbac'

const router = Router()

router.get('/scan/:qrCode', shopfloorController.resolveQrCode)
router.post('/scan', shopfloorController.resolveQrCodeByBody)
router.post('/job-cards/:id/start', shopfloorController.startJobCard)
router.post('/job-cards/:id/pause', shopfloorController.pauseJobCard)
router.post('/job-cards/:id/resume', shopfloorController.resumeJobCard)
router.post('/job-cards/:id/stop', shopfloorController.stopJobCard)
router.post('/job-cards/:id/complete', shopfloorController.stopJobCard)
router.post('/job-cards/:id/log-pieces', shopfloorController.logPieces)
router.get('/job-cards/:id/status', shopfloorController.getJobCardStatus)
// Aliases used by frontend (without 'job-cards' prefix)
router.post('/:id/start', shopfloorController.startJobCard)
router.post('/:id/pause', shopfloorController.pauseJobCard)
router.post('/:id/resume', shopfloorController.resumeJobCard)
router.post('/:id/stop', shopfloorController.stopJobCard)
router.post('/:id/complete', shopfloorController.stopJobCard)
router.post('/:id/log-pieces', shopfloorController.logPieces)
router.post('/downtime', shopfloorController.logDowntime)
router.get('/available-jobs', shopfloorController.getAvailableJobs)
router.get('/my-jobs', shopfloorController.getMyJobs)
router.get('/my-history', shopfloorController.getMyHistory)
router.get('/machines/:id/current-job', shopfloorController.getMachineCurrentJob)

// Production Reports (F-PDN-01, F-IDLE)
router.get('/reports/daily-production', shopfloorController.getDailyProductionReport)
router.get('/reports/downtime', shopfloorController.getDowntimeReport)

export default router
