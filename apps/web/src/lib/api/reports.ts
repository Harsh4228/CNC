// API calls: Dashboards, reports and the customer portal. Import from '@/lib/api', not from this file.
import type { ItemSpc } from '@/types/spc'
import api from './client'

// ─── Dashboard ────────────────────────────────────────────────────────────────

export const dashboardApi = {
  getManagement: () =>
    api.get('/dashboard/management').then((r) => r.data),
  getOwner: () =>
    api.get('/dashboard/owner').then((r) => r.data),
  getShopFloor: () =>
    api.get('/dashboard/shopfloor').then((r) => r.data),
  getOEE: (machineId?: string, params?: Record<string, unknown>) =>
    api.get('/dashboard/oee', { params: { machineId, ...params } }).then((r) => r.data),
  getDeliveryRisk: () =>
    api.get('/dashboard/delivery-risk').then((r) => r.data),
  getOrderPipeline: (params?: Record<string, unknown>) =>
    api.get('/dashboard/order-pipeline', { params }).then((r) => r.data),
  getMachineStatus: () =>
    api.get('/dashboard/machine-status').then((r) => r.data),
}

// ─── Reports ──────────────────────────────────────────────────────────────────

export const reportsApi = {
  /** SPC / Cpk per dimension of an item (quality/spc.ts) */
  itemSpc: (itemId: string, params: { from?: string; to?: string; subgroupSize?: number } = {}): Promise<ItemSpc> =>
    api.get(`/quality/spc/items/${itemId}`, { params }).then((r) => r.data),
  /** The capability study as Excel (PPAP "initial process studies") */
  itemSpcExcel: (itemId: string, params: { from?: string; to?: string; subgroupSize?: number } = {}) =>
    api.get(`/quality/spc/items/${itemId}`, { params: { ...params, format: 'xlsx' }, responseType: 'blob' }).then((r) => r.data as Blob),
  /** OEE per machine per day */
  getOEE: (params?: Record<string, unknown>) =>
    api.get('/reports/oee', { params }).then((r) => r.data),
  /** The entries behind a report number: who logged what, when, where — and the downtime */
  getDetail: (params: Record<string, unknown>) =>
    api.get('/reports/detail', { params }).then((r) => r.data),
  /** One operator, one shift: where the time went, jobs, pieces, breaks, handovers */
  /** Operator time by item / lot / batch / piece / operator (job timers) */
  productionTime: (params: { groupBy: string; from?: string; to?: string; itemId?: string; woId?: string; operatorId?: string }) =>
    api.get('/reports/production-time', { params }).then((r) => r.data),
  operatorShift: (params: { operatorId: string; date: string; shiftId: string }) =>
    api.get('/reports/operator-shift', { params }).then((r) => r.data as import('@/types/shiftReports').OperatorShiftReport),
  /** One machine, one shift, hour by hour */
  machineHourly: (params: { machineId: string; date: string; shiftId: string }) =>
    api.get('/reports/machine-hourly', { params }).then((r) => r.data as import('@/types/shiftReports').MachineHourlyReport),
  /** The same report as an Excel file */
  /** The signed-in operator's own shift report (shop-floor screen) */
  myShift: (params: { date: string; shiftId: string }) =>
    api.get('/reports/my-shift', { params }).then((r) => r.data as import('@/types/shiftReports').OperatorShiftReport),
  shiftReportExcel: (kind: 'operator-shift' | 'machine-hourly' | 'my-shift', params: Record<string, string>) =>
    api.get(`/reports/${kind}`, { params: { ...params, format: 'xlsx' }, responseType: 'blob' }).then((r) => r.data as Blob),
}

// ─── Portal (Customer-facing) ─────────────────────────────────────────────────

export const portalApi = {
  login: (customerCode: string, accessToken: string) =>
    api.post('/portal/auth', { customerCode, accessToken }).then((r) => r.data),
  getOrders: () =>
    api.get('/portal/orders').then((r) => r.data),
  getOrder: (id: string) =>
    api.get(`/portal/orders/${id}`).then((r) => r.data),
  getInvoices: () =>
    api.get('/portal/invoices').then((r) => r.data),
  raiseComplaint: (data: unknown) =>
    api.post('/portal/complaints', data).then((r) => r.data),
}
