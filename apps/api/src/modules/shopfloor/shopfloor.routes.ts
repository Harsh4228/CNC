import { Router } from 'express'
import { jobCardController } from './controllers/jobCard.controller'
import { scanController } from './controllers/scan.controller'
import { operatorJobsController } from './controllers/operatorJobs.controller'
import { downtimeController } from './controllers/downtime.controller'
import { reportController } from './controllers/report.controller'
import { shiftFloorController } from './controllers/shiftFloor.controller'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  jobCardParams, machineParams, qrParams, scanBody, jobActionBody, pauseBody, logPiecesBody,
  logDowntimeBody, operatorQuery, dailyProductionQuery, downtimeReportQuery,
  pieceParams, activityBody, stopActivityBody, pieceResultBody,
  startBreakBody, endBreakBody, handoverBody, urgentStopBody, preemptBody,
} from './shopfloor.validation'
import type { ZodTypeAny } from 'zod'
import { taskController } from '@/modules/production/controllers/task.controller'
import { getStopReasons } from './stopReasons'
import { success } from '@/utils/response'
import { emptyObject } from '@/utils/validation'
import {
  taskParams, actorBody, takeTaskBody, startTaskBody, pauseTaskBody, completeTaskBody, startPiecesBody,
  completePiecesBody, requestFirstOffBody, taskActivityBody, taskStopActivityBody,
} from '@/modules/production/tasks.validation'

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
const task = <T extends ZodTypeAny>(body: T) => validate({ params: taskParams, body })

// Tasks (docs/production-tasks.md): the operator's queue and task screen
router.get('/my-queue', operate, validate({ query: operatorQuery }), taskController.myQueue)
router.get('/tasks/:id', requirePermission('shopfloor.operate', 'shopfloor.view', 'production.view', 'quality.view'), validate({ params: taskParams }), taskController.taskDetail)
router.post('/tasks/:id/take', operate, task(takeTaskBody), taskController.take)
router.post('/tasks/:id/start', operate, task(startTaskBody), taskController.start)
router.post('/tasks/:id/pause', operate, task(pauseTaskBody), taskController.pause)
router.post('/tasks/:id/resume', operate, task(actorBody), taskController.resume)
router.post('/tasks/:id/complete', operate, task(completeTaskBody), taskController.complete)
router.post('/tasks/:id/pieces/start', operate, task(startPiecesBody), taskController.startPieces)
router.post('/tasks/:id/pieces/complete', operate, task(completePiecesBody), taskController.completePieces)
router.post('/tasks/:id/first-off/request', operate, task(requestFirstOffBody), taskController.requestFirstOff)
// The first N pieces of a task (trial batch) are made: send them for setting approval
router.post('/tasks/:id/trial/send', operate, task(actorBody), taskController.sendTrial)
router.post('/tasks/:id/activity', operate, task(taskActivityBody), taskController.startActivity)
router.post('/tasks/:id/activity/stop', operate, task(taskStopActivityBody), taskController.stopActivity)

// Pause / stop reasons for the operator's popup (edited in Admin → Settings)
router.get('/stop-reasons', requirePermission('shopfloor.operate', 'shopfloor.view', 'admin.settings'), validate({ query: emptyObject }), async (_req, res, next) => {
  try { success(res, await getStopReasons()) } catch (err) { next(err) }
})

// Breaks, handover, urgent stop (operators) and P1 pre-empt (supervisors) — shiftFloor.controller.ts
router.get('/breaks/current', operate, validate({ query: operatorQuery }), shiftFloorController.currentBreak)
router.post('/breaks/start', operate, validate({ body: startBreakBody }), shiftFloorController.startBreak)
router.post('/breaks/end', operate, validate({ body: endBreakBody }), shiftFloorController.endBreak)
router.post('/handover', operate, validate({ body: handoverBody }), shiftFloorController.handover)
router.get('/handovers', requirePermission('shopfloor.view', 'production.view', 'reports.view'), shiftFloorController.handovers)
router.post('/tasks/:id/urgent-stop', operate, task(urgentStopBody), shiftFloorController.urgentStop)
router.post('/tasks/:id/preempt', requirePermission('production.edit'), task(preemptBody), shiftFloorController.preempt)

router.get('/scan/:qrCode', view, validate({ params: qrParams }), scanController.resolveQrCode)
router.post('/scan', view, validate({ body: scanBody }), scanController.resolveQrCodeByBody)
router.post('/job-cards/:id/start', operate, jobAction, jobCardController.startJobCard)
router.post('/job-cards/:id/pause', operate, pause, jobCardController.pauseJobCard)
router.post('/job-cards/:id/resume', operate, jobAction, jobCardController.resumeJobCard)
router.post('/job-cards/:id/stop', operate, jobAction, jobCardController.stopJobCard)
router.post('/job-cards/:id/complete', operate, jobAction, jobCardController.stopJobCard)
router.post('/job-cards/:id/reopen', operate, jobAction, jobCardController.reopenJobCard)
router.post('/job-cards/:id/log-pieces', operate, logPieces, jobCardController.logPieces)
// Pieces of the job's lots, the operator's activity timers and piece results (pieceTracking.ts)
router.get('/job-cards/:id/pieces', requirePermission('shopfloor.view', 'production.view', 'quality.view'), validate({ params: jobCardParams }), jobCardController.jobPieces)
router.get('/job-cards/:id/timeline', requirePermission('shopfloor.view', 'production.view', 'quality.view'), validate({ params: jobCardParams }), jobCardController.timeline)
router.post('/job-cards/:id/activity', operate, validate({ params: jobCardParams, body: activityBody }), jobCardController.startActivity)
router.post('/job-cards/:id/activity/stop', operate, validate({ params: jobCardParams, body: stopActivityBody }), jobCardController.stopActivity)
router.post('/job-cards/:id/pieces/:pieceId/complete', operate, validate({ params: pieceParams, body: pieceResultBody }), jobCardController.completePiece)
router.get('/job-cards/:id/status', view, validate({ params: jobCardParams }), jobCardController.getJobCardStatus)
// Aliases used by frontend (without 'job-cards' prefix)
router.post('/:id/start', operate, jobAction, jobCardController.startJobCard)
router.post('/:id/pause', operate, pause, jobCardController.pauseJobCard)
router.post('/:id/resume', operate, jobAction, jobCardController.resumeJobCard)
router.post('/:id/stop', operate, jobAction, jobCardController.stopJobCard)
router.post('/:id/complete', operate, jobAction, jobCardController.stopJobCard)
router.post('/:id/reopen', operate, jobAction, jobCardController.reopenJobCard)
router.post('/:id/log-pieces', operate, logPieces, jobCardController.logPieces)
router.post('/downtime', operate, validate({ body: logDowntimeBody }), downtimeController.logDowntime)
router.get('/available-jobs', operate, operatorJobsController.getAvailableJobs)
router.get('/my-jobs', operate, validate({ query: operatorQuery }), operatorJobsController.getMyJobs)
router.get('/my-history', operate, validate({ query: operatorQuery }), operatorJobsController.getMyHistory)
router.get('/my-summary', operate, validate({ query: operatorQuery }), operatorJobsController.getMySummary)
router.get('/machines/:id/current-job', view, validate({ params: machineParams }), scanController.getMachineCurrentJob)

// Production Reports (F-PDN-01, F-IDLE)
router.get('/reports/daily-production', report, validate({ query: dailyProductionQuery }), reportController.getDailyProductionReport)
router.get('/reports/downtime', report, validate({ query: downtimeReportQuery }), reportController.getDowntimeReport)

export default router
