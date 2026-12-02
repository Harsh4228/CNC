import { Router } from 'express'
import { jobCardController } from './controllers/jobCard.controller'
import { scanController } from './controllers/scan.controller'
import { operatorJobsController } from './controllers/operatorJobs.controller'
import { downtimeController } from './controllers/downtime.controller'
import { reportController } from './controllers/report.controller'
import { shiftFloorController } from './controllers/shiftFloor.controller'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { idempotent } from '@/middleware/idempotency'
import {
  jobCardParams, machineParams, qrParams, scanBody, jobActionBody, pauseBody, logPiecesBody,
  logDowntimeBody, operatorQuery, dailyProductionQuery, downtimeReportQuery,
  pieceParams, activityBody, stopActivityBody, pieceResultBody,
  startBreakBody, endBreakBody, handoverBody, urgentStopBody, preemptBody,
} from './shopfloor.validation'
import type { ZodTypeAny } from 'zod'
import { taskController } from '@/modules/production/controllers/task.controller'
import { getStopReasons } from './stopReasons'
import { emptyObject } from '@/utils/validation'
import {
  taskParams, actorBody, takeTaskBody, startTaskBody, pauseTaskBody, completeTaskBody, startPiecesBody,
  completePiecesBody, changePieceResultBody, requestFirstOffBody, taskActivityBody, taskStopActivityBody,
} from '@/modules/production/tasks.validation'
import { z } from 'zod'
import { uuid } from '@/utils/validation'
import { success } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import { saveTaskMeasurements, selfApproveSetup, taskMeasureSheet } from '@/modules/production/taskMeasurements'
import { getWorkTimers } from './workTimers'
import { claimPiece, claimsOf, releasePieces } from './pieceClaims'
import { db } from '@/config/database'
import { employees, users } from '@/db/schema'
import { eq } from 'drizzle-orm'
import { rejectTooling, taskTooling, TOOLING_REJECT_REASONS } from './toolingReject'
import { recordToolEvent, taskToolSeats, toolEventBody } from './toolChanges'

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
// Operator actions on a task: validated, and done once per Idempotency-Key (the tablet's offline outbox replays them)
const task = <T extends ZodTypeAny>(body: T) => [validate({ params: taskParams, body }), idempotent]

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
// A booked piece found bad later (or good after all): OK ⇄ rejected while it has not moved on
router.post('/tasks/:id/pieces/:pieceId/result', operate,
  validate({ params: z.object({ id: uuid, pieceId: uuid }), body: changePieceResultBody }), idempotent, taskController.changePieceResult)
// A setter / programmer approves his own first piece / setting (readings measured, all in limits)
router.post('/tasks/:id/first-off/self-approve', requirePermission('shopfloor.approve_own_setup'),
  validate({ params: taskParams, body: z.object({ pieceId: uuid.nullable().optional() }) }), async (req, res, next) => {
    try {
      const userId = req.user?.userId
      if (!userId) throw new AppError('Sign in first', 401)
      success(res, await selfApproveSetup(req.params.id, userId, req.body.pieceId), 'Setting approved')
    } catch (err) { next(err) }
  })
// The work timer buttons of the job screen (set up in Admin → Settings)
router.get('/work-timers', requirePermission('shopfloor.operate', 'shopfloor.view', 'admin.settings'), async (_req, res, next) => {
  try { success(res, await getWorkTimers()) } catch (err) { next(err) }
})
// Measuring pieces on the tablet (calculator screen): this setup's dimensions, readings judged OK / NG
router.get('/tasks/:id/measure-sheet', requirePermission('shopfloor.operate', 'shopfloor.view', 'quality.view'), validate({ params: taskParams }), async (req, res, next) => {
  try { success(res, await taskMeasureSheet(req.params.id)) } catch (err) { next(err) }
})
// Pieces open on a tablet right now (live "in use by …"): claim while open, release when done
router.get('/tasks/:id/claims', requirePermission('shopfloor.operate', 'shopfloor.view', 'quality.view'), validate({ params: taskParams }), (req, res) => {
  success(res, claimsOf(req.params.id))
})
router.post('/tasks/:id/pieces/:pieceId/claim', requirePermission('shopfloor.operate', 'quality.edit'),
  validate({ params: z.object({ id: uuid, pieceId: uuid }) }), async (req, res, next) => {
    try {
      const userId = req.user?.userId
      if (!userId) throw new AppError('Sign in first', 401)
      const [u] = await db.select({ name: employees.name, username: users.username }).from(users)
        .leftJoin(employees, eq(users.employeeId, employees.id)).where(eq(users.id, userId)).limit(1)
      success(res, claimPiece(req.params.id, req.params.pieceId, { userId, name: u?.name ?? u?.username ?? 'another operator' }))
    } catch (err) { next(err) }
  })
router.post('/tasks/:id/claims/release', requirePermission('shopfloor.operate', 'quality.edit'),
  validate({ params: taskParams, body: z.object({ pieceIds: z.array(uuid).max(500).optional() }) }), (req, res) => {
    if (req.user?.userId) releasePieces(req.params.id, req.user.userId, req.body.pieceIds)
    success(res, { ok: true })
  })
router.post('/tasks/:id/pieces/:pieceId/measurements', requirePermission('shopfloor.operate', 'quality.edit'),
  validate({ params: z.object({ id: uuid, pieceId: uuid }), body: z.object({
    rows: z.array(z.object({ dimensionId: uuid, measured: z.coerce.number().nullable().optional(), measuredText: z.string().trim().max(50).nullable().optional() })).min(1).max(300),
    /** The piece's last save the screen showed (null = none) */
    expectedMeasuredAt: z.string().datetime({ offset: true }).nullable().optional(),
  }) }),
  async (req, res, next) => {
    try {
      const userId = req.user?.userId
      if (!userId) throw new AppError('Sign in first', 401)
      success(res, await saveTaskMeasurements(req.params.id, req.params.pieceId, req.body.rows, userId, req.body.expectedMeasuredAt), 'Readings saved')
    } catch (err) { next(err) }
  })
// Broken / worn-out tools and inserts from the job screen: taken off the tool crib stock (toolingReject.ts)
router.get('/tasks/:id/tooling', operate, validate({ params: taskParams, query: z.object({ q: z.string().trim().max(50).optional() }) }), async (req, res, next) => {
  try { success(res, await taskTooling(req.params.id, req.query.q as string | undefined)) } catch (err) { next(err) }
})
router.post('/tasks/:id/tooling-reject', operate, validate({ params: taskParams, body: z.object({
  lines: z.array(z.object({ kind: z.enum(['tool', 'insert']), id: uuid, qty: z.number().int().min(1).max(999) })).min(1).max(20),
  reason: z.enum(TOOLING_REJECT_REASONS),
  note: z.string().trim().max(200).nullable().optional(),
}) }), idempotent, async (req, res, next) => {
  try {
    const userId = req.user?.userId
    if (!userId) throw new AppError('Sign in first', 401)
    success(res, await rejectTooling(req.params.id, req.body, userId), 'Taken off stock')
  } catch (err) { next(err) }
})
// Corner / insert / tool change on the machine, tied to the tool crib stock (toolChanges.ts)
router.get('/tasks/:id/tool-seats', operate, validate({ params: taskParams, query: emptyObject }), async (req, res, next) => {
  try { success(res, await taskToolSeats(req.params.id)) } catch (err) { next(err) }
})
router.post('/tasks/:id/tool-events', operate, validate({ params: taskParams, body: toolEventBody }), idempotent, async (req, res, next) => {
  try {
    const userId = req.user?.userId
    if (!userId) throw new AppError('Sign in first', 401)
    success(res, await recordToolEvent(req.params.id, req.body, userId))
  } catch (err) { next(err) }
})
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
