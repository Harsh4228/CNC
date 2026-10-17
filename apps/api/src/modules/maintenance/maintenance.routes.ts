import { Router } from 'express'
import { requirePermission, requireInternal } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  ticketParams, pmParams, sparePartParams, machineParams,
  listTicketsQuery, createTicketBody, updateTicketBody, workLogBody, resolveTicketBody,
  listPmQuery, createPmBody, updatePmBody,
  listSparePartsQuery, createSparePartBody, updateSparePartBody, adjustSparePartBody, issueSparePartBody,
  emptyBody,
} from './maintenance.validation'
import { ticketController as ticket } from './controllers/ticket.controller'
import { pmScheduleController as pmSchedule } from './controllers/pmSchedule.controller'
import { sparePartController as sparePart } from './controllers/sparePart.controller'
import { machineController as machine } from './controllers/machine.controller'

const router = Router()

// Internal staff (machine pages, operator issue screen) — not portal customers
const staff = requireInternal
// Anyone on the floor can report a machine problem
const reporter = requirePermission('maintenance.report')
// Maintenance team (a custom role can be given this in Admin → Roles & Permissions)
const maint = requirePermission('maintenance.edit')
// Spare-part stock is also handled by stores
const stock = requirePermission('maintenance.spares_issue')
const stockView = requirePermission('maintenance.spares_view')

const ticketId = validate({ params: ticketParams })
const pmId = validate({ params: pmParams })
const partId = validate({ params: sparePartParams })

router.get('/tickets', staff, validate({ query: listTicketsQuery }), ticket.list)
router.post('/tickets', reporter, validate({ body: createTicketBody }), ticket.create)
router.get('/tickets/:id', staff, ticketId, ticket.get)
router.put('/tickets/:id', maint, validate({ params: ticketParams, body: updateTicketBody }), ticket.update)
router.post('/tickets/:id/start', maint, validate({ params: ticketParams, body: emptyBody }), ticket.start)
router.post('/tickets/:id/work-log', maint, validate({ params: ticketParams, body: workLogBody }), ticket.addWorkLog)
router.post('/tickets/:id/resolve', maint, validate({ params: ticketParams, body: resolveTicketBody }), ticket.resolve)
router.post('/tickets/:id/close', maint, validate({ params: ticketParams, body: emptyBody }), ticket.close)

router.get('/pm-schedules', staff, validate({ query: listPmQuery }), pmSchedule.list)
router.get('/pm-schedules/overdue', staff, pmSchedule.overdue)
router.post('/pm-schedules', maint, validate({ body: createPmBody }), pmSchedule.create)
router.get('/pm-schedules/:id', staff, pmId, pmSchedule.get)
router.put('/pm-schedules/:id', maint, validate({ params: pmParams, body: updatePmBody }), pmSchedule.update)
router.delete('/pm-schedules/:id', maint, pmId, pmSchedule.remove)
router.post('/pm-schedules/:id/complete', maint, validate({ params: pmParams, body: emptyBody }), pmSchedule.complete)

router.get('/spare-parts/low-stock', stockView, sparePart.lowStock)
router.get('/spare-parts', stockView, validate({ query: listSparePartsQuery }), sparePart.list)
router.post('/spare-parts', maint, validate({ body: createSparePartBody }), sparePart.create)
router.get('/spare-parts/:id', stockView, partId, sparePart.get)
router.put('/spare-parts/:id', maint, validate({ params: sparePartParams, body: updateSparePartBody }), sparePart.update)
router.delete('/spare-parts/:id', maint, partId, sparePart.remove)
router.post('/spare-parts/:id/issue', stock, validate({ params: sparePartParams, body: issueSparePartBody }), sparePart.issue)
router.post('/spare-parts/:id/adjust', stock, validate({ params: sparePartParams, body: adjustSparePartBody }), sparePart.adjust)

router.get('/machines/:id/history', staff, validate({ params: machineParams }), machine.getHistory)

export default router
