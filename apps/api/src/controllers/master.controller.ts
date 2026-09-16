import { Request, Response, NextFunction } from 'express'
import { masterService } from '../services/master.service'
import { success, paginated } from '../utils/response'

const getListParams = (query: Record<string, unknown>) => ({
  page: parseInt(query.page as string) || 1,
  pageSize: parseInt(query.pageSize as string) || 20,
  search: query.search as string | undefined,
  isActive: query.isActive !== undefined ? query.isActive === 'true' : undefined,
})

export const masterController = {
  // CUSTOMERS
  async listCustomers(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await masterService.listCustomers(getListParams(req.query))
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getCustomer(req: Request, res: Response, next: NextFunction) {
    try {
      const customer = await masterService.getCustomer(req.params.id)
      success(res, customer)
    } catch (err) { next(err) }
  },

  async createCustomer(req: Request, res: Response, next: NextFunction) {
    try {
      const customer = await masterService.createCustomer(req.body)
      success(res, customer, 'Customer created', 201)
    } catch (err) { next(err) }
  },

  async updateCustomer(req: Request, res: Response, next: NextFunction) {
    try {
      const customer = await masterService.updateCustomer(req.params.id, req.body)
      success(res, customer, 'Customer updated')
    } catch (err) { next(err) }
  },

  async deleteCustomer(req: Request, res: Response, next: NextFunction) {
    try {
      await masterService.deleteCustomer(req.params.id)
      success(res, null, 'Customer deactivated')
    } catch (err) { next(err) }
  },

  async getCustomerOrders(req: Request, res: Response, next: NextFunction) {
    try {
      const orders = await masterService.getCustomerOrders(req.params.id)
      success(res, orders)
    } catch (err) { next(err) }
  },

  async getCustomerComplaints(req: Request, res: Response, next: NextFunction) {
    try {
      const complaints = await masterService.getCustomerComplaints(req.params.id)
      success(res, complaints)
    } catch (err) { next(err) }
  },

  async getCustomerPayments(req: Request, res: Response, next: NextFunction) {
    try {
      const invoiceList = await masterService.getCustomerInvoices(req.params.id)
      success(res, invoiceList)
    } catch (err) { next(err) }
  },

  async getCustomerItems(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await masterService.getCustomerItems(req.params.id)
      success(res, result)
    } catch (err) { next(err) }
  },

  async getCustomerQuotations(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await masterService.getCustomerQuotations(req.params.id)
      success(res, result)
    } catch (err) { next(err) }
  },

  async getCustomerDispatchNotes(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await masterService.getCustomerDispatchNotes(req.params.id)
      success(res, result)
    } catch (err) { next(err) }
  },

  async getCustomerActiveProduction(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await masterService.getCustomerActiveProduction(req.params.id)
      success(res, result)
    } catch (err) { next(err) }
  },

  // VENDORS
  async listVendors(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await masterService.listVendors(getListParams(req.query))
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getVendor(req: Request, res: Response, next: NextFunction) {
    try {
      const vendor = await masterService.getVendor(req.params.id)
      success(res, vendor)
    } catch (err) { next(err) }
  },

  async createVendor(req: Request, res: Response, next: NextFunction) {
    try {
      const vendor = await masterService.createVendor(req.body)
      success(res, vendor, 'Vendor created', 201)
    } catch (err) { next(err) }
  },

  async updateVendor(req: Request, res: Response, next: NextFunction) {
    try {
      const vendor = await masterService.updateVendor(req.params.id, req.body)
      success(res, vendor, 'Vendor updated')
    } catch (err) { next(err) }
  },

  async deleteVendor(req: Request, res: Response, next: NextFunction) {
    try {
      await masterService.deleteVendor(req.params.id)
      success(res, null, 'Vendor deactivated')
    } catch (err) { next(err) }
  },

  async getVendorPurchaseOrders(req: Request, res: Response, next: NextFunction) {
    try {
      const pos = await masterService.getVendorPurchaseOrders(req.params.id)
      success(res, pos)
    } catch (err) { next(err) }
  },

  async getVendorGRNs(req: Request, res: Response, next: NextFunction) {
    try {
      const grns = await masterService.getVendorGRNs(req.params.id)
      success(res, grns)
    } catch (err) { next(err) }
  },

  // EMPLOYEES
  async listEmployees(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await masterService.listEmployees(getListParams(req.query))
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getEmployee(req: Request, res: Response, next: NextFunction) {
    try {
      const emp = await masterService.getEmployee(req.params.id)
      success(res, emp)
    } catch (err) { next(err) }
  },

  async createEmployee(req: Request, res: Response, next: NextFunction) {
    try {
      const emp = await masterService.createEmployee(req.body)
      success(res, emp, 'Employee created', 201)
    } catch (err) { next(err) }
  },

  async updateEmployee(req: Request, res: Response, next: NextFunction) {
    try {
      const emp = await masterService.updateEmployee(req.params.id, req.body)
      success(res, emp, 'Employee updated')
    } catch (err) { next(err) }
  },

  async deleteEmployee(req: Request, res: Response, next: NextFunction) {
    try {
      await masterService.deleteEmployee(req.params.id)
      success(res, null, 'Employee deactivated')
    } catch (err) { next(err) }
  },

  async getEmployeeCertifications(req: Request, res: Response, next: NextFunction) {
    try {
      const certs = await masterService.getEmployeeCertifications(req.params.id)
      success(res, certs)
    } catch (err) { next(err) }
  },

  async createEmployeeCertification(req: Request, res: Response, next: NextFunction) {
    try {
      const cert = await masterService.createEmployeeCertification({ ...req.body, employeeId: req.params.id })
      success(res, cert, 'Certification added', 201)
    } catch (err) { next(err) }
  },

  async deleteEmployeeCertification(req: Request, res: Response, next: NextFunction) {
    try {
      await masterService.deleteEmployeeCertification(req.params.certId)
      success(res, null, 'Certification deleted')
    } catch (err) { next(err) }
  },

  async getEmployeeProductivity(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await masterService.getEmployeeProductivity(req.params.id)
      success(res, data)
    } catch (err) { next(err) }
  },

  async getMachineHistory(req: Request, res: Response, next: NextFunction) {
    try {
      const history = await masterService.getMachineHistory(req.params.id)
      success(res, history)
    } catch (err) { next(err) }
  },

  async getMachineOEE(req: Request, res: Response, next: NextFunction) {
    try {
      const oee = await masterService.getMachineOEE(req.params.id)
      success(res, oee)
    } catch (err) { next(err) }
  },

  async listRoutings(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await masterService.listRoutings(getListParams(req.query))
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getRouting(req: Request, res: Response, next: NextFunction) {
    try {
      const routing = await masterService.getRouting(req.params.id)
      success(res, routing)
    } catch (err) { next(err) }
  },

  async updateRoutingOperations(req: Request, res: Response, next: NextFunction) {
    try {
      const ops = await masterService.updateRoutingOperations(req.params.id, req.body.operations ?? req.body)
      success(res, ops, 'Routing operations updated')
    } catch (err) { next(err) }
  },

  async approveRouting(req: Request, res: Response, next: NextFunction) {
    try {
      const routing = await masterService.approveRouting(req.params.id, req.user!.userId)
      success(res, routing, 'Routing approved')
    } catch (err) { next(err) }
  },

  async getItemProductionAnalytics(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await masterService.getItemProductionAnalytics(req.params.id)
      success(res, data)
    } catch (err) { next(err) }
  },

  // MACHINES
  async listMachines(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await masterService.listMachines(getListParams(req.query))
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getMachine(req: Request, res: Response, next: NextFunction) {
    try {
      const machine = await masterService.getMachine(req.params.id)
      success(res, machine)
    } catch (err) { next(err) }
  },

  async createMachine(req: Request, res: Response, next: NextFunction) {
    try {
      const machine = await masterService.createMachine(req.body)
      success(res, machine, 'Machine created', 201)
    } catch (err) { next(err) }
  },

  async updateMachine(req: Request, res: Response, next: NextFunction) {
    try {
      const machine = await masterService.updateMachine(req.params.id, req.body)
      success(res, machine, 'Machine updated')
    } catch (err) { next(err) }
  },

  async deleteMachine(req: Request, res: Response, next: NextFunction) {
    try {
      await masterService.deleteMachine(req.params.id)
      success(res, null, 'Machine deactivated')
    } catch (err) { next(err) }
  },

  async getMachinePmSchedules(req: Request, res: Response, next: NextFunction) {
    try {
      const schedules = await masterService.getMachinePmSchedules(req.params.id)
      success(res, schedules)
    } catch (err) { next(err) }
  },

  async createPmSchedule(req: Request, res: Response, next: NextFunction) {
    try {
      const schedule = await masterService.createPmSchedule({ ...req.body, machineId: req.params.id })
      success(res, schedule, 'PM schedule created', 201)
    } catch (err) { next(err) }
  },

  // ITEMS
  async listItems(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await masterService.listItems(getListParams(req.query))
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getItem(req: Request, res: Response, next: NextFunction) {
    try {
      const item = await masterService.getItem(req.params.id)
      success(res, item)
    } catch (err) { next(err) }
  },

  async createItem(req: Request, res: Response, next: NextFunction) {
    try {
      const item = await masterService.createItem(req.body)
      success(res, item, 'Item created', 201)
    } catch (err) { next(err) }
  },

  async updateItem(req: Request, res: Response, next: NextFunction) {
    try {
      const item = await masterService.updateItem(req.params.id, req.body)
      success(res, item, 'Item updated')
    } catch (err) { next(err) }
  },

  async deleteItem(req: Request, res: Response, next: NextFunction) {
    try {
      await masterService.deleteItem(req.params.id)
      success(res, null, 'Item deactivated')
    } catch (err) { next(err) }
  },

  async getItemRouting(req: Request, res: Response, next: NextFunction) {
    try {
      const routing = await masterService.getItemRouting(req.params.id)
      success(res, routing)
    } catch (err) { next(err) }
  },

  async createItemRouting(req: Request, res: Response, next: NextFunction) {
    try {
      const routing = await masterService.createItemRouting(req.params.id, req.body, req.user?.userId)
      success(res, routing, 'Routing created', 201)
    } catch (err) { next(err) }
  },

  // OPERATIONS
  async listOperations(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await masterService.listOperations(getListParams(req.query))
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async createOperation(req: Request, res: Response, next: NextFunction) {
    try {
      const op = await masterService.createOperation(req.body)
      success(res, op, 'Operation created', 201)
    } catch (err) { next(err) }
  },

  async updateOperation(req: Request, res: Response, next: NextFunction) {
    try {
      const op = await masterService.updateOperation(req.params.id, req.body)
      success(res, op, 'Operation updated')
    } catch (err) { next(err) }
  },

  async deleteOperation(req: Request, res: Response, next: NextFunction) {
    try {
      await masterService.deleteOperation(req.params.id)
      success(res, null, 'Operation deactivated')
    } catch (err) { next(err) }
  },

  // MATERIALS
  async listMaterials(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await masterService.listMaterials(getListParams(req.query))
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async createMaterial(req: Request, res: Response, next: NextFunction) {
    try {
      const mat = await masterService.createMaterial(req.body)
      success(res, mat, 'Material created', 201)
    } catch (err) { next(err) }
  },

  async updateMaterial(req: Request, res: Response, next: NextFunction) {
    try {
      const mat = await masterService.updateMaterial(req.params.id, req.body)
      success(res, mat, 'Material updated')
    } catch (err) { next(err) }
  },

  async deleteMaterial(req: Request, res: Response, next: NextFunction) {
    try {
      await masterService.deleteMaterial(req.params.id)
      success(res, null, 'Material deactivated')
    } catch (err) { next(err) }
  },

  // BOM
  async getItemBom(req: Request, res: Response, next: NextFunction) {
    try {
      const bom = await masterService.getItemBom(req.params.id)
      success(res, bom)
    } catch (err) { next(err) }
  },

  async upsertItemBom(req: Request, res: Response, next: NextFunction) {
    try {
      const bom = await masterService.upsertItemBom(req.params.id, req.body.items ?? req.body)
      success(res, bom, 'BOM updated')
    } catch (err) { next(err) }
  },

  // TOOLS
  async listTools(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await masterService.listTools(getListParams(req.query))
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async createTool(req: Request, res: Response, next: NextFunction) {
    try {
      const tool = await masterService.createTool(req.body)
      success(res, tool, 'Tool created', 201)
    } catch (err) { next(err) }
  },

  async updateTool(req: Request, res: Response, next: NextFunction) {
    try {
      const tool = await masterService.updateTool(req.params.id, req.body)
      success(res, tool, 'Tool updated')
    } catch (err) { next(err) }
  },

  async deleteTool(req: Request, res: Response, next: NextFunction) {
    try {
      await masterService.deleteTool(req.params.id)
      success(res, null, 'Tool deactivated')
    } catch (err) { next(err) }
  },

  // GAUGES
  async listGauges(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await masterService.listGauges(getListParams(req.query))
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async createGauge(req: Request, res: Response, next: NextFunction) {
    try {
      const gauge = await masterService.createGauge(req.body)
      success(res, gauge, 'Gauge created', 201)
    } catch (err) { next(err) }
  },

  async updateGauge(req: Request, res: Response, next: NextFunction) {
    try {
      const gauge = await masterService.updateGauge(req.params.id, req.body)
      success(res, gauge, 'Gauge updated')
    } catch (err) { next(err) }
  },

  async deleteGauge(req: Request, res: Response, next: NextFunction) {
    try {
      await masterService.deleteGauge(req.params.id)
      success(res, null, 'Gauge deactivated')
    } catch (err) { next(err) }
  },

  // SHIFTS
  async listShifts(req: Request, res: Response, next: NextFunction) {
    try {
      const shifts = await masterService.listShifts()
      success(res, shifts)
    } catch (err) { next(err) }
  },

  async createShift(req: Request, res: Response, next: NextFunction) {
    try {
      const shift = await masterService.createShift(req.body)
      success(res, shift, 'Shift created', 201)
    } catch (err) { next(err) }
  },

  async updateShift(req: Request, res: Response, next: NextFunction) {
    try {
      const shift = await masterService.updateShift(req.params.id, req.body)
      success(res, shift, 'Shift updated')
    } catch (err) { next(err) }
  },

  // REJECT REASONS
  async listRejectReasons(req: Request, res: Response, next: NextFunction) {
    try {
      const reasons = await masterService.listRejectReasons()
      success(res, reasons)
    } catch (err) { next(err) }
  },

  async createRejectReason(req: Request, res: Response, next: NextFunction) {
    try {
      const reason = await masterService.createRejectReason(req.body)
      success(res, reason, 'Reject reason created', 201)
    } catch (err) { next(err) }
  },
}
