import { Router } from 'express'
import { productionController } from './production.controller'
import { requireAny } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  workOrderParams, jobCardParams, createWorkOrderBody, updateWorkOrderBody, cancelWorkOrderBody,
  listWorkOrdersQuery, listJobCardsQuery, assignJobCardBody, updateJobCardBody, schedulingQuery,
} from './production.validators'

const router = Router()

// Work orders / job cards are looked up across the plant (shopfloor, quality, stores, master pages)
const staff = requireAny('ADMIN', 'MANAGER', 'OPERATOR', 'QUALITY', 'STORE_KEEPER', 'FINANCE', 'HR', 'SAFETY')
const planner = requireAny('ADMIN', 'MANAGER')

const woId = validate({ params: workOrderParams })
const jcId = validate({ params: jobCardParams })

router.get('/work-orders', staff, validate({ query: listWorkOrdersQuery }), productionController.listWorkOrders)
router.post('/work-orders', planner, validate({ body: createWorkOrderBody }), productionController.createWorkOrder)
router.get('/work-orders/:id', staff, woId, productionController.getWorkOrder)
router.put('/work-orders/:id', planner, validate({ params: workOrderParams, body: updateWorkOrderBody }), productionController.updateWorkOrder)
router.post('/work-orders/:id/release', planner, woId, productionController.releaseWorkOrder)
router.post('/work-orders/:id/cancel', planner, validate({ params: workOrderParams, body: cancelWorkOrderBody }), productionController.cancelWorkOrder)
router.post('/work-orders/:id/hold', planner, woId, productionController.holdWorkOrder)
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
