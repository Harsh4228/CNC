import { Router } from 'express'
import { maintenanceController } from './maintenance.controller'
import { requireAny } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  ticketParams, pmParams, sparePartParams, machineParams,
  listTicketsQuery, createTicketBody, updateTicketBody, workLogBody, resolveTicketBody,
  listPmQuery, createPmBody, updatePmBody,
  listSparePartsQuery, createSparePartBody, updateSparePartBody, adjustSparePartBody, issueSparePartBody,
  emptyBody,
} from './maintenance.validators'

const router = Router()

// Internal staff (machine pages, operator issue screen) — not portal customers
const staff = requireAny('ADMIN', 'MANAGER', 'OPERATOR', 'QUALITY', 'STORE_KEEPER', 'FINANCE', 'HR', 'SAFETY')
// Anyone on the floor can report a machine problem
const reporter = requireAny('ADMIN', 'MANAGER', 'OPERATOR', 'QUALITY', 'SAFETY')
// Maintenance team (no dedicated role exists yet — supervisors run it)
const maint = requireAny('ADMIN', 'MANAGER')
// Spare-part stock is also handled by stores
const stock = requireAny('ADMIN', 'MANAGER', 'STORE_KEEPER')
const stockView = requireAny('ADMIN', 'MANAGER', 'STORE_KEEPER', 'FINANCE')

const ticketId = validate({ params: ticketParams })
const pmId = validate({ params: pmParams })
const partId = validate({ params: sparePartParams })

router.get('/tickets', staff, validate({ query: listTicketsQuery }), maintenanceController.listTickets)
router.post('/tickets', reporter, validate({ body: createTicketBody }), maintenanceController.createTicket)
router.get('/tickets/:id', staff, ticketId, maintenanceController.getTicket)
router.put('/tickets/:id', maint, validate({ params: ticketParams, body: updateTicketBody }), maintenanceController.updateTicket)
router.post('/tickets/:id/start', maint, validate({ params: ticketParams, body: emptyBody }), maintenanceController.startTicket)
router.post('/tickets/:id/work-log', maint, validate({ params: ticketParams, body: workLogBody }), maintenanceController.addWorkLog)
router.post('/tickets/:id/resolve', maint, validate({ params: ticketParams, body: resolveTicketBody }), maintenanceController.resolveTicket)
router.post('/tickets/:id/close', maint, validate({ params: ticketParams, body: emptyBody }), maintenanceController.closeTicket)

router.get('/pm-schedules', staff, validate({ query: listPmQuery }), maintenanceController.listPmSchedules)
router.get('/pm-schedules/overdue', staff, maintenanceController.getOverduePmSchedules)
router.post('/pm-schedules', maint, validate({ body: createPmBody }), maintenanceController.createPmSchedule)
router.get('/pm-schedules/:id', staff, pmId, maintenanceController.getPmSchedule)
router.put('/pm-schedules/:id', maint, validate({ params: pmParams, body: updatePmBody }), maintenanceController.updatePmSchedule)
router.delete('/pm-schedules/:id', maint, pmId, maintenanceController.deletePmSchedule)
router.post('/pm-schedules/:id/complete', maint, validate({ params: pmParams, body: emptyBody }), maintenanceController.completePm)

router.get('/spare-parts/low-stock', stockView, maintenanceController.getLowStockSpareParts)
router.get('/spare-parts', stockView, validate({ query: listSparePartsQuery }), maintenanceController.listSpareParts)
router.post('/spare-parts', maint, validate({ body: createSparePartBody }), maintenanceController.createSparePart)
router.get('/spare-parts/:id', stockView, partId, maintenanceController.getSparePart)
router.put('/spare-parts/:id', maint, validate({ params: sparePartParams, body: updateSparePartBody }), maintenanceController.updateSparePart)
router.delete('/spare-parts/:id', maint, partId, maintenanceController.deleteSparePart)
router.post('/spare-parts/:id/issue', stock, validate({ params: sparePartParams, body: issueSparePartBody }), maintenanceController.issueSparePart)
router.post('/spare-parts/:id/adjust', stock, validate({ params: sparePartParams, body: adjustSparePartBody }), maintenanceController.adjustSparePartQty)

router.get('/machines/:id/history', staff, validate({ params: machineParams }), maintenanceController.getMachineHistory)

export default router
