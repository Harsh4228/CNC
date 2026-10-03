import { Router } from 'express'
import { dashboardController } from './dashboard.controller'
import { requirePermission, requireInternal } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  emptyQuery, oeeReportQuery, machineOeeParams, machineOeeQuery, orderPipelineQuery,
} from './dashboard.validators'

const router = Router()

// Money KPIs are stripped in the service unless the role holds costing.view
const management = requirePermission('dashboard.view')
const owner = requirePermission('dashboard.owner')

router.get('/management', management, validate({ query: emptyQuery }), dashboardController.getManagementDashboard)
router.get('/owner', owner, validate({ query: emptyQuery }), dashboardController.getOwnerDashboard)
router.get('/shop-floor', requireInternal, validate({ query: emptyQuery }), dashboardController.getShopFloorStatus)
router.get('/shopfloor', requireInternal, validate({ query: emptyQuery }), dashboardController.getShopFloorStatus)
router.get('/machine-status', requireInternal, validate({ query: emptyQuery }), dashboardController.getShopFloorStatus)
router.get('/oee', requireInternal, validate({ query: oeeReportQuery }), dashboardController.getOEEReport)
router.get('/oee/:machineId', requireInternal, validate({ params: machineOeeParams, query: machineOeeQuery }), dashboardController.getMachineOEE)
router.get('/delivery-risk', management, validate({ query: emptyQuery }), dashboardController.getDeliveryRisk)
router.get('/order-pipeline', owner, validate({ query: orderPipelineQuery }), dashboardController.getOrderPipeline)
router.get('/maintenance-calendar', requireInternal, validate({ query: emptyQuery }), dashboardController.getMaintenanceCalendar)

export default router
