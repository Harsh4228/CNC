import { Router } from 'express'
import { requirePermission, requireInternal } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  emptyQuery, oeeReportQuery, machineOeeParams, machineOeeQuery, orderPipelineQuery,
} from './dashboard.validation'
import { managementController } from './controllers/management.controller'
import { ownerController } from './controllers/owner.controller'
import { shopFloorController as shopFloor } from './controllers/shopFloor.controller'
import { oeeController as oee } from './controllers/oee.controller'
import { maintenanceController as maintenance } from './controllers/maintenance.controller'

const router = Router()

// Money KPIs are stripped in the controller unless the role holds costing.view
const management = requirePermission('dashboard.view')
const owner = requirePermission('dashboard.owner')

router.get('/management', management, validate({ query: emptyQuery }), managementController.get)
router.get('/owner', owner, validate({ query: emptyQuery }), ownerController.get)
router.get('/shop-floor', requireInternal, validate({ query: emptyQuery }), shopFloor.status)
router.get('/shopfloor', requireInternal, validate({ query: emptyQuery }), shopFloor.status)
router.get('/machine-status', requireInternal, validate({ query: emptyQuery }), shopFloor.status)
router.get('/oee', requireInternal, validate({ query: oeeReportQuery }), oee.report)
router.get('/oee/:machineId', requireInternal, validate({ params: machineOeeParams, query: machineOeeQuery }), oee.machine)
router.get('/delivery-risk', management, validate({ query: emptyQuery }), managementController.deliveryRisk)
router.get('/order-pipeline', owner, validate({ query: orderPipelineQuery }), ownerController.orderPipeline)
router.get('/maintenance-calendar', requireInternal, validate({ query: emptyQuery }), maintenance.calendar)

export default router
