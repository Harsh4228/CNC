import { Router } from 'express'
import { shopfloorController } from './shopfloor.controller'
import { requireAny } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  jobCardParams, machineParams, qrParams, scanBody, jobActionBody, pauseBody, logPiecesBody,
  logDowntimeBody, operatorQuery, dailyProductionQuery, downtimeReportQuery,
} from './shopfloor.validators'

const router = Router()

// Operators run the tablet screens; supervisors can act on their behalf.
const operate = requireAny('ADMIN', 'MANAGER', 'OPERATOR')
// Read-only job-card lookups (quality inspectors look job cards up too)
const view = requireAny('ADMIN', 'MANAGER', 'OPERATOR', 'QUALITY')
// Production reports — same audience as the web "reports" module
const report = requireAny('ADMIN', 'MANAGER', 'FINANCE')

const jobAction = validate({ params: jobCardParams, body: jobActionBody })
const pause = validate({ params: jobCardParams, body: pauseBody })
const logPieces = validate({ params: jobCardParams, body: logPiecesBody })

router.get('/scan/:qrCode', view, validate({ params: qrParams }), shopfloorController.resolveQrCode)
router.post('/scan', view, validate({ body: scanBody }), shopfloorController.resolveQrCodeByBody)
router.post('/job-cards/:id/start', operate, jobAction, shopfloorController.startJobCard)
router.post('/job-cards/:id/pause', operate, pause, shopfloorController.pauseJobCard)
router.post('/job-cards/:id/resume', operate, jobAction, shopfloorController.resumeJobCard)
router.post('/job-cards/:id/stop', operate, jobAction, shopfloorController.stopJobCard)
router.post('/job-cards/:id/complete', operate, jobAction, shopfloorController.stopJobCard)
router.post('/job-cards/:id/log-pieces', operate, logPieces, shopfloorController.logPieces)
router.get('/job-cards/:id/status', view, validate({ params: jobCardParams }), shopfloorController.getJobCardStatus)
// Aliases used by frontend (without 'job-cards' prefix)
router.post('/:id/start', operate, jobAction, shopfloorController.startJobCard)
router.post('/:id/pause', operate, pause, shopfloorController.pauseJobCard)
router.post('/:id/resume', operate, jobAction, shopfloorController.resumeJobCard)
router.post('/:id/stop', operate, jobAction, shopfloorController.stopJobCard)
router.post('/:id/complete', operate, jobAction, shopfloorController.stopJobCard)
router.post('/:id/log-pieces', operate, logPieces, shopfloorController.logPieces)
router.post('/downtime', operate, validate({ body: logDowntimeBody }), shopfloorController.logDowntime)
router.get('/available-jobs', operate, shopfloorController.getAvailableJobs)
router.get('/my-jobs', operate, validate({ query: operatorQuery }), shopfloorController.getMyJobs)
router.get('/my-history', operate, validate({ query: operatorQuery }), shopfloorController.getMyHistory)
router.get('/my-summary', operate, validate({ query: operatorQuery }), shopfloorController.getMySummary)
router.get('/machines/:id/current-job', view, validate({ params: machineParams }), shopfloorController.getMachineCurrentJob)

// Production Reports (F-PDN-01, F-IDLE)
router.get('/reports/daily-production', report, validate({ query: dailyProductionQuery }), shopfloorController.getDailyProductionReport)
router.get('/reports/downtime', report, validate({ query: downtimeReportQuery }), shopfloorController.getDowntimeReport)

export default router
