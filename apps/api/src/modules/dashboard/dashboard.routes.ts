import { Router } from 'express'
import { dashboardController } from './dashboard.controller'
import { requireAny, requireInternal } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  emptyQuery, oeeReportQuery, machineOeeParams, machineOeeQuery, orderPipelineQuery,
} from './dashboard.validators'

const router = Router()

// Same roles the web app routes to /dashboard. Money KPIs are stripped for non-COST_ROLES in the service.
const DASHBOARD_ROLES = ['ADMIN', 'MANAGER', 'FINANCE', 'HR', 'SAFETY'] as const

router.get('/management', requireAny(...DASHBOARD_ROLES), validate({ query: emptyQuery }), dashboardController.getManagementDashboard)
router.get('/owner', requireAny('ADMIN', 'MANAGER'), validate({ query: emptyQuery }), dashboardController.getOwnerDashboard)
router.get('/shop-floor', requireInternal, validate({ query: emptyQuery }), dashboardController.getShopFloorStatus)
router.get('/shopfloor', requireInternal, validate({ query: emptyQuery }), dashboardController.getShopFloorStatus)
router.get('/machine-status', requireInternal, validate({ query: emptyQuery }), dashboardController.getShopFloorStatus)
router.get('/oee', requireInternal, validate({ query: oeeReportQuery }), dashboardController.getOEEReport)
router.get('/oee/:machineId', requireInternal, validate({ params: machineOeeParams, query: machineOeeQuery }), dashboardController.getMachineOEE)
router.get('/delivery-risk', requireAny(...DASHBOARD_ROLES), validate({ query: emptyQuery }), dashboardController.getDeliveryRisk)
router.get('/order-pipeline', requireAny('ADMIN', 'MANAGER'), validate({ query: orderPipelineQuery }), dashboardController.getOrderPipeline)
router.get('/maintenance-calendar', requireInternal, validate({ query: emptyQuery }), dashboardController.getMaintenanceCalendar)

export default router
