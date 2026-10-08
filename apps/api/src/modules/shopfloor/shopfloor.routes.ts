import { Router } from 'express'
import { shopfloorController } from './shopfloor.controller'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  jobCardParams, machineParams, qrParams, scanBody, jobActionBody, pauseBody, logPiecesBody,
  logDowntimeBody, operatorQuery, dailyProductionQuery, downtimeReportQuery,
  pieceParams, activityBody, stopActivityBody, pieceResultBody,
} from './shopfloor.validators'

const router = Router()

// Operators run the tablet screens; supervisors can act on their behalf.
const operate = requirePermission('shopfloor.operate')
// Read-only job-card lookups (quality inspectors look job cards up too)
const view = requirePermission('shopfloor.view')
// Production reports — the web "reports" module
const report = requirePermission('reports.view')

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
router.post('/job-cards/:id/reopen', operate, jobAction, shopfloorController.reopenJobCard)
router.post('/job-cards/:id/log-pieces', operate, logPieces, shopfloorController.logPieces)
// Pieces of the job's lots, the operator's activity timers and piece results (pieceTracking.service.ts)
router.get('/job-cards/:id/pieces', requirePermission('shopfloor.view', 'production.view', 'quality.view'), validate({ params: jobCardParams }), shopfloorController.jobPieces)
router.get('/job-cards/:id/timeline', requirePermission('shopfloor.view', 'production.view', 'quality.view'), validate({ params: jobCardParams }), shopfloorController.timeline)
router.post('/job-cards/:id/activity', operate, validate({ params: jobCardParams, body: activityBody }), shopfloorController.startActivity)
router.post('/job-cards/:id/activity/stop', operate, validate({ params: jobCardParams, body: stopActivityBody }), shopfloorController.stopActivity)
router.post('/job-cards/:id/pieces/:pieceId/complete', operate, validate({ params: pieceParams, body: pieceResultBody }), shopfloorController.completePiece)
router.get('/job-cards/:id/status', view, validate({ params: jobCardParams }), shopfloorController.getJobCardStatus)
// Aliases used by frontend (without 'job-cards' prefix)
router.post('/:id/start', operate, jobAction, shopfloorController.startJobCard)
router.post('/:id/pause', operate, pause, shopfloorController.pauseJobCard)
router.post('/:id/resume', operate, jobAction, shopfloorController.resumeJobCard)
router.post('/:id/stop', operate, jobAction, shopfloorController.stopJobCard)
router.post('/:id/complete', operate, jobAction, shopfloorController.stopJobCard)
router.post('/:id/reopen', operate, jobAction, shopfloorController.reopenJobCard)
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
