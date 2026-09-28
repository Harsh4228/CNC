import { Router } from 'express'
import { requireRole, requireAny } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { COST_ROLES } from '@/utils/visibility'
import * as v from './master.validation'
import { customerController as customer } from './controllers/customer.controller'
import { vendorController as vendor } from './controllers/vendor.controller'
import { employeeController as employee } from './controllers/employee.controller'
import { machineController as machine } from './controllers/machine.controller'
import { itemController as item } from './controllers/item.controller'
import { routingController as routing } from './controllers/routing.controller'
import { operationController as operation } from './controllers/operation.controller'
import { costHeadController as costHead } from './controllers/costHead.controller'
import { machineTypeRateController as machineTypeRate } from './controllers/machineTypeRate.controller'
import { materialController as material } from './controllers/material.controller'
import { toolController as tool } from './controllers/tool.controller'
import { gaugeController as gauge } from './controllers/gauge.controller'
import { shiftController as shift } from './controllers/shift.controller'
import { rejectReasonController as rejectReason } from './controllers/rejectReason.controller'

const router = Router()

const costRoles = requireAny(...COST_ROLES)
const byId = validate({ params: v.idParams })
const list = validate({ query: v.listQuery })
const noBody = validate({ params: v.idParams, body: v.emptyObject })

// CUSTOMERS
router.get('/customers', list, customer.list)
router.get('/customers/:id', byId, customer.get)
router.post('/customers', requireAny('ADMIN', 'MANAGER'), validate({ body: v.createCustomerSchema }), customer.create)
router.put('/customers/:id', requireAny('ADMIN', 'MANAGER'), validate({ params: v.idParams, body: v.updateCustomerSchema }), customer.update)
router.delete('/customers/:id', requireRole('ADMIN'), byId, customer.remove)
router.get('/customers/:id/summary', byId, customer.getSummary)
router.get('/customers/:id/orders', byId, customer.getOrders)
router.get('/customers/:id/complaints', byId, customer.getComplaints)
router.get('/customers/:id/payments', byId, customer.getPayments)
router.get('/customers/:id/items', byId, customer.getItems)
router.get('/customers/:id/quotations', byId, customer.getQuotations)
router.get('/customers/:id/dispatch-notes', byId, customer.getDispatchNotes)
router.get('/customers/:id/active-production', byId, customer.getActiveProduction)

// VENDORS
router.get('/vendors', list, vendor.list)
router.get('/vendors/:id', byId, vendor.get)
router.post('/vendors', requireAny('ADMIN', 'MANAGER'), validate({ body: v.createVendorSchema }), vendor.create)
router.put('/vendors/:id', requireAny('ADMIN', 'MANAGER'), validate({ params: v.idParams, body: v.updateVendorSchema }), vendor.update)
router.delete('/vendors/:id', requireRole('ADMIN'), byId, vendor.remove)
router.get('/vendors/:id/summary', byId, vendor.getSummary)
router.get('/vendors/:id/purchase-orders', byId, vendor.getPurchaseOrders)
router.get('/vendors/:id/grns', byId, vendor.getGRNs)

// EMPLOYEES
router.get('/employees', list, employee.list)
router.get('/employees/:id', byId, employee.get)
router.post('/employees', requireAny('ADMIN', 'MANAGER', 'HR'), validate({ body: v.createEmployeeSchema }), employee.create)
router.put('/employees/:id', requireAny('ADMIN', 'MANAGER', 'HR'), validate({ params: v.idParams, body: v.updateEmployeeSchema }), employee.update)
router.delete('/employees/:id', requireRole('ADMIN'), byId, employee.remove)
router.post('/employees/:id/deactivate', requireAny('ADMIN', 'MANAGER', 'HR'), noBody, employee.remove)
router.get('/employees/:id/certifications', byId, employee.getCertifications)
router.post('/employees/:id/certifications', requireAny('ADMIN', 'MANAGER', 'HR'), validate({ params: v.idParams, body: v.createCertificationSchema }), employee.createCertification)
router.delete('/employees/:id/certifications/:certId', requireAny('ADMIN', 'MANAGER', 'HR'), validate({ params: v.certParams }), employee.removeCertification)
router.get('/employees/:id/productivity', byId, employee.getProductivity)

// MACHINES — reads open to all roles (machine pickers); cost fields are redacted per role
router.get('/machines', list, machine.list)
router.post('/machines/calculate-rate', costRoles, validate({ body: v.calculateMachineRateSchema }), machine.calculateRate)
router.get('/machines/:id', byId, machine.get)
router.post('/machines', requireAny('ADMIN', 'MANAGER'), validate({ body: v.createMachineSchema }), machine.create)
router.put('/machines/:id', requireAny('ADMIN', 'MANAGER'), validate({ params: v.idParams, body: v.updateMachineSchema }), machine.update)
router.delete('/machines/:id', requireRole('ADMIN'), byId, machine.remove)
router.get('/machines/:id/pm-schedules', byId, machine.getPmSchedules)
router.post('/machines/:id/pm-schedules', requireAny('ADMIN', 'MANAGER'), validate({ params: v.idParams, body: v.createPmScheduleSchema }), machine.createPmSchedule)
router.get('/machines/:id/history', byId, machine.getHistory)
router.get('/machines/:id/oee', byId, machine.getOEE)

// ITEMS
router.get('/items', list, item.list)
router.get('/items/:id', byId, item.get)
router.post('/items', requireAny('ADMIN', 'MANAGER'), validate({ body: v.createItemSchema }), item.create)
router.put('/items/:id', requireAny('ADMIN', 'MANAGER'), validate({ params: v.idParams, body: v.updateItemSchema }), item.update)
router.delete('/items/:id', requireRole('ADMIN'), byId, item.remove)
router.get('/items/:id/routing', byId, item.getRouting)
router.post('/items/:id/routing', requireAny('ADMIN', 'MANAGER'), validate({ params: v.idParams, body: v.createItemRoutingSchema }), item.createRouting)
router.get('/items/:id/bom', byId, item.getBom)
router.post('/items/:id/bom', requireAny('ADMIN', 'MANAGER'), validate({ params: v.idParams, body: v.upsertItemBomSchema }), item.upsertBom)
router.get('/items/:id/production-analytics', byId, item.getProductionAnalytics)

// COST HEADS — cost data: COST_ROLES only, including reads
// MACHINE TYPE RATES — quoting rate per machine type (average of its machines, or fixed). Cost data.
router.get('/machine-type-rates', costRoles, validate({ query: v.emptyObject }), machineTypeRate.list)
router.put('/machine-type-rates/:machineType', requireAny('ADMIN', 'MANAGER'), validate({ params: v.machineTypeParams, body: v.setMachineTypeRateSchema }), machineTypeRate.set)

router.get('/cost-heads', costRoles, list, costHead.list)
router.post('/cost-heads', requireAny('ADMIN', 'MANAGER'), validate({ body: v.createCostHeadSchema }), costHead.create)
router.put('/cost-heads/:id', requireAny('ADMIN', 'MANAGER'), validate({ params: v.idParams, body: v.updateCostHeadSchema }), costHead.update)
router.delete('/cost-heads/:id', requireRole('ADMIN'), byId, costHead.remove)

// OPERATIONS
router.get('/operations', list, operation.list)
router.post('/operations', requireAny('ADMIN', 'MANAGER'), validate({ body: v.createOperationSchema }), operation.create)
router.put('/operations/:id', requireAny('ADMIN', 'MANAGER'), validate({ params: v.idParams, body: v.updateOperationSchema }), operation.update)
router.delete('/operations/:id', requireRole('ADMIN'), byId, operation.remove)

// ROUTINGS
router.get('/routings', validate({ query: v.routingListQuery }), routing.list)
router.get('/routings/:id', byId, routing.get)
router.get('/routings/:id/dimensions', byId, routing.getDimensions)
router.put('/routings/:id/operations', requireAny('ADMIN', 'MANAGER'), validate({ params: v.idParams, body: v.updateRoutingOperationsSchema }), routing.updateOperations)
router.post('/routings/:id/approve', requireAny('ADMIN', 'MANAGER'), noBody, routing.approve)
router.post('/routings/:id/mark-reviewed', requireAny('ADMIN', 'MANAGER'), noBody, routing.markReviewed)
router.post('/routings/:id/activate', requireAny('ADMIN', 'MANAGER'), noBody, routing.activate)

// MATERIALS
router.get('/materials', list, material.list)
router.post('/materials', requireAny('ADMIN', 'MANAGER', 'STORE_KEEPER'), validate({ body: v.createMaterialSchema }), material.create)
router.put('/materials/:id', requireAny('ADMIN', 'MANAGER', 'STORE_KEEPER'), validate({ params: v.idParams, body: v.updateMaterialSchema }), material.update)
router.delete('/materials/:id', requireRole('ADMIN'), byId, material.remove)

// TOOLS
router.get('/tools', list, tool.list)
router.post('/tools', requireAny('ADMIN', 'MANAGER'), validate({ body: v.createToolSchema }), tool.create)
router.put('/tools/:id', requireAny('ADMIN', 'MANAGER'), validate({ params: v.idParams, body: v.updateToolSchema }), tool.update)
router.delete('/tools/:id', requireRole('ADMIN'), byId, tool.remove)

// GAUGES
router.get('/gauges', list, gauge.list)
router.post('/gauges', requireAny('ADMIN', 'MANAGER', 'QUALITY'), validate({ body: v.createGaugeSchema }), gauge.create)
router.put('/gauges/:id', requireAny('ADMIN', 'MANAGER', 'QUALITY'), validate({ params: v.idParams, body: v.updateGaugeSchema }), gauge.update)
router.delete('/gauges/:id', requireRole('ADMIN'), byId, gauge.remove)

// SHIFTS
router.get('/shifts', validate({ query: v.emptyObject }), shift.list)
router.post('/shifts', requireAny('ADMIN', 'MANAGER', 'HR'), validate({ body: v.createShiftSchema }), shift.create)
router.put('/shifts/:id', requireAny('ADMIN', 'MANAGER', 'HR'), validate({ params: v.idParams, body: v.updateShiftSchema }), shift.update)

// REJECT REASONS
router.get('/reject-reasons', validate({ query: v.emptyObject }), rejectReason.list)
router.post('/reject-reasons', requireAny('ADMIN', 'MANAGER', 'QUALITY'), validate({ body: v.createRejectReasonSchema }), rejectReason.create)

export default router
