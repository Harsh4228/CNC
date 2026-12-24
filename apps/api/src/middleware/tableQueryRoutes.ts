import type { Request, Response, NextFunction } from 'express'
import { error } from '@/utils/response'

// Reject before a controller can run an unsupported (possibly unbounded) legacy query.
const routes = new Set([
  'admin/users', 'admin/audit-logs',
  'master/customers', 'master/vendors', 'master/employees', 'master/machines', 'master/items',
  'master/cost-heads', 'master/operations', 'master/routings', 'master/materials', 'master/tools',
  'master/gauges', 'master/cutting-inserts',
  'sales/rfq', 'sales/quotations', 'sales/orders', 'sales/complaints',
  'production/work-orders', 'production/job-cards', 'production/job-work/challans',
  'stores/stock', 'stores/lots', 'stores/ledger', 'stores/issuance', 'stores/material-requests',
  'stores/item-receipts', 'stores/item-lots', 'stores/item-stock-ledger',
  'procurement/purchase-orders', 'procurement/grn', 'procurement/debit-notes', 'procurement/rfqs',
  'quality/inspections', 'quality/ncr', 'quality/capa', 'quality/setting-approvals',
  'dispatch/notes', 'dispatch/dispatch-notes', 'dispatch/invoices', 'dispatch/credit-notes', 'dispatch/customer-returns',
  'finance/ar', 'finance/ap',
  'hr/employees', 'hr/productivity', 'hr/incentives', 'hr/training', 'hr/training-records',
  'maintenance/tickets', 'maintenance/pm-schedules', 'maintenance/spare-parts',
  'safety/incidents', 'safety/documents',
  'scrap/ledger', 'scrap/sales',
  'toolroom/fixture-assets', 'toolroom/fixtures', 'toolroom/issues', 'toolroom/gauge-issues', 'toolroom/calibration-logs',
  'engineering/drawings', 'engineering/nc-programs', 'engineering/ppap-documents',
  'ballooning/drawings',
  'cam/models',
])

export const supportsTableQueryRoute = (module: string, path: string) =>
  routes.has(`${module}${path.replace(/\/$/, '')}`) ||
  module === 'stores' && /^\/lots\/[^/]+\/pieces\/?$/.test(path)

/** Mounted alongside authentication, before the module router and its SQL handlers. */
export const tableQueryRouteGuard = (req: Request, res: Response, next: NextFunction) => {
  if (req.query.tableQuery === undefined) { next(); return }
  const module = req.baseUrl.split('/').filter(Boolean).at(-1) ?? ''
  if (req.method !== 'GET' || !supportsTableQueryRoute(module, req.path)) {
    error(res, 'tableQuery is not supported by this endpoint', 422)
    return
  }
  next()
}
