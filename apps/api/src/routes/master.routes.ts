import { Router } from 'express'
import { masterController } from '../controllers/master.controller'
import { requireRole, requireAny } from '../middleware/rbac'

const router = Router()

// CUSTOMERS
router.get('/customers', masterController.listCustomers)
router.get('/customers/:id', masterController.getCustomer)
router.post('/customers', requireAny('ADMIN', 'MANAGER'), masterController.createCustomer)
router.put('/customers/:id', requireAny('ADMIN', 'MANAGER'), masterController.updateCustomer)
router.delete('/customers/:id', requireRole('ADMIN'), masterController.deleteCustomer)
router.get('/customers/:id/orders', masterController.getCustomerOrders)
router.get('/customers/:id/complaints', masterController.getCustomerComplaints)
router.get('/customers/:id/payments', masterController.getCustomerPayments)
router.get('/customers/:id/items', masterController.getCustomerItems)
router.get('/customers/:id/quotations', masterController.getCustomerQuotations)
router.get('/customers/:id/dispatch-notes', masterController.getCustomerDispatchNotes)
router.get('/customers/:id/active-production', masterController.getCustomerActiveProduction)

// VENDORS
router.get('/vendors', masterController.listVendors)
router.get('/vendors/:id', masterController.getVendor)
router.post('/vendors', requireAny('ADMIN', 'MANAGER'), masterController.createVendor)
router.put('/vendors/:id', requireAny('ADMIN', 'MANAGER'), masterController.updateVendor)
router.delete('/vendors/:id', requireRole('ADMIN'), masterController.deleteVendor)
router.get('/vendors/:id/purchase-orders', masterController.getVendorPurchaseOrders)
router.get('/vendors/:id/grns', masterController.getVendorGRNs)

// EMPLOYEES
router.get('/employees', masterController.listEmployees)
router.get('/employees/:id', masterController.getEmployee)
router.post('/employees', requireAny('ADMIN', 'MANAGER', 'HR'), masterController.createEmployee)
router.put('/employees/:id', requireAny('ADMIN', 'MANAGER', 'HR'), masterController.updateEmployee)
router.delete('/employees/:id', requireRole('ADMIN'), masterController.deleteEmployee)
router.post('/employees/:id/deactivate', requireAny('ADMIN', 'MANAGER', 'HR'), masterController.updateEmployee)
router.get('/employees/:id/certifications', masterController.getEmployeeCertifications)
router.post('/employees/:id/certifications', requireAny('ADMIN', 'MANAGER', 'HR'), masterController.createEmployeeCertification)
router.delete('/employees/:id/certifications/:certId', requireAny('ADMIN', 'MANAGER', 'HR'), masterController.deleteEmployeeCertification)
router.get('/employees/:id/productivity', masterController.getEmployeeProductivity)

// MACHINES
router.get('/machines', masterController.listMachines)
router.get('/machines/:id', masterController.getMachine)
router.post('/machines', requireAny('ADMIN', 'MANAGER'), masterController.createMachine)
router.put('/machines/:id', requireAny('ADMIN', 'MANAGER'), masterController.updateMachine)
router.delete('/machines/:id', requireRole('ADMIN'), masterController.deleteMachine)
router.get('/machines/:id/pm-schedules', masterController.getMachinePmSchedules)
router.post('/machines/:id/pm-schedules', requireAny('ADMIN', 'MANAGER'), masterController.createPmSchedule)
router.get('/machines/:id/history', masterController.getMachineHistory)
router.get('/machines/:id/oee', masterController.getMachineOEE)

// ITEMS
router.get('/items', masterController.listItems)
router.get('/items/:id', masterController.getItem)
router.post('/items', requireAny('ADMIN', 'MANAGER'), masterController.createItem)
router.put('/items/:id', requireAny('ADMIN', 'MANAGER'), masterController.updateItem)
router.delete('/items/:id', requireRole('ADMIN'), masterController.deleteItem)
router.get('/items/:id/routing', masterController.getItemRouting)
router.get('/items/:id/routings', masterController.getItemRouting)
router.post('/items/:id/routing', requireAny('ADMIN', 'MANAGER'), masterController.createItemRouting)
router.get('/items/:id/bom', masterController.getItemBom)
router.post('/items/:id/bom', requireAny('ADMIN', 'MANAGER'), masterController.upsertItemBom)
router.get('/items/:id/production-analytics', masterController.getItemProductionAnalytics)

// OPERATIONS
router.get('/operations', masterController.listOperations)
router.post('/operations', requireAny('ADMIN', 'MANAGER'), masterController.createOperation)
router.put('/operations/:id', requireAny('ADMIN', 'MANAGER'), masterController.updateOperation)
router.delete('/operations/:id', requireRole('ADMIN'), masterController.deleteOperation)

// ROUTINGS
router.get('/routings', masterController.listRoutings)
router.get('/routings/:id', masterController.getRouting)
router.put('/routings/:id/operations', requireAny('ADMIN', 'MANAGER'), masterController.updateRoutingOperations)
router.post('/routings/:id/approve', requireAny('ADMIN', 'MANAGER'), masterController.approveRouting)

// MATERIALS
router.get('/materials', masterController.listMaterials)
router.post('/materials', requireAny('ADMIN', 'MANAGER', 'STORE_KEEPER'), masterController.createMaterial)
router.put('/materials/:id', requireAny('ADMIN', 'MANAGER', 'STORE_KEEPER'), masterController.updateMaterial)
router.delete('/materials/:id', requireRole('ADMIN'), masterController.deleteMaterial)

// TOOLS
router.get('/tools', masterController.listTools)
router.post('/tools', requireAny('ADMIN', 'MANAGER'), masterController.createTool)
router.put('/tools/:id', requireAny('ADMIN', 'MANAGER'), masterController.updateTool)
router.delete('/tools/:id', requireRole('ADMIN'), masterController.deleteTool)

// GAUGES
router.get('/gauges', masterController.listGauges)
router.post('/gauges', requireAny('ADMIN', 'MANAGER', 'QUALITY'), masterController.createGauge)
router.put('/gauges/:id', requireAny('ADMIN', 'MANAGER', 'QUALITY'), masterController.updateGauge)
router.delete('/gauges/:id', requireRole('ADMIN'), masterController.deleteGauge)

// SHIFTS
router.get('/shifts', masterController.listShifts)
router.post('/shifts', requireAny('ADMIN', 'MANAGER', 'HR'), masterController.createShift)
router.put('/shifts/:id', requireAny('ADMIN', 'MANAGER', 'HR'), masterController.updateEmployee)

// REJECT REASONS
router.get('/reject-reasons', masterController.listRejectReasons)
router.post('/reject-reasons', requireAny('ADMIN', 'MANAGER', 'QUALITY'), masterController.createRejectReason)

export default router
