// Every permission a role can be given, grouped by module (Admin → Roles & Permissions shows this list).
// Permissions are defined in code because each one guards code (routes via requirePermission, screens via the web
// app's usePermissions); WHICH roles hold them is data (role_permissions), managed in the app.
//
// `defaults`: roles that get the permission when it first appears (access.service.ts syncCatalog) — they mirror
// the access each built-in role had before permissions became manageable. ADMIN always has every permission.

export interface PermissionDef {
  key: string
  label: string
  /** Built-in roles that start with it */
  defaults: string[]
}

export interface PermissionGroup {
  module: string
  label: string
  permissions: PermissionDef[]
}

const M = 'MANAGER', OP = 'OPERATOR', Q = 'QUALITY', SK = 'STORE_KEEPER', F = 'FINANCE', HR = 'HR', S = 'SAFETY'

export const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    module: 'dashboard', label: 'Dashboard',
    permissions: [
      { key: 'dashboard.view', label: 'Management dashboard', defaults: [M, F, HR, S] },
      { key: 'dashboard.owner', label: 'Owner dashboard & order pipeline', defaults: [M] },
    ],
  },
  {
    module: 'master', label: 'Master data',
    permissions: [
      // Customers are vendors (one list since migration 0074): these cover both
      { key: 'vendors.view', label: 'View vendors (customers and suppliers)', defaults: [M, SK, F] },
      { key: 'vendors.edit', label: 'Add / edit vendors (customers and suppliers)', defaults: [M] },
      { key: 'vendors.delete', label: 'Delete vendors (customers and suppliers)', defaults: [] },
      { key: 'machines.view', label: 'View machines', defaults: [M, OP, F] },
      { key: 'machines.edit', label: 'Add / edit machines & their PM schedules', defaults: [M] },
      { key: 'machines.delete', label: 'Delete machines', defaults: [] },
      { key: 'items.view', label: 'View items', defaults: [M] },
      { key: 'items.edit', label: 'Add / edit items, BOM, release items', defaults: [M] },
      { key: 'items.delete', label: 'Delete items', defaults: [] },
      { key: 'items.revert', label: 'Un-release items', defaults: [] },
      { key: 'operations.view', label: 'View operations', defaults: [M] },
      { key: 'operations.edit', label: 'Add / edit operations', defaults: [M] },
      { key: 'operations.delete', label: 'Delete operations', defaults: [] },
      { key: 'routings.view', label: 'View routings', defaults: [M] },
      { key: 'routings.edit', label: 'Edit & approve routings', defaults: [M] },
      { key: 'routings.revert', label: 'Revert routing approval', defaults: [] },
      { key: 'materials.view', label: 'View materials', defaults: [M, SK] },
      { key: 'materials.edit', label: 'Add / edit materials', defaults: [M, SK] },
      { key: 'materials.delete', label: 'Delete materials', defaults: [] },
      { key: 'tools.view', label: 'View tools', defaults: [M, OP] },
      { key: 'tools.edit', label: 'Add / edit tools', defaults: [M] },
      { key: 'tools.delete', label: 'Delete tools', defaults: [] },
      { key: 'gauges.view', label: 'View gauges', defaults: [M, Q] },
      { key: 'gauges.edit', label: 'Add / edit gauges', defaults: [M, Q] },
      { key: 'gauges.delete', label: 'Delete gauges', defaults: [] },
      { key: 'shifts.edit', label: 'Add / edit shifts', defaults: [M, HR] },
      { key: 'reject_reasons.edit', label: 'Add reject reasons', defaults: [M, Q] },
    ],
  },
  {
    module: 'costing', label: 'Costs & rates',
    permissions: [
      { key: 'costing.view', label: 'See costs, prices & rates everywhere (machine rates, cost heads, material / tool prices, money KPIs)', defaults: [M, F] },
      { key: 'costing.edit', label: 'Edit cost heads & machine-type rates', defaults: [M] },
      { key: 'costing.delete', label: 'Delete cost heads', defaults: [] },
    ],
  },
  {
    module: 'sales', label: 'Sales',
    permissions: [
      { key: 'sales.view', label: 'View RFQs, quotations & sales orders', defaults: [M, F] },
      { key: 'sales.edit', label: 'Create & edit RFQs, quotations & sales orders', defaults: [M] },
      { key: 'complaints.view', label: 'View & raise customer complaints', defaults: [M, F, Q] },
      { key: 'complaints.edit', label: 'Handle & close customer complaints', defaults: [M, Q] },
    ],
  },
  {
    // Paid per use, switched on by the super admin (platform/modules.ts PAID_EXTRAS); docs/chat-quotes.md
    module: 'chat_quotes', label: 'Chat quotations (CellMate)',
    permissions: [
      { key: 'chatquotes.view', label: 'See quote requests sent from CellMate', defaults: [M] },
      { key: 'chatquotes.edit', label: 'Work on quote requests and send quotations to CellMate', defaults: [M] },
      { key: 'chatquotes.connect', label: 'Connect / disconnect CellMate (QR pairing)', defaults: [] },
    ],
  },
  {
    module: 'engineering', label: 'Engineering',
    permissions: [
      { key: 'engineering.view', label: 'View drawings, NC programs & PPAP', defaults: [M] },
      { key: 'engineering.edit', label: 'Upload drawings, AI extraction, dimensions, process plans, NC programs', defaults: [M] },
      { key: 'engineering.approve', label: 'Approve drawings, verify dimensions, prove NC programs, PPAP documents', defaults: [M, Q] },
      { key: 'engineering.revert', label: 'Revert drawing approval / NC program release', defaults: [] },
    ],
  },
  {
    module: 'ballooning', label: 'Ballooning',
    permissions: [
      { key: 'ballooning.view', label: 'View ballooned drawings and download them', defaults: [M, Q] },
      { key: 'ballooning.edit', label: 'Upload drawings, place, number and edit balloons', defaults: [M, Q] },
    ],
  },
  {
    module: 'cam', label: 'CAM',
    permissions: [
      { key: 'cam.view', label: 'Open 3D models, make machining code and see the tool path', defaults: [M] },
      { key: 'cam.use', label: 'Upload 3D models and add the result to the item\'s route', defaults: [M] },
    ],
  },
  {
    module: 'procurement', label: 'Purchase',
    permissions: [
      { key: 'procurement.view', label: 'View purchase orders & GRNs', defaults: [M, SK, F] },
      { key: 'procurement.edit', label: 'Create & edit purchase orders, receive goods', defaults: [M, SK] },
      { key: 'procurement.approve', label: 'Send, cancel & close purchase orders', defaults: [M] },
    ],
  },
  {
    module: 'stores', label: 'Stores',
    permissions: [
      { key: 'stores.view', label: 'Stores screens (stock, lots, ledger)', defaults: [M, SK] },
      { key: 'stores.edit', label: 'Adjust lots, generate pieces, material returns', defaults: [M, SK] },
      { key: 'stores.issue', label: 'Issue material to jobs', defaults: [M, SK, OP] },
      { key: 'stores.requests', label: 'Issue / reject material requests from the shop floor', defaults: [M, SK] },
    ],
  },
  {
    module: 'production', label: 'Production',
    permissions: [
      { key: 'production.view', label: 'Production screens (batches, job cards, scheduling)', defaults: [M, OP] },
      { key: 'production.edit', label: 'Pla batches & assign job cards', defaults: [M] },
    ],
  },
  {
    module: 'shopfloor', label: 'Shop floor',
    permissions: [
      { key: 'shopfloor.view', label: 'Scan job cards & see job status', defaults: [M, OP, Q] },
      { key: 'shopfloor.operate', label: 'Run jobs: start / pause / complete, log pieces & downtime', defaults: [M, OP] },
      { key: 'shopfloor.approve_own_setup', label: 'Approve own first piece / setting (setter, programmer) — no QC wait', defaults: [M] },
    ],
  },
  {
    module: 'quality', label: 'Quality',
    permissions: [
      { key: 'quality.view', label: 'Quality screens (inspections, NCR, CAPA, setting approvals)', defaults: [M, Q] },
      { key: 'quality.edit', label: 'Inspections, first-piece approval, NCR, CAPA, approve setting approvals', defaults: [M, Q] },
      { key: 'quality.setting_request', label: 'Raise setting approvals', defaults: [M, Q, OP] },
    ],
  },
  {
    module: 'toolroom', label: 'Tool room',
    permissions: [
      { key: 'toolroom.view', label: 'Tool room screens (tool crib, gauges, fixtures)', defaults: [M, OP, Q] },
      { key: 'toolroom.edit', label: 'Issue / return tools, manage fixtures', defaults: [M] },
      { key: 'toolroom.gauges', label: 'Issue, return & calibrate gauges', defaults: [M, Q] },
    ],
  },
  {
    module: 'maintenance', label: 'Maintenance',
    permissions: [
      { key: 'maintenance.view', label: 'Maintenance screens (tickets, PM schedule, spare parts)', defaults: [M] },
      { key: 'maintenance.report', label: 'Report breakdowns (raise tickets)', defaults: [M, OP, Q, S] },
      { key: 'maintenance.edit', label: 'Work tickets, PM schedules, add / edit spare parts', defaults: [M] },
      { key: 'maintenance.spares_view', label: 'View spare parts stock', defaults: [M, SK, F] },
      { key: 'maintenance.spares_issue', label: 'Issue & adjust spare parts', defaults: [M, SK] },
    ],
  },
  {
    module: 'tags', label: 'Tags',
    permissions: [
      { key: 'tags.view', label: 'Lot and batch tags: pick an item, lot or batch and print its tags', defaults: [M, Q, SK] },
      { key: 'tags.manage', label: 'Change the form number printed on every tag', defaults: [M] },
    ],
  },
  {
    module: 'scrap', label: 'Scrap',
    permissions: [
      { key: 'scrap.view', label: 'Scrap screens (stock, per-order scrap, sales, ledger)', defaults: [M, SK, F] },
      { key: 'scrap.sell', label: 'Record scrap sales', defaults: [M, SK] },
      { key: 'scrap.manage', label: 'Scrap types & prices, stock adjustments', defaults: [M] },
    ],
  },
  {
    module: 'dispatch', label: 'Dispatch',
    permissions: [
      { key: 'dispatch.view', label: 'Dispatch screens (finished goods, dispatch notes)', defaults: [M, F] },
      { key: 'dispatch.edit', label: 'Dispatch notes, hold / release finished goods', defaults: [M] },
      { key: 'dispatch.fg_create', label: 'Book finished goods', defaults: [M, Q] },
    ],
  },
  {
    module: 'finance', label: 'Finance',
    permissions: [
      { key: 'finance.view', label: 'Invoices, receivables, payables (vendor bills) & cost analysis', defaults: [M, F] },
      { key: 'finance.edit', label: 'Create invoices, enter vendor bills, record payments and refunds', defaults: [M, F] },
      { key: 'finance.export', label: 'Export to Tally', defaults: [F] },
    ],
  },
  {
    module: 'hr', label: 'HR',
    permissions: [
      { key: 'hr.view', label: 'Employees, attendance, productivity, incentives & training', defaults: [M, HR] },
      { key: 'hr.edit', label: 'Mark attendance, certifications, training records, calculate incentives', defaults: [M, HR] },
      { key: 'hr.employees', label: 'Add / edit employees, their logins & passwords', defaults: [HR] },
      { key: 'hr.approve', label: 'Approve & pay incentives', defaults: [M] },
      { key: 'hr.pii', label: 'See personal data (Aadhaar, bank details, incentive amounts)', defaults: [HR] },
    ],
  },
  {
    module: 'safety', label: 'Safety',
    permissions: [
      { key: 'safety.view', label: 'Safety screens (incidents, documents)', defaults: [M, S] },
      { key: 'safety.edit', label: 'Investigate & close incidents, safety documents', defaults: [M, S] },
    ],
  },
  {
    module: 'reports', label: 'Reports',
    permissions: [
      { key: 'reports.view', label: 'Reports (OEE, order progress, quality, cost, production, downtime)', defaults: [M, F] },
    ],
  },
  {
    module: 'admin', label: 'Administration',
    permissions: [
      { key: 'admin.users', label: 'Manage users (create, change role, reset password, deactivate)', defaults: [] },
      { key: 'admin.audit', label: 'View audit logs', defaults: [] },
      { key: 'admin.settings', label: 'System settings', defaults: [] },
      { key: 'admin.permanentDelete', label: 'Delete records permanently (asks for the password; records in use stay)', defaults: [] },
      { key: 'access.manage', label: 'Manage roles & permissions', defaults: [] },
    ],
  },
]

export const ALL_PERMISSIONS = PERMISSION_GROUPS.flatMap(g => g.permissions)
export const PERMISSION_KEYS = new Set(ALL_PERMISSIONS.map(p => p.key))

/**
 * A role holding any of these can create users or change roles / permissions. Only an Admin may assign such a
 * role or edit the accounts that have one — otherwise e.g. HR could make itself Admin.
 */
export const PRIVILEGED_PERMISSIONS = ['admin.users', 'access.manage', 'hr.employees', 'admin.permanentDelete'] as const
