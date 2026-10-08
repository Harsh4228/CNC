import { Router } from 'express'
import { productionController } from './production.controller'
import { requirePermission, requireInternal } from '@/middleware/rbac'
import { hasPermission } from '@/modules/access/access.service'
import { validate } from '@/middleware/validate'
import { z } from 'zod'
import { optUuid, optText } from '@/utils/validation'
import { success } from '@/utils/response'
import { createLot, listLots, workOrderTimeAnalysis } from '@/modules/shopfloor/pieceTracking.service'
import { canSeeCosts } from '@/utils/visibility'
import {
  workOrderParams, jobCardParams, createWorkOrderBody, updateWorkOrderBody, cancelWorkOrderBody,
  listWorkOrdersQuery, listJobCardsQuery, assignJobCardBody, updateJobCardBody, schedulingQuery,
} from './production.validators'
import { tasksController } from './tasks.controller'
import {
  taskParams, assignTaskBody, splitTaskBody, movePiecesBody, mergeTaskBody, machineQueuesQuery, reorderQueueBody,
  finishedGoodsBody, decideFirstOffBody, overrideFirstOffBody, sendTaskBody, receiveTaskBody,
} from './tasks.validators'

const router = Router()

// Work orders / job cards are looked up across the plant (shopfloor, quality, stores, master pages)
const staff = requireInternal
const planner = requirePermission('production.edit')
const viewer = requirePermission('production.view')

const woId = validate({ params: workOrderParams })
const jcId = validate({ params: jobCardParams })
const task = <T extends z.ZodTypeAny>(body: T) => validate({ params: taskParams, body })

// ── Tasks: work order board, planning, machine queues, first-off, outsourcing (docs/production-tasks.md) ──
router.get('/work-orders/:id/board', viewer, woId, tasksController.board)
router.get('/work-orders/:id/pieces', viewer, woId, tasksController.pieces)
router.post('/work-orders/:id/resume', planner, woId, tasksController.resumeWorkOrder)
router.post('/work-orders/:id/finished-goods', planner, validate({ params: workOrderParams, body: finishedGoodsBody }), tasksController.finishedGoods)
router.post('/tasks/:id/assign', planner, task(assignTaskBody), tasksController.assign)
router.post('/tasks/:id/split', planner, task(splitTaskBody), tasksController.split)
router.post('/tasks/:id/move-pieces', planner, task(movePiecesBody), tasksController.movePieces)
router.post('/tasks/:id/merge', planner, task(mergeTaskBody), tasksController.merge)
router.get('/machine-queues', viewer, validate({ query: machineQueuesQuery }), tasksController.machineQueues)
router.post('/machine-queues/reorder', planner, validate({ body: reorderQueueBody }), tasksController.reorderQueue)
router.get('/first-off-requests', requirePermission('production.view', 'quality.view'), tasksController.firstOffRequests)
router.post('/tasks/:id/first-off/decide', requirePermission('production.edit', 'quality.edit'), task(decideFirstOffBody), tasksController.decideFirstOff)
router.post('/tasks/:id/first-off/override', planner, task(overrideFirstOffBody), tasksController.overrideFirstOff)
router.post('/tasks/:id/send', planner, task(sendTaskBody), tasksController.send)
router.post('/tasks/:id/receive', planner, task(receiveTaskBody), tasksController.receive)

router.get('/work-orders', staff, validate({ query: listWorkOrdersQuery }), productionController.listWorkOrders)
router.post('/work-orders', planner, validate({ body: createWorkOrderBody }), productionController.createWorkOrder)
router.get('/work-orders/:id', staff, woId, productionController.getWorkOrder)
router.put('/work-orders/:id', planner, validate({ params: workOrderParams, body: updateWorkOrderBody }), productionController.updateWorkOrder)
router.post('/work-orders/:id/release', planner, woId, productionController.releaseWorkOrder)
router.post('/work-orders/:id/cancel', planner, validate({ params: workOrderParams, body: cancelWorkOrderBody }), productionController.cancelWorkOrder)
router.post('/work-orders/:id/hold', planner, woId, productionController.holdWorkOrder)
// Production lots: pieces numbered 1…n (serial = lot no. + piece no.). Planners, and operators at the machine.
const createLotBody = z.object({
  qty: z.coerce.number().int().min(1).max(5000),
  materialLotId: optUuid.optional(),
  notes: optText(1000).optional(),
  /** More pieces than the work order (planners only) */
  allowExcess: z.boolean().optional(),
})
router.get('/work-orders/:id/lots', staff, woId, async (req, res, next) => {
  try { success(res, await listLots(req.params.id)) } catch (err) { next(err) }
})
router.post('/work-orders/:id/lots', requirePermission('production.edit', 'shopfloor.operate'), validate({ params: workOrderParams, body: createLotBody }), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof createLotBody>
    const allowExcess = !!body.allowExcess && hasPermission(req.user?.role, 'production.edit')
    success(res, await createLot(req.params.id, { ...body, allowExcess }, req.user?.userId ?? null), 'Lot created', 201)
  } catch (err) { next(err) }
})
// Actual time per operation vs plan (costs only for roles that may see them)
router.get('/work-orders/:id/time-analysis', staff, woId, async (req, res, next) => {
  try {
    const analysis = await workOrderTimeAnalysis(req.params.id)
    if (!canSeeCosts(req.user?.role)) {
      analysis.operations = analysis.operations.map((o) => {
        const { ratePerHour: _r, actualCost: _a, actualCostPerPiece: _ap, plannedCostPerPiece: _pp, ...rest } = o as Record<string, unknown>
        return rest as typeof o
      })
    }
    success(res, analysis)
  } catch (err) { next(err) }
})
router.get('/work-orders/:id/job-cards', staff, woId, productionController.getWorkOrderJobCards)

router.get('/job-cards', staff, validate({ query: listJobCardsQuery }), productionController.listJobCards)
router.get('/job-cards/:id', staff, jcId, productionController.getJobCard)
router.put('/job-cards/:id', planner, validate({ params: jobCardParams, body: updateJobCardBody }), productionController.updateJobCard)
const assign = validate({ params: jobCardParams, body: assignJobCardBody })
router.put('/job-cards/:id/assign', planner, assign, productionController.assignJobCard)
// The web client (productionApi.assignJobCard) sends POST
router.post('/job-cards/:id/assign', planner, assign, productionController.assignJobCard)
router.post('/job-cards/:id/generate-qr', planner, jcId, productionController.regenerateQr)

router.get('/scheduling', staff, validate({ query: schedulingQuery }), productionController.getScheduling)
router.get('/capacity', staff, validate({ query: schedulingQuery }), productionController.getMachineCapacity)

export default router
