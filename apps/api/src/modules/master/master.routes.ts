import { Router } from 'express'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { setMachineRates } from './machineRates'
import { z } from 'zod'
import { requirePermission, requireInternal } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { revertReasonSchema, tabletPinSchema } from '@/utils/validation'
import * as v from './master.validation'
import { pieceCostController } from '@/modules/sales/controllers/pieceCost.controller'
import { pieceCostQuery } from '@/modules/sales/sales.validation'
import { customerController as customer } from './controllers/customer.controller'
import { vendorController as vendor } from './controllers/vendor.controller'
import { employeeController as employee } from './controllers/employee.controller'
import { machineController as machine } from './controllers/machine.controller'
import { itemController as item } from './controllers/item.controller'
import { itemManufacturingController as itemManufacturing } from './itemManufacturing'
import { routingController as routing } from './controllers/routing.controller'
import { operationController as operation } from './controllers/operation.controller'
import { costHeadController as costHead } from './controllers/costHead.controller'
import { machineTypeRateController as machineTypeRate } from './controllers/machineTypeRate.controller'
import { machineTypeController as machineType } from './machineTypes'
import { materialController as material } from './controllers/material.controller'
import { toolController as tool } from './controllers/tool.controller'
import { gaugeController as gauge } from './controllers/gauge.controller'
import { shiftController as shift } from './controllers/shift.controller'
import { rejectReasonController as rejectReason } from './controllers/rejectReason.controller'
import { itemDocumentController as itemDocument } from './controllers/itemDocument.controller'
import { cuttingInsertsController as cuttingInsert } from './controllers/cuttingInserts.controller'
import { uploadFile } from '@/middleware/upload'
import { recordPhotoController as recordPhoto, photoParams, photoIdParams, requirePhotoEdit } from './recordPhotos'
import { routingFilesController as routingFiles } from './routingFiles'
import { setStepOutside, outsideParams, outsideBody } from './routingOutside'
import { outsideWorkController as outsideWork, rateParams, stepParams, rateBody, woParams, decideParams, decideBody } from './outsideWork'
import { requirePasswordConfirmation } from '@/middleware/confirmPassword'
import { masterImportController } from './controllers/masterImport.controller'
import { MASTER_KEYS, MASTER_SPECS } from './masterImportSpecs'

const router = Router()

// Changes need the entity's permission (Admin → Roles & Permissions); lists stay open to all staff
const byId = validate({ params: v.idParams })
const list = validate({ query: v.listQuery })
const noBody = validate({ params: v.idParams, body: v.emptyObject })

// EXCEL IMPORT of every master (before the /:id routes): template + check / import, with the master's create permission
for (const key of MASTER_KEYS) {
  const perm = requirePermission(MASTER_SPECS[key].permission)
  const ctl = masterImportController(key)
  router.get(`/${key}/import-template.xlsx`, perm, validate({ query: v.emptyObject }), ctl.template)
  router.post(`/${key}/import`, perm, ...uploadFile, validate({ query: v.masterImportQuery, body: v.emptyObject }), ctl.import)
}

// CUSTOMERS — the same records as /vendors (one table): the sales screens' view of a vendor
router.get('/customers', list, customer.list)
router.get('/customers/:id', byId, customer.get)
router.post('/customers', requirePermission('vendors.edit'), validate({ body: v.createCustomerSchema }), customer.create)
router.put('/customers/:id', requirePermission('vendors.edit'), validate({ params: v.idParams, body: v.updateCustomerSchema }), customer.update)
router.delete('/customers/:id', requirePermission('vendors.delete'), requirePasswordConfirmation, byId, customer.remove)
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
router.post('/vendors', requirePermission('vendors.edit'), validate({ body: v.createVendorSchema }), vendor.create)
router.put('/vendors/:id', requirePermission('vendors.edit'), validate({ params: v.idParams, body: v.updateVendorSchema }), vendor.update)
router.delete('/vendors/:id', requirePermission('vendors.delete'), requirePasswordConfirmation, byId, vendor.remove)
router.get('/vendors/:id/summary', byId, vendor.getSummary)
router.get('/vendors/:id/purchase-orders', byId, vendor.getPurchaseOrders)
router.get('/vendors/:id/grns', byId, vendor.getGRNs)

// EMPLOYEES
// Employees: read-only lookup for pickers on other screens — adding / editing employees and logins is in HR (/hr/employees)
router.get('/employees', validate({ query: v.employeeListQuery }), employee.list)
router.get('/employees/:id', byId, employee.get)

// MACHINES — reads open to all roles (machine pickers); cost fields are redacted per role
// PHOTOS of tools, cutting inserts and vendors — several each, one main (record_photos)
router.get('/photos/:entity/:id', validate({ params: photoParams, query: v.emptyObject }), recordPhoto.list)
router.post('/photos/:entity/:id', validate({ params: photoParams }), requirePhotoEdit, ...uploadFile, validate({ params: photoParams, body: v.emptyObject }), recordPhoto.add)
router.put('/photos/:entity/:id/:photoId/main', validate({ params: photoIdParams, body: v.emptyObject }), requirePhotoEdit, recordPhoto.setMain)
router.delete('/photos/:entity/:id/:photoId', validate({ params: photoIdParams }), requirePhotoEdit, recordPhoto.remove)

// MACHINE TYPES — the company's own list; lists open to all staff, changes need machines.edit
router.get('/machine-types', validate({ query: v.emptyObject }), machineType.list)
router.post('/machine-types', requirePermission('machines.edit'), validate({ body: v.createMachineTypeSchema }), machineType.create)
router.delete('/machine-types/:code', requirePermission('machines.edit'), validate({ params: v.machineTypeCodeParams }), machineType.remove)

router.get('/machines', list, machine.list)
router.post('/machines/calculate-rate', requirePermission('costing.view'), validate({ body: v.calculateMachineRateSchema }), machine.calculateRate)
router.get('/machines/:id', byId, machine.get)
router.post('/machines/:id/tablet-pin', requirePermission('machines.edit'), validate({ params: v.idParams, body: tabletPinSchema }), machine.setTabletPin)
router.post('/machines', requirePermission('machines.edit'), validate({ body: v.createMachineSchema }), machine.create)
router.put('/machines/:id', requirePermission('machines.edit'), validate({ params: v.idParams, body: v.updateMachineSchema }), machine.update)
router.delete('/machines/:id', requirePermission('machines.delete'), requirePasswordConfirmation, byId, machine.remove)
router.get('/machines/:id/pm-schedules', byId, machine.getPmSchedules)
router.post('/machines/:id/pm-schedules', requirePermission('machines.edit'), validate({ params: v.idParams, body: v.createPmScheduleSchema }), machine.createPmSchedule)
router.get('/machines/:id/history', byId, machine.getHistory)
router.get('/machines/:id/oee', byId, machine.getOEE)

// ITEMS
router.get('/items', list, item.list)
// Before /items/:id (otherwise 'duplicates' would be read as an id)
router.get('/items/duplicates', validate({ query: v.itemDuplicatesQuery }), item.duplicates)
// The part code a new item will get (read only): shown filled in on the new item form
router.get('/items/next-code', requirePermission('items.edit'), validate({ query: z.object({ type: z.enum(['IN_HOUSE', 'JOB_WORK']) }) }), item.nextCode)
router.get('/items/:id', byId, item.get)
router.post('/items', requirePermission('items.edit'), validate({ body: v.createItemSchema }), item.create)
router.put('/items/:id', requirePermission('items.edit'), validate({ params: v.idParams, body: v.updateItemSchema }), item.update)
router.delete('/items/:id', requirePermission('items.delete'), requirePasswordConfirmation, byId, item.remove)
router.get('/items/:id/routing', byId, item.getRouting)
// "Make it": the process strip, steps and warnings of the item (read only)
router.get('/items/:id/manufacturing', requireInternal, validate({ params: v.idParams, query: v.emptyObject }), itemManufacturing.get)
// Other documents of the item (not drawings): name + file
router.get('/items/:id/documents', byId, itemDocument.list)
router.post('/items/:id/documents', requirePermission('items.edit'), ...uploadFile, validate({ params: v.idParams, body: v.itemDocumentSchema }), itemDocument.create)
router.delete('/items/:id/documents/:docId', requirePermission('items.edit'), validate({ params: v.itemDocParams }), itemDocument.remove)
router.put('/items/:id/documents/:docId/main', requirePermission('items.edit'), validate({ params: v.itemDocParams, body: v.emptyObject }), itemDocument.setMain)
// Piece cost from the routing (machine time × rate, material, tooling, outsourcing) + suggested price
router.get('/items/:id/cost', requirePermission('costing.view'), validate({ params: v.idParams, query: pieceCostQuery }), pieceCostController.pieceCost)
router.post('/items/:id/release', requirePermission('items.edit'), noBody, item.release)
// Reverting a release / approval is Admin-only and needs a reason (kept in the audit log)
router.post('/items/:id/unrelease', requirePermission('items.revert'), validate({ params: v.idParams, body: revertReasonSchema }), item.unrelease)
router.get('/items/:id/bom', byId, item.getBom)
router.post('/items/:id/bom', requirePermission('items.edit'), validate({ params: v.idParams, body: v.upsertItemBomSchema }), item.upsertBom)
router.get('/items/:id/production-analytics', byId, item.getProductionAnalytics)

// COST HEADS — cost data: costing.view only, including reads
// MACHINE TYPE RATES — quoting rate per machine type (average of its machines, or fixed). Cost data.
router.get('/machine-type-rates', requirePermission('costing.view'), validate({ query: v.emptyObject }), machineTypeRate.list)
router.put('/machine-type-rates/:machineType', requirePermission('costing.edit'), validate({ params: v.machineTypeParams, body: v.setMachineTypeRateSchema }), machineTypeRate.set)
// Machine Rates, per machine: its own fixed run rate and setup rate
router.put('/machines/:id/rates', requirePermission('costing.edit'), validate({ params: v.idParams, body: v.setMachineTypeRateSchema }), async (req, res, next) => {
  try {
    const m = await setMachineRates(req.params.id, req.body.hourlyRate ?? null, req.body.setupHourlyRate ?? null)
    if (!m) { next(new AppError('Machine not found', 404)); return }
    success(res, m)
  } catch (err) { next(err) }
})

router.get('/cost-heads', requirePermission('costing.view'), list, costHead.list)
router.post('/cost-heads', requirePermission('costing.edit'), validate({ body: v.createCostHeadSchema }), costHead.create)
router.put('/cost-heads/:id', requirePermission('costing.edit'), validate({ params: v.idParams, body: v.updateCostHeadSchema }), costHead.update)
router.delete('/cost-heads/:id', requirePermission('costing.delete'), requirePasswordConfirmation, byId, costHead.remove)

// OPERATIONS
// Operation types: built-in kinds + the company's own (add / remove when unused)
router.get('/operation-types', validate({ query: v.emptyObject }), operation.types)
router.post('/operation-types', requirePermission('operations.edit'), validate({ body: v.createOperationTypeSchema }), operation.addType)
router.delete('/operation-types/:code', requirePermission('operations.edit'), validate({ params: v.operationTypeCodeParams }), operation.removeType)
router.get('/operations', list, operation.list)
router.post('/operations', requirePermission('operations.edit'), validate({ body: v.createOperationSchema }), operation.create)
router.put('/operations/:id', requirePermission('operations.edit'), validate({ params: v.idParams, body: v.updateOperationSchema }), operation.update)
router.delete('/operations/:id', requirePermission('operations.delete'), requirePasswordConfirmation, byId, operation.remove)

// ROUTINGS
router.get('/routings', validate({ query: v.routingListQuery }), routing.list)
router.get('/routings/:id', byId, routing.get)
router.get('/routings/:id/dimensions', byId, routing.getDimensions)
router.put('/routings/:id/operations', requirePermission('routings.edit'), validate({ params: v.idParams, body: v.updateRoutingOperationsSchema }), routing.updateOperations)
// Master → Outside work: vendor rates per setup, and per lot which setups the shop or a vendor does (outsideWork.ts)
router.get('/outside/steps/:stepId/rates', requirePermission('routings.view'), validate({ params: stepParams }), outsideWork.rates)
router.post('/outside/steps/:stepId/rates', requirePermission('routings.edit'), validate({ params: stepParams, body: rateBody }), outsideWork.saveRate)
router.delete('/outside/rates/:id', requirePermission('routings.edit'), validate({ params: rateParams }), outsideWork.removeRate)
router.get('/outside/work-orders', requirePermission('routings.view'), validate({ query: z.object({}) }), outsideWork.workOrders)
router.get('/outside/work-orders/:id/plan', requirePermission('routings.view'), validate({ params: woParams }), outsideWork.plan)
router.post('/outside/work-orders/:id/steps/:jobCardId', requirePermission('production.edit'), validate({ params: decideParams, body: decideBody }), outsideWork.decide)
// Item → Outside: a setup sent to a vendor (or back in the shop) with the vendor's cost per piece
router.put('/routings/:id/operations/:opId/outside', requirePermission('routings.edit'), validate({ params: outsideParams, body: outsideBody }), setStepOutside)
router.post('/routing-operations/:id/files/:kind', requirePermission('routings.edit'), ...uploadFile, validate({ params: v.routingFileParams }), routingFiles.upload)
router.delete('/routing-operations/:id/files/:kind', requirePermission('routings.edit'), validate({ params: v.routingFileParams }), routingFiles.remove)
router.post('/routings/:id/approve', requirePermission('routings.edit'), noBody, routing.approve)
router.post('/routings/:id/mark-reviewed', requirePermission('routings.edit'), noBody, routing.markReviewed)
router.post('/routings/:id/revert-approval', requirePermission('routings.revert'), validate({ params: v.idParams, body: revertReasonSchema }), routing.revertApproval)
router.get('/routings/:id/history', byId, routing.history)

// MATERIALS
router.get('/materials', validate({ query: v.materialListQuery }), material.list)
router.post('/materials', requirePermission('materials.edit'), validate({ body: v.createMaterialSchema }), material.create)
router.put('/materials/:id', requirePermission('materials.edit'), validate({ params: v.idParams, body: v.updateMaterialSchema }), material.update)
router.delete('/materials/:id', requirePermission('materials.delete'), requirePasswordConfirmation, byId, material.remove)

// TOOLS
router.get('/tools', list, tool.list)
router.post('/tools', requirePermission('tools.edit'), validate({ body: v.createToolSchema }), tool.create)
router.put('/tools/:id', requirePermission('tools.edit'), validate({ params: v.idParams, body: v.updateToolSchema }), tool.update)
router.delete('/tools/:id', requirePermission('tools.delete'), requirePasswordConfirmation, byId, tool.remove)

// GAUGES
router.get('/gauges', list, gauge.list)
router.post('/gauges', requirePermission('gauges.edit'), validate({ body: v.createGaugeSchema }), gauge.create)
router.put('/gauges/:id', requirePermission('gauges.edit'), validate({ params: v.idParams, body: v.updateGaugeSchema }), gauge.update)
router.delete('/gauges/:id', requirePermission('gauges.delete'), requirePasswordConfirmation, byId, gauge.remove)

// SHIFTS
router.get('/shifts', validate({ query: v.emptyObject }), shift.list)
router.post('/shifts', requirePermission('shifts.edit'), validate({ body: v.createShiftSchema }), shift.create)
router.put('/shifts/:id', requirePermission('shifts.edit'), validate({ params: v.idParams, body: v.updateShiftSchema }), shift.update)

// REJECT REASONS
router.get('/reject-reasons', validate({ query: v.emptyObject }), rejectReason.list)
router.post('/reject-reasons', requirePermission('reject_reasons.edit'), validate({ body: v.createRejectReasonSchema }), rejectReason.create)

// CUTTING INSERTS
router.get('/cutting-inserts', list, cuttingInsert.list)
router.get('/cutting-inserts/:id', byId, cuttingInsert.get)
router.post('/cutting-inserts', requirePermission('tools.edit'), validate({ body: v.createInsertSchema }), cuttingInsert.create)
router.put('/cutting-inserts/:id', requirePermission('tools.edit'), validate({ params: v.idParams, body: v.updateInsertSchema }), cuttingInsert.update)
router.post('/cutting-inserts/:id/stock', requirePermission('stores.edit'), validate({ params: v.idParams, body: v.adjustInsertStockSchema }), cuttingInsert.adjustStock)

export default router
