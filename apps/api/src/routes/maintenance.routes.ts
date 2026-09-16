import { Router } from 'express'
import { maintenanceController } from '../controllers/maintenance.controller'
import { requireAny } from '../middleware/rbac'

const router = Router()

router.get('/tickets', maintenanceController.listTickets)
router.post('/tickets', maintenanceController.createTicket)
router.get('/tickets/:id', maintenanceController.getTicket)
router.put('/tickets/:id', maintenanceController.updateTicket)
router.post('/tickets/:id/start', maintenanceController.startTicket)
router.post('/tickets/:id/work-log', maintenanceController.addWorkLog)
router.post('/tickets/:id/resolve', requireAny('ADMIN', 'MANAGER'), maintenanceController.resolveTicket)
router.post('/tickets/:id/close', requireAny('ADMIN', 'MANAGER'), maintenanceController.closeTicket)

router.get('/pm-schedules', maintenanceController.listPmSchedules)
router.get('/pm-schedules/overdue', maintenanceController.getOverduePmSchedules)
router.post('/pm-schedules', requireAny('ADMIN', 'MANAGER'), maintenanceController.createPmSchedule)
router.get('/pm-schedules/:id', maintenanceController.getPmSchedule)
router.put('/pm-schedules/:id', requireAny('ADMIN', 'MANAGER'), maintenanceController.updatePmSchedule)
router.delete('/pm-schedules/:id', requireAny('ADMIN', 'MANAGER'), maintenanceController.deletePmSchedule)
router.post('/pm-schedules/:id/complete', maintenanceController.completePm)

router.get('/spare-parts/low-stock', maintenanceController.getLowStockSpareParts)
router.get('/spare-parts', maintenanceController.listSpareParts)
router.post('/spare-parts', requireAny('ADMIN', 'MANAGER'), maintenanceController.createSparePart)
router.get('/spare-parts/:id', maintenanceController.getSparePart)
router.put('/spare-parts/:id', requireAny('ADMIN', 'MANAGER'), maintenanceController.updateSparePart)
router.delete('/spare-parts/:id', requireAny('ADMIN', 'MANAGER'), maintenanceController.deleteSparePart)
router.post('/spare-parts/:id/issue', maintenanceController.issueSparePart)
router.post('/spare-parts/:id/adjust', maintenanceController.adjustSparePartQty)

router.get('/machines/:id/history', maintenanceController.getMachineHistory)

export default router
