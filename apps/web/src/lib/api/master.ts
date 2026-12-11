// API calls: Master data. Import from '@/lib/api', not from this file.
import api, { confirmWith, uploadPhoto } from './client'

// ─── Master Data ──────────────────────────────────────────────────────────────

export const masterApi = {
  // Customers
  getCustomers: (params?: Record<string, unknown>) =>
    api.get('/master/customers', { params }).then((r) => r.data),
  getCustomer: (id: string) =>
    api.get(`/master/customers/${id}`).then((r) => r.data),
  createCustomer: (data: unknown) =>
    api.post('/master/customers', data).then((r) => r.data),
  updateCustomer: (id: string, data: unknown) =>
    api.put(`/master/customers/${id}`, data).then((r) => r.data),
  deleteCustomer: (id: string, password: string) =>
    api.delete(`/master/customers/${id}`, confirmWith(password)).then((r) => r.data),
  getCustomerOrders: (id: string) =>
    api.get(`/master/customers/${id}/orders`).then((r) => r.data),
  getCustomerComplaints: (id: string) =>
    api.get(`/master/customers/${id}/complaints`).then((r) => r.data),
  getCustomerPayments: (id: string) =>
    api.get(`/master/customers/${id}/payments`).then((r) => r.data),
  getCustomerItems: (id: string) =>
    api.get(`/master/customers/${id}/items`).then((r) => r.data),
  getCustomerQuotations: (id: string) =>
    api.get(`/master/customers/${id}/quotations`).then((r) => r.data),
  getCustomerDispatchNotes: (id: string) =>
    api.get(`/master/customers/${id}/dispatch-notes`).then((r) => r.data),
  getCustomerActiveProduction: (id: string) =>
    api.get(`/master/customers/${id}/active-production`).then((r) => r.data),
  // Other documents of an item (not drawings): name + file
  getItemDocuments: (itemId: string) => api.get(`/master/items/${itemId}/documents`).then((r) => r.data),
  addItemDocument: (itemId: string, data: FormData) =>
    api.post(`/master/items/${itemId}/documents`, data, { headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data),
  deleteItemDocument: (itemId: string, docId: string) => api.delete(`/master/items/${itemId}/documents/${docId}`).then((r) => r.data),
  /** Makes this photo the item's main one (lists, beside the name) */
  setMainItemPhoto: (itemId: string, docId: string) => api.put(`/master/items/${itemId}/documents/${docId}/main`, {}).then((r) => r.data),
  /** Photos of a tool, cutting insert or vendor (several, one main) */
  getRecordPhotos: (entity: PhotoEntity, id: string): Promise<RecordPhoto[]> =>
    api.get(`/master/photos/${entity}/${id}`).then((r) => r.data),
  addRecordPhoto: (entity: PhotoEntity, id: string, file: File) => uploadPhoto(`/master/photos/${entity}/${id}`, file),
  setMainRecordPhoto: (entity: PhotoEntity, id: string, photoId: string) =>
    api.put(`/master/photos/${entity}/${id}/${photoId}/main`, {}).then((r) => r.data),
  deleteRecordPhoto: (entity: PhotoEntity, id: string, photoId: string) =>
    api.delete(`/master/photos/${entity}/${id}/${photoId}`).then((r) => r.data),
  getCustomerSummary: (id: string) =>
    api.get(`/master/customers/${id}/summary`).then((r) => r.data),

  // Vendors
  getVendors: (params?: Record<string, unknown>) =>
    api.get('/master/vendors', { params }).then((r) => r.data),
  getVendor: (id: string) =>
    api.get(`/master/vendors/${id}`).then((r) => r.data),
  createVendor: (data: unknown) =>
    api.post('/master/vendors', data).then((r) => r.data),
  updateVendor: (id: string, data: unknown) =>
    api.put(`/master/vendors/${id}`, data).then((r) => r.data),
  deleteVendor: (id: string, password: string) =>
    api.delete(`/master/vendors/${id}`, confirmWith(password)).then((r) => r.data),
  getVendorPOs: (id: string) =>
    api.get(`/master/vendors/${id}/purchase-orders`).then((r) => r.data),
  getVendorGRNs: (id: string) =>
    api.get(`/master/vendors/${id}/grns`).then((r) => r.data),
  getVendorSummary: (id: string) =>
    api.get(`/master/vendors/${id}/summary`).then((r) => r.data),

  // Employees — read-only lookup for pickers; adding / editing employees and logins is in hrApi
  getEmployees: (params?: Record<string, unknown>) =>
    api.get('/master/employees', { params }).then((r) => r.data),
  getEmployee: (id: string) =>
    api.get(`/master/employees/${id}`).then((r) => r.data),

  // Machines
  getMachines: (params?: Record<string, unknown>) =>
    api.get('/master/machines', { params }).then((r) => r.data),
  getMachine: (id: string) =>
    api.get(`/master/machines/${id}`).then((r) => r.data),
  createMachine: (data: unknown) =>
    api.post('/master/machines', data).then((r) => r.data),
  updateMachine: (id: string, data: unknown) =>
    api.put(`/master/machines/${id}`, data).then((r) => r.data),
  getMachineHistory: (id: string) =>
    api.get(`/master/machines/${id}/history`).then((r) => r.data),
  getMachineOEE: (id: string, params?: Record<string, unknown>) =>
    api.get(`/master/machines/${id}/oee`, { params }).then((r) => r.data),
  calculateMachineRate: (data: unknown) =>
    api.post('/master/machines/calculate-rate', data).then((r) => r.data),
  /** Quoting rate per machine type: fixed, else the average of the type's active machines */
  /** One machine's own fixed run rate and setup rate; null = worked out from its costs / its run rate */
  setMachineRates: (id: string, hourlyRate: number | null, setupHourlyRate: number | null) =>
    api.put(`/master/machines/${id}/rates`, { hourlyRate, setupHourlyRate }).then((r) => r.data),
  getMachineTypeRates: () =>
    api.get('/master/machine-type-rates').then((r) => r.data),
  setMachineTabletPin: (id: string, pin: string | null) =>
    api.post(`/master/machines/${id}/tablet-pin`, { pin }).then((r) => r.data),
  /** Removes an unused machine, deactivates one with history; needs the user's password */
  deleteMachine: (id: string, password: string): Promise<{ deleted: boolean }> =>
    api.delete(`/master/machines/${id}`, confirmWith(password)).then((r) => r.data),
  setMachineTypeRate: (machineType: string, hourlyRate: number | null, setupHourlyRate: number | null) =>
    api.put(`/master/machine-type-rates/${machineType}`, { hourlyRate, setupHourlyRate }).then((r) => r.data),
  /** The company's machine types (code stored on machines / routing steps, name shown) */
  getMachineTypes: (): Promise<{ code: string; name: string }[]> =>
    api.get('/master/machine-types').then((r) => r.data),
  createMachineType: (name: string): Promise<{ code: string; name: string }> =>
    api.post('/master/machine-types', { name }).then((r) => r.data),
  deleteMachineType: (code: string) =>
    api.delete(`/master/machine-types/${encodeURIComponent(code)}`).then((r) => r.data),

  // Items
  /** The part code the next new item of this type gets (read only) */
  getNextItemCode: (type: 'IN_HOUSE' | 'JOB_WORK'): Promise<{ code: string }> => api.get('/master/items/next-code', { params: { type } }).then((r) => r.data),
  getItems: (params?: Record<string, unknown>) =>
    api.get('/master/items', { params }).then((r) => r.data),
  getItem: (id: string) =>
    api.get(`/master/items/${id}`).then((r) => r.data),
  createItem: (data: unknown) =>
    api.post('/master/items', data).then((r) => r.data),
  updateItem: (id: string, data: unknown) =>
    api.put(`/master/items/${id}`, data).then((r) => r.data),
  deleteItem: (id: string, password: string) =>
    api.delete(`/master/items/${id}`, confirmWith(password)).then((r) => r.data),
  /** DRAFT → RELEASED (approved primary drawing + approved routing); only released items are quoted / made */
  releaseItem: (id: string) =>
    api.post(`/master/items/${id}/release`).then((r) => r.data),
  /** Admin only: Released → Draft, reason kept in the audit log */
  unreleaseItem: (id: string, reason: string) =>
    api.post(`/master/items/${id}/unrelease`, { reason }).then((r) => r.data),
  /** Items already using this code / customer part no / drawing no */
  findItemDuplicates: (params: { code?: string; customerPartNo?: string; drawingNo?: string; excludeId?: string }) =>
    api.get('/master/items/duplicates', { params }).then((r) => r.data),
  /** The item's one routing (created empty as Draft the first time), with steps, tools and gauges */
  getItemRouting: (id: string) =>
    api.get(`/master/items/${id}/routing`).then((r) => r.data),
  getItemProductionAnalytics: (id: string) =>
    api.get(`/master/items/${id}/production-analytics`).then((r) => r.data),

  // Cost Heads
  getCostHeads: (params?: Record<string, unknown>) =>
    api.get('/master/cost-heads', { params }).then((r) => r.data),
  createCostHead: (data: unknown) =>
    api.post('/master/cost-heads', data).then((r) => r.data),
  updateCostHead: (id: string, data: unknown) =>
    api.put(`/master/cost-heads/${id}`, data).then((r) => r.data),
  deleteCostHead: (id: string, password: string) =>
    api.delete(`/master/cost-heads/${id}`, confirmWith(password)).then((r) => r.data),

  // Operations
  /** Operation types: built-in kinds + the company's own (each works like a built-in kind) */
  getOperationTypes: (): Promise<{ code: string; name: string; baseType: string; builtIn: boolean; used: number }[]> =>
    api.get('/master/operation-types').then((r) => r.data),
  addOperationType: (data: { name: string; baseType: string }) => api.post('/master/operation-types', data).then((r) => r.data),
  removeOperationType: (code: string) => api.delete(`/master/operation-types/${encodeURIComponent(code)}`).then((r) => r.data),
  getOperations: (params?: Record<string, unknown>) =>
    api.get('/master/operations', { params }).then((r) => r.data),
  createOperation: (data: unknown) =>
    api.post('/master/operations', data).then((r) => r.data),
  updateOperation: (id: string, data: unknown) =>
    api.put(`/master/operations/${id}`, data).then((r) => r.data),
  deleteOperation: (id: string, password: string) =>
    api.delete(`/master/operations/${id}`, confirmWith(password)).then((r) => r.data),

  // Routings
  getRoutings: (params?: Record<string, unknown>) =>
    api.get('/master/routings', { params }).then((r) => r.data),
  getRouting: (id: string) =>
    api.get(`/master/routings/${id}`).then((r) => r.data),
  updateRoutingOperations: (id: string, data: unknown) =>
    api.put(`/master/routings/${id}/operations`, data).then((r) => r.data),
  /** Item → Outside: a setup sent to a vendor (or back in the shop) with the vendor's cost per piece */
  setStepOutside: (routingId: string, opId: string, data: { outside: boolean; vendorId?: string | null; costPerPiece?: number | null }) =>
    api.put(`/master/routings/${routingId}/operations/${opId}/outside`, data).then((r) => r.data),
  // ─── Master → Outside work ───
  outsideRates: (stepId: string) => api.get(`/master/outside/steps/${stepId}/rates`).then((r) => r.data),
  saveOutsideRate: (stepId: string, data: { vendorId: string; ratePerPiece: number; leadDays?: number | null; notes?: string | null }) =>
    api.post(`/master/outside/steps/${stepId}/rates`, data).then((r) => r.data),
  removeOutsideRate: (id: string) => api.delete(`/master/outside/rates/${id}`).then((r) => r.data),
  outsideWorkOrders: () => api.get('/master/outside/work-orders').then((r) => r.data),
  outsidePlan: (woId: string) => api.get(`/master/outside/work-orders/${woId}/plan`).then((r) => r.data),
  decideOutside: (woId: string, jobCardId: string, data: { outside: boolean; vendorId?: string | null }) =>
    api.post(`/master/outside/work-orders/${woId}/steps/${jobCardId}`, data).then((r) => r.data),
  uploadRoutingFile: (stepId: string, kind: string, file: File): Promise<{ path: string }> =>
    uploadPhoto(`/master/routing-operations/${stepId}/files/${kind}`, file),
  removeRoutingFile: (stepId: string, kind: string) =>
    api.delete(`/master/routing-operations/${stepId}/files/${kind}`).then((r) => r.data),
  getRoutingDimensions: (id: string) =>
    api.get(`/master/routings/${id}/dimensions`).then((r) => r.data),
  approveRouting: (id: string) =>
    api.post(`/master/routings/${id}/approve`).then((r) => r.data),
  /** Drawing changed but the process didn't: keep the routing, point it at the current drawing revision. */
  markRoutingReviewed: (id: string) =>
    api.post(`/master/routings/${id}/mark-reviewed`).then((r) => r.data),
  /** Approved versions of the routing (steps frozen at each approval), newest first */
  /** Admin only: Approved → Draft, reason kept in the audit log */
  revertRoutingApproval: (id: string, reason: string) =>
    api.post(`/master/routings/${id}/revert-approval`, { reason }).then((r) => r.data),
  getRoutingHistory: (id: string) =>
    api.get(`/master/routings/${id}/history`).then((r) => r.data),

  // Materials
  getMaterials: (params?: Record<string, unknown>) =>
    api.get('/master/materials', { params }).then((r) => r.data),
  createMaterial: (data: unknown) =>
    api.post('/master/materials', data).then((r) => r.data),
  updateMaterial: (id: string, data: unknown) =>
    api.put(`/master/materials/${id}`, data).then((r) => r.data),
  deleteMaterial: (id: string, password: string) =>
    api.delete(`/master/materials/${id}`, confirmWith(password)).then((r) => r.data),

  // Tools
  getTools: (params?: Record<string, unknown>) =>
    api.get('/master/tools', { params }).then((r) => r.data),
  createTool: (data: unknown) =>
    api.post('/master/tools', data).then((r) => r.data),
  updateTool: (id: string, data: unknown) =>
    api.put(`/master/tools/${id}`, data).then((r) => r.data),
  deleteTool: (id: string, password: string) =>
    api.delete(`/master/tools/${id}`, confirmWith(password)).then((r) => r.data),

  // Gauges
  getGauges: (params?: Record<string, unknown>) =>
    api.get('/master/gauges', { params }).then((r) => r.data),
  createGauge: (data: unknown) =>
    api.post('/master/gauges', data).then((r) => r.data),
  updateGauge: (id: string, data: unknown) =>
    api.put(`/master/gauges/${id}`, data).then((r) => r.data),
  deleteGauge: (id: string, password: string) =>
    api.delete(`/master/gauges/${id}`, confirmWith(password)).then((r) => r.data),

  // Shifts
  getShifts: () => api.get('/master/shifts').then((r) => r.data),
  createShift: (data: unknown) => api.post('/master/shifts', data).then((r) => r.data),
  updateShift: (id: string, data: unknown) =>
    api.put(`/master/shifts/${id}`, data).then((r) => r.data),

  // Cutting Inserts
  getCuttingInserts: (params?: { lowStock?: boolean; page?: number; limit?: number; search?: string }) =>
    api.get('/master/cutting-inserts', { params }).then((r) => r.data),
  getCuttingInsert: (id: string) =>
    api.get(`/master/cutting-inserts/${id}`).then((r) => r.data),
  createCuttingInsert: (data: unknown) =>
    api.post('/master/cutting-inserts', data).then((r) => r.data),
  updateCuttingInsert: (id: string, data: unknown) =>
    api.put(`/master/cutting-inserts/${id}`, data).then((r) => r.data),
  adjustInsertStock: (id: string, delta: number, reason: string) =>
    api.post(`/master/cutting-inserts/${id}/stock`, { delta, reason }).then((r) => r.data),
}

export type PhotoEntity = 'tool' | 'insert' | 'vendor' | 'gauge'
export interface RecordPhoto { id: string; filePath: string; fileName: string | null; isMain: boolean; createdAt: string }
