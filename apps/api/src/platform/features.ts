// Features inside modules (Super admin → Company → Modules → a module's features). A company can have a module but
// not all of its screens — e.g. Sales with quotations but without sales orders.
//
// A feature that is switched off:
//   - disappears from the menu and its screens open the 403 page (web app: company.disabledFeatures);
//   - refuses every change on its API paths (POST / PUT / PATCH / DELETE → 403 FEATURE_DISABLED);
//   - stays readable (GET), because other screens look its records up — a batch still shows its sales order.
// Paths are prefixes: `web` of the web app's routes, `api` of the API under /api/v1.
// Features of a module that is off are off anyway; `required` ones cannot be switched off (others depend on them).

export interface FeatureDef {
  key: string
  module: string
  label: string
  web: string[]
  api: string[]
  required?: boolean
}

const f = (module: string, key: string, label: string, web: string[], api: string[] = web, required?: boolean): FeatureDef =>
  ({ key: `${module}.${key}`, module, label, web, api, ...(required ? { required } : {}) })

export const FEATURES: FeatureDef[] = [
  // Master data
  // Customers and vendors are one list: /master/customers is the sales screens' view of the same records
  f('master', 'vendors', 'Vendors (customers and suppliers)', ['/master/vendors', '/master/customers']),
  f('master', 'machines', 'Machines & cost heads', ['/master/machines', '/master/cost-heads'], ['/master/machines', '/master/cost-heads', '/master/machine-type-rates', '/master/machine-types'], true),
  f('master', 'items', 'Items', ['/master/items'], ['/master/items'], true),
  f('master', 'operations', 'Operations', ['/master/operations']),
  f('master', 'routings', 'Routings', ['/master/routings', '/master/outside'], ['/master/routings', '/master/routing-operations', '/master/outside', '/engineering/work-instructions']),
  f('master', 'materials', 'Materials', ['/master/materials']),
  f('master', 'tools', 'Tools', ['/master/tools']),
  f('master', 'gauges', 'Gauges', ['/master/gauges']),
  f('master', 'inserts', 'Inserts', ['/master/cutting-inserts']),
  f('master', 'shifts', 'Shifts', ['/master/shifts'], ['/master/shifts'], true),

  // Sales
  f('sales', 'rfq', 'RFQs', ['/sales/rfq']),
  f('sales', 'quick-quotes', 'Quote items (rough quotations for leads)', ['/sales/quick-quotes']),
  f('sales', 'quotations', 'Quotations', ['/sales/quotations'], ['/sales/quotations', '/sales/quote-terms', '/sales/costing-settings']),
  f('sales', 'orders', 'Sales orders', ['/sales/orders']),
  f('sales', 'delivery-schedule', 'Delivery schedules', ['/sales/delivery-schedule']),
  f('sales', 'complaints', 'Customer complaints', ['/sales/complaints']),

  // Chat quotations (CellMate)
  f('chat_quotes', 'requests', 'Quote requests from chat', ['/sales/chat-quotes'], ['/chat-quotes/requests']),
  f('chat_quotes', 'link', 'CellMate connection (QR pairing)', ['/admin/cellmate'], ['/chat-quotes/link'], true),

  // Engineering
  f('engineering', 'drawings', 'Drawings & dimensions', ['/engineering/drawings'], ['/engineering/drawings', '/engineering/items-from-drawing', '/engineering/drawing-queries']),
  f('engineering', 'nc-programs', 'NC programs', ['/engineering/nc-programs']),
  f('engineering', 'ppap', 'PPAP', ['/engineering/ppap'], ['/engineering/ppap-documents']),

  // Ballooning
  f('ballooning', 'drawings', 'Ballooned drawings', ['/ballooning']),

  // Tags
  f('tags', 'tags', 'Lot and batch tags', ['/tags']),

  // CAM
  f('cam', 'models', 'Code from 3D models', ['/cam']),
  f('cam', 'tool-library', 'CAM tool library', ['/cam/tool-library']),
  f('cam', 'fixtures', 'CAM fixtures', ['/cam/fixtures']),

  // Procurement
  f('procurement', 'purchase-orders', 'Purchase orders', ['/procurement/purchase-orders']),
  f('procurement', 'grn', 'Goods receipt (GRN)', ['/procurement/grn']),
  f('procurement', 'debit-notes', 'Debit notes', ['/procurement/debit-notes']),
  f('procurement', 'rfqs', 'Purchase RFQs', ['/procurement/rfqs']),

  // Production
  f('production', 'live', 'Live board', ['/production/live', '/live'], ['/production/live']),
  f('production', 'work-orders', 'Batches', ['/production/work-orders']),
  f('production', 'job-cards', 'Job cards', ['/production/job-cards']),
  f('production', 'machine-queues', 'Machine queues', ['/production/machine-queues']),
  f('production', 'scheduling', 'Scheduling & capacity', ['/production/scheduling'], ['/production/scheduling', '/production/capacity']),
  f('production', 'job-work', 'Job work challans & ITC-04', ['/production/job-work']),

  // Stores
  f('stores', 'inward', 'Item inward', ['/stores/item-inward'], ['/stores/item-receipts']),
  f('stores', 'stock', 'Stock & lots', ['/stores/stock', '/stores/lots'], ['/stores/stock', '/stores/item-stock', '/stores/lots', '/stores/item-lots']),
  f('stores', 'overview', 'Stock overview & value', ['/stores/overview'], ['/stores/stock-overview', '/stores/reorder-levels']),
  f('stores', 'counts', 'Physical stock count', ['/stores/counts'], ['/stores/stock-counts']),
  f('stores', 'bar-cut', 'Cut bars', ['/stores/bar-cut'], ['/stores/bar-cuts']),
  f('stores', 'requests', 'Material requests', ['/stores/requests'], ['/stores/material-requests']),
  f('stores', 'issuance', 'Issuance & returns', ['/stores/issuance'], ['/stores/issuance', '/stores/item-issues', '/stores/returns']),
  f('stores', 'ledger', 'Ledger', ['/stores/ledger'], ['/stores/ledger', '/stores/item-ledger', '/stores/item-stock-ledger']),

  // Scrap
  f('scrap', 'stock', 'Scrap stock', ['/scrap/stock'], ['/scrap/stock', '/scrap/adjustments']),
  f('scrap', 'orders', 'Scrap by sales order', ['/scrap/orders']),
  f('scrap', 'sales', 'Scrap sales (with their tax invoice)', ['/dispatch/scrap-sales', '/scrap/sales'], ['/scrap/sales']),
  f('scrap', 'ledger', 'Scrap ledger', ['/scrap/ledger']),
  f('scrap', 'types', 'Scrap types', ['/scrap/types']),

  // Quality
  f('quality', 'inspections', 'Inspections', ['/quality/inspections']),
  f('quality', 'piece-inspection', 'Piece-wise inspection', ['/quality/piece-inspection'], ['/quality/lots', '/quality/piece-measurements', '/quality/pieces']),
  f('quality', 'first-off', 'First-off approval', ['/quality/first-off'], ['/quality/first-piece-approvals']),
  f('quality', 'piece-records', 'Piece records & traceability', ['/quality/pieces'], ['/quality/traceability']),
  f('quality', 'stock-check', 'Stock check (reject pieces from a received lot, hold, release)', ['/quality/stock-check'], ['/quality/desk/stock']),
  f('quality', 'production-check', 'Production check (every piece by setup: readings, OK / rework / reject, move)', ['/quality/production-check', '/quality/decisions', '/quality/rework'], ['/quality/desk/production', '/quality/decisions', '/quality/rework']),
  f('quality', 'setting-approval', 'Setting approval', ['/quality/setting-approval'], ['/quality/setting-approvals']),
  f('quality', 'spc', 'SPC / Cpk', ['/quality/spc']),
  f('quality', 'ncr', 'NCR', ['/quality/ncr']),
  f('quality', 'capa', 'CAPA', ['/quality/capa']),

  // Tool room
  f('toolroom', 'stock', 'Tooling stock', ['/toolroom/stock']),
  f('toolroom', 'insert-issues', 'Insert issue register (issue, good back, scrap back)', ['/toolroom/insert-issues']),
  f('toolroom', 'usage', 'Tooling usage (movements, on machines, operator changes)', ['/toolroom/usage']),
  f('toolroom', 'crib', 'Tool crib', ['/toolroom/crib'], ['/toolroom/tools', '/toolroom/issues']),
  f('toolroom', 'consumption', 'Tooling consumption (used / rejected by item, operator, machine, with cost)', ['/toolroom/consumption']),
  f('toolroom', 'gauges', 'Gauges & calibration', ['/toolroom/gauges'], ['/toolroom/gauges', '/toolroom/gauge-issues', '/toolroom/calibration-logs']),
  f('toolroom', 'fixtures', 'Fixture assets', ['/toolroom/fixtures'], ['/toolroom/fixtures', '/toolroom/fixture-assets']),

  // Maintenance
  f('maintenance', 'tickets', 'Breakdown tickets', ['/maintenance/tickets']),
  f('maintenance', 'pm', 'Preventive maintenance', ['/maintenance/pm-schedule'], ['/maintenance/pm-schedules']),
  f('maintenance', 'spares', 'Spare parts', ['/maintenance/spare-parts']),

  // Dispatch
  f('dispatch', 'finished-goods', 'Finished goods', ['/dispatch/finished-goods']),
  f('dispatch', 'outward', 'Outward register (everything that left)', ['/dispatch/outward']),
  f('dispatch', 'notes', 'Dispatch notes', ['/dispatch/notes']),
  f('dispatch', 'invoices', 'Invoices', ['/dispatch/invoices']),
  f('dispatch', 'credit-notes', 'Credit notes', ['/dispatch/credit-notes']),
  // Rejects & Returns uses the stores / production endpoints that settle rejected goods (no API prefix of its own)
  f('dispatch', 'rejects', 'Rejects & returns (settle rejected goods)', ['/dispatch/rejects'], []),
  f('dispatch', 'return-challans', 'Return challans (material sent back as it is)', ['/dispatch/return-challans']),
  f('dispatch', 'customer-returns', 'Customer returns', ['/dispatch/customer-returns']),

  // Finance
  f('finance', 'ar', 'Accounts receivable', ['/finance/ar']),
  f('finance', 'ap', 'Accounts payable (vendor bills and payments)', ['/finance/ap']),
  f('finance', 'cost-analysis', 'Cost analysis', ['/finance/cost-analysis']),
  f('finance', 'shop-costs', 'Shop costs', ['/finance/shop-costs']),
  f('finance', 'tally', 'Tally export', ['/finance/tally'], ['/finance/export']),

  // HR
  f('hr', 'attendance', 'Attendance', ['/hr/attendance']),
  f('hr', 'salary', 'Salary', ['/hr/salary']),
  f('hr', 'productivity', 'Productivity', ['/hr/productivity']),
  f('hr', 'incentives', 'Incentives', ['/hr/incentives']),
  f('hr', 'training', 'Training', ['/hr/training'], ['/hr/training', '/hr/training-records']),

  // Safety
  f('safety', 'incidents', 'Incidents', ['/safety/incidents']),
  f('safety', 'documents', 'Safety documents', ['/safety/documents']),
]

export const FEATURE_KEYS = new Set(FEATURES.map(x => x.key))
const REQUIRED = new Set(FEATURES.filter(x => x.required).map(x => x.key))

/** Stored list → the features really switched off (unknown and required ones dropped). */
export const effectiveDisabled = (stored: readonly string[] | null | undefined): Set<string> =>
  new Set((stored ?? []).filter(k => FEATURE_KEYS.has(k) && !REQUIRED.has(k)))

const startsWithPath = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`)

/** The switched-off feature an API path belongs to, if any (path relative to /api/v1). */
export const disabledFeatureOf = (path: string, disabled: ReadonlySet<string>): FeatureDef | null => {
  if (!disabled.size) return null
  return FEATURES.find(x => disabled.has(x.key) && x.api.some(p => startsWithPath(path, p))) ?? null
}
