import { Router } from 'express'
import { dashboardController } from '../controllers/dashboard.controller'
import { requireAny } from '../middleware/rbac'

const router = Router()

router.get('/management', requireAny('ADMIN', 'MANAGER'), dashboardController.getManagementDashboard)
router.get('/owner', requireAny('ADMIN', 'MANAGER'), dashboardController.getOwnerDashboard)
router.get('/shop-floor', dashboardController.getShopFloorStatus)
router.get('/shopfloor', dashboardController.getShopFloorStatus)
router.get('/machine-status', dashboardController.getShopFloorStatus)
router.get('/oee', dashboardController.getOEEReport)
router.get('/oee/:machineId', dashboardController.getMachineOEE)
router.get('/delivery-risk', requireAny('ADMIN', 'MANAGER'), dashboardController.getDeliveryRisk)
router.get('/order-pipeline', requireAny('ADMIN', 'MANAGER'), dashboardController.getOrderPipeline)
router.get('/maintenance-calendar', dashboardController.getMaintenanceCalendar)

export default router
