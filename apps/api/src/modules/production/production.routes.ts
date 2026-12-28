import { Router } from 'express'
import { requirePermission, requireInternal } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { z } from 'zod'
import {
  workOrderParams, jobCardParams, inspectionSheetQuery, jobCardParams2, skipOperationsBody, finishAfterBody, addOperationBody, holdOperationBody, createWorkOrderBody, updateWorkOrderBody, cancelWorkOrderBody,
  listWorkOrdersQuery, stockToPlanQuery, listJobCardsQuery, assignJobCardBody, updateJobCardBody, schedulingQuery, createLotBody,
  jobWorkListQuery, updateChallanBody, itc04Query, manualChallanBody, manualReceiptBody,
} from './production.validation'
import {
  taskParams, assignTaskBody, splitTaskBody, distributeTaskBody, planMachinesBody, movePiecesBody, mergeTaskBody, machineQueuesQuery, reorderQueueBody,
  finishedGoodsBody, decideFirstOffBody, overrideFirstOffBody, sendTaskBody, receiveTaskBody, returnFromWorkOrderBody, materialReturnsQuery,
} from './tasks.validation'
import { materialReturnController as materialReturn } from './controllers/materialReturn.controller'
import { stageCosts } from '@/modules/dispatch/jobWorkBilling'
import { finishedGoodsReady } from './finishedGoodsReady'
import { partCodeOf, peekBatchNumber } from '@/utils/numberSequence'
import { db } from '@/config/database'
import { einvoiceController } from '@/modules/dispatch/controllers/einvoice.controller'
import { canSeeCosts } from '@/utils/visibility'
import { workOrderController as workOrder } from './controllers/workOrder.controller'
import { jobCardController as jobCard } from './controllers/jobCard.controller'
import { lotController as lot } from './controllers/lot.controller'
import { schedulingController as scheduling } from './controllers/scheduling.controller'
import { taskController } from './controllers/task.controller'
import { liveController } from './controllers/live.controller'
import { jobWorkController as jobWork } from './controllers/jobWork.controller'
import { buildSchedule, pinOperation, canDeliver } from './autoSchedule.service'
import { companyDayStart } from '@/services/companyClock'
import { success } from '@/utils/response'
import { uuid, optDate } from '@/utils/validation'

const router = Router()

// Batches / job cards are looked up across the plant (shopfloor, quality, stores, master pages)
const staff = requireInternal
const planner = requirePermission('production.edit')
const viewer = requirePermission('production.view')

const woId = validate({ params: workOrderParams })
const jcId = validate({ params: jobCardParams })
const task = <T extends z.ZodTypeAny>(body: T) => validate({ params: taskParams, body })

// ── Job work: challans of outsourced steps, ITC-04 ───────────────────────────
router.get('/job-work/challans', viewer, validate({ query: jobWorkListQuery }), jobWork.list)
router.get('/job-work/itc04', viewer, validate({ query: itc04Query }), jobWork.itc04)
router.get('/job-work/challans/:id', viewer, validate({ params: z.object({ id: z.string().uuid() }) }), jobWork.get)
router.post('/job-work/challans', planner, validate({ body: manualChallanBody }), jobWork.createManual)
router.post('/job-work/challans/:id/receive', planner, validate({ params: z.object({ id: z.string().uuid() }), body: manualReceiptBody }), jobWork.receiveManual)
router.put('/job-work/challans/:id', planner, validate({ params: z.object({ id: z.string().uuid() }), body: updateChallanBody }), jobWork.update)

// ── Live machine board ───────────────────────────────────────────────────────
// Also on the management dashboard (Machines now): readable with the dashboard right too
router.get('/live', requirePermission('production.view', 'dashboard.view'), liveController.getLiveBoard)

// ── Tasks: batch board, planning, machine queues, first-off, outsourcing (docs/production-tasks.md) ──
router.get('/work-orders/:id/board', viewer, woId, taskController.board)
router.get('/work-orders/:id/pieces', viewer, woId, taskController.pieces)
router.post('/work-orders/:id/resume', planner, woId, taskController.resumeWorkOrder)
// Every batch with pieces done at the last operation and not in finished goods yet (move them in one place)
router.get('/finished-goods/ready', viewer, validate({ query: z.object({}).passthrough() }), (_req, res, next) => {
  finishedGoodsReady().then(r => success(res, r)).catch(next)
})
router.post('/work-orders/:id/finished-goods', planner, validate({ params: workOrderParams, body: finishedGoodsBody }), taskController.finishedGoods)
// The customer takes pieces back part-way (return challan)
router.get('/work-orders/:id/return-stages', viewer, woId, materialReturn.stages)
router.post('/work-orders/:id/return-to-customer', requirePermission('production.edit', 'dispatch.edit'), validate({ params: workOrderParams, body: returnFromWorkOrderBody }), materialReturn.fromWorkOrder)
router.get('/material-returns', staff, validate({ query: materialReturnsQuery }), materialReturn.list)
// What the pieces cost so far per stage (Send as it is: the rate of our own goods; Bill work done)
router.get('/work-orders/:id/stage-costs', planner, woId, (req, res, next) => {
  if (!canSeeCosts(req.user?.role)) { res.status(403).json({ success: false, message: 'Costs are not shown to your role' }); return }
  stageCosts(req.params.id).then(r => success(res, r)).catch(next)
})
// E-way bill JSON of a challan: the customer's own material going back, or goods to a job worker
router.get('/material-returns/:id/eway-bill', viewer, validate({ params: z.object({ id: z.string().uuid() }) }), einvoiceController.challanEwayJson('return'))
router.get('/job-work/challans/:id/eway-bill', viewer, validate({ params: z.object({ id: z.string().uuid() }) }), einvoiceController.challanEwayJson('jobwork'))
router.get('/material-returns/:id', staff, validate({ params: z.object({ id: z.string().uuid() }) }), materialReturn.get)
router.post('/tasks/:id/assign', planner, task(assignTaskBody), taskController.assign)
router.post('/tasks/:id/split', planner, task(splitTaskBody), taskController.split)
router.post('/tasks/:id/distribute', planner, task(distributeTaskBody), taskController.distribute)
router.post('/job-cards/:id/plan-machines', planner, validate({ params: jobCardParams, body: planMachinesBody }), taskController.planMachines)
router.post('/tasks/:id/move-pieces', planner, task(movePiecesBody), taskController.movePieces)
router.post('/tasks/:id/merge', planner, task(mergeTaskBody), taskController.merge)
router.get('/machine-queues', viewer, validate({ query: machineQueuesQuery }), taskController.machineQueues)
router.post('/machine-queues/reorder', planner, validate({ body: reorderQueueBody }), taskController.reorderQueue)
router.get('/first-off-requests', requirePermission('production.view', 'quality.view'), taskController.firstOffRequests)
router.post('/tasks/:id/first-off/decide', requirePermission('production.edit', 'quality.edit'), task(decideFirstOffBody), taskController.decideFirstOff)
router.post('/tasks/:id/first-off/override', planner, task(overrideFirstOffBody), taskController.overrideFirstOff)
router.post('/tasks/:id/send', planner, task(sendTaskBody), taskController.send)
router.post('/tasks/:id/receive', planner, task(receiveTaskBody), taskController.receive)

router.get('/work-orders', staff, validate({ query: listWorkOrdersQuery }), workOrder.list)
router.get('/work-orders/by-item', staff, validate({ query: listWorkOrdersQuery }), workOrder.byItem)
router.post('/work-orders', planner, validate({ body: createWorkOrderBody }), workOrder.create)
router.get('/work-orders/stock-to-plan', staff, validate({ query: stockToPlanQuery }), workOrder.stockToPlan)
// The batch no. a new batch of this item would get: <customer part code>-<batch count>-<batch size>
router.get('/batch-number/next', staff, validate({ query: z.object({ itemId: z.string().uuid(), qty: z.coerce.number().int().min(1).max(1_000_000) }) }), (req, res, next) => {
  const q = req.query as unknown as { itemId: string; qty: number }
  partCodeOf(db, q.itemId).then(part => peekBatchNumber(part, Number(q.qty))).then(batchNo => success(res, { batchNo })).catch(next)
})
router.get('/work-orders/:id', staff, woId, workOrder.get)
router.put('/work-orders/:id', planner, validate({ params: workOrderParams, body: updateWorkOrderBody }), workOrder.update)
router.get('/work-orders/:id/material', staff, woId, workOrder.material)
router.post('/work-orders/:id/release', planner, woId, workOrder.release)
router.post('/work-orders/:id/cancel', planner, validate({ params: workOrderParams, body: cancelWorkOrderBody }), workOrder.cancel)
router.post('/work-orders/:id/hold', planner, woId, workOrder.hold)
// Changing this batch's route: skip / finish after / restore / add / hold an operation
router.post('/work-orders/:id/operations', planner, validate({ params: workOrderParams, body: addOperationBody }), workOrder.addOperation)
router.post('/work-orders/:id/operations/skip', planner, validate({ params: workOrderParams, body: skipOperationsBody }), workOrder.skipOperations)
router.post('/work-orders/:id/operations/finish-after', planner, validate({ params: workOrderParams, body: finishAfterBody }), workOrder.finishAfter)
router.post('/work-orders/:id/operations/:jobCardId/restore', planner, validate({ params: jobCardParams2 }), workOrder.restoreOperation)
router.post('/work-orders/:id/operations/:jobCardId/hold', planner, validate({ params: jobCardParams2, body: holdOperationBody }), workOrder.holdOperation)
router.post('/work-orders/:id/operations/:jobCardId/release-hold', planner, validate({ params: jobCardParams2 }), workOrder.releaseOperation)
// Production lots: pieces numbered 1…n (serial = lot no. + piece no.). Planners, and operators at the machine.
router.get('/work-orders/:id/lots', staff, woId, lot.list)
router.post('/work-orders/:id/lots', requirePermission('production.edit', 'shopfloor.operate'), validate({ params: workOrderParams, body: createLotBody }), lot.create)
// Actual time per operation vs plan (costs only for roles that may see them)
router.get('/work-orders/:id/time-analysis', staff, woId, workOrder.timeAnalysis)
router.get('/work-orders/:id/job-cards', staff, woId, workOrder.jobCards)
router.get('/work-orders/:id/inspection-sheet', staff, validate({ params: workOrderParams, query: inspectionSheetQuery }), workOrder.inspectionSheet)
router.get('/work-orders/:id/quality-setups', staff, validate({ params: workOrderParams }), workOrder.qualitySetups)

router.get('/job-cards', staff, validate({ query: listJobCardsQuery }), jobCard.list)
router.get('/job-cards/:id', staff, jcId, jobCard.get)
router.put('/job-cards/:id', planner, validate({ params: jobCardParams, body: updateJobCardBody }), jobCard.update)
const assign = validate({ params: jobCardParams, body: assignJobCardBody })
router.put('/job-cards/:id/assign', planner, assign, jobCard.assign)
// The web client (productionApi.assignJobCard) sends POST
router.post('/job-cards/:id/assign', planner, assign, jobCard.assign)
router.post('/job-cards/:id/generate-qr', planner, jcId, jobCard.regenerateQr)

router.get('/scheduling', staff, validate({ query: schedulingQuery }), scheduling.scheduling)
router.get('/capacity', staff, validate({ query: schedulingQuery }), scheduling.capacity)

// Automatic scheduling (autoSchedule.ts): finite-capacity plan by due date, Gantt pins, "can we deliver by X?"
const viewPlan = requirePermission('production.view', 'production.edit')
router.get('/scheduling/plan', staff, viewPlan, validate({ query: z.object({}) }), async (_req, res, next) => {
  try { success(res, await buildSchedule()) } catch (err) { next(err) }
})
router.post('/scheduling/pin', planner, validate({ body: z.object({ jobCardId: uuid, start: optDate }) }), async (req, res, next) => {
  try {
    const jc = await pinOperation(req.body.jobCardId, req.body.start ?? null, req.user?.userId)
    success(res, await buildSchedule(), req.body.start ? `${jc.jcNo} moved — the plan was worked out again` : `${jc.jcNo} unpinned`)
  } catch (err) { next(err) }
})
router.get('/scheduling/can-deliver', staff, viewPlan, validate({
  query: z.object({ itemId: uuid, qty: z.coerce.number().int().min(1).max(1_000_000), by: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-31') }),
}), async (req, res, next) => {
  try {
    const q = req.query as unknown as { itemId: string; qty: number; by: string }
    // "By 27 Nov" = by the end of that day in the company's time zone
    success(res, await canDeliver(q.itemId, q.qty, new Date(companyDayStart(q.by).getTime() + 86_400_000 - 1000)))
  } catch (err) { next(err) }
})

export default router
