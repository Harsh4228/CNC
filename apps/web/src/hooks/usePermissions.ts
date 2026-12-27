import { useAuth } from './useAuth'

// Screens ask by module ("can open Sales", "can edit Items"); the answer comes from the signed-in user's
// permissions, which Admin → Roles & Permissions manages per role (keys defined in the API:
// modules/access/permissions.ts). A module listed with several keys opens with ANY of them.

/** Module (menu / route) → permission(s) needed to open it */
const VIEW: Record<string, string | string[]> = {
  dashboard: 'dashboard.view',
  'dashboard/owner': 'dashboard.owner',
  // Customers are vendors (one list)
  'master/customers': 'vendors.view',
  'master/vendors': 'vendors.view',
  'master/machines': 'machines.view',
  'master/cost-heads': 'costing.view',
  'master/items': 'items.view',
  'master/operations': 'operations.view',
  'master/routings': 'routings.view',
  'master/materials': 'materials.view',
  'master/tools': 'tools.view',
  'master/gauges': 'gauges.view',
  'master/shifts': 'shifts.edit',
  /** The "Master Data" menu group: open when any of its screens is */
  master: ['vendors.view', 'machines.view', 'items.view', 'operations.view', 'routings.view',
    'materials.view', 'tools.view', 'gauges.view', 'costing.view', 'shifts.edit'],
  sales: 'sales.view',
  'sales/complaints': 'complaints.view',
  'sales/chat-quotes': 'chatquotes.view',
  /** The "Sales" menu group */
  'sales-group': ['sales.view', 'complaints.view', 'chatquotes.view'],
  engineering: 'engineering.view',
  procurement: 'procurement.view',
  ballooning: 'ballooning.view',
  tags: 'tags.view',
  cam: 'cam.view',
  stores: 'stores.view',
  /** The "Stores" menu group */
  'stores-group': ['stores.view', 'stores.requests'],
  'stores/requests': 'stores.requests',
  scrap: 'scrap.view',
  production: 'production.view',
  shopfloor: 'shopfloor.operate',
  quality: 'quality.view',
  toolroom: 'toolroom.view',
  maintenance: 'maintenance.view',
  dispatch: 'dispatch.view',
  finance: 'finance.view',
  hr: 'hr.view',
  'hr/employees': ['hr.view', 'hr.employees'],
  safety: 'safety.view',
  reports: 'reports.view',
  admin: ['admin.users', 'admin.audit', 'admin.settings', 'access.manage', 'chatquotes.connect'],
  'admin/cellmate': 'chatquotes.connect',
  'admin/users': 'admin.users',
  'admin/audit-logs': 'admin.audit',
  'admin/settings': 'admin.settings',
  'admin/roles': 'access.manage',
}

/** Module → permission(s) needed to change things in it */
const EDIT: Record<string, string | string[]> = {
  'master/customers': 'vendors.edit',
  'master/vendors': 'vendors.edit',
  'master/machines': 'machines.edit',
  'master/cost-heads': 'costing.edit',
  'master/items': 'items.edit',
  'master/operations': 'operations.edit',
  'master/routings': 'routings.edit',
  'master/materials': 'materials.edit',
  'master/tools': 'tools.edit',
  'master/gauges': 'gauges.edit',
  'master/shifts': 'shifts.edit',
  'hr/employees': 'hr.employees',
  sales: 'sales.edit',
  engineering: 'engineering.edit',
  ballooning: 'ballooning.edit',
  cam: 'cam.use',
  procurement: 'procurement.edit',
  stores: 'stores.edit',
  production: 'production.edit',
  quality: 'quality.edit',
  toolroom: 'toolroom.edit',
  maintenance: 'maintenance.edit',
  dispatch: 'dispatch.edit',
  finance: 'finance.edit',
  hr: 'hr.edit',
  safety: 'safety.edit',
  admin: ['admin.users', 'admin.settings', 'access.manage'],
}

const asList = (v: string | string[]) => (Array.isArray(v) ? v : [v])

export function usePermissions() {
  const { user } = useAuth()
  const isAdmin = user?.role === 'ADMIN'
  const granted = new Set(user?.permissions ?? [])

  /**
   * Does the user's role hold this permission (e.g. 'sales.edit')? The server sends every role's list — Admin's
   * too — already limited to the modules the company has, so the list alone decides (Admin no longer means
   * "everything": a module the company does not have stays hidden for Admin as well).
   */
  const can = (permission: string): boolean => !!user && granted.has(permission)
  const canAny = (...permissions: string[]): boolean => permissions.some(can)

  const canAccess = (module: string): boolean => {
    if (!user) return false
    // OPERATOR role always has the shopfloor — even if the DB permission wasn't seeded
    if (module === 'shopfloor' && user.role === 'OPERATOR') return user.company?.modules.includes('shopfloor') ?? true
    const needed = VIEW[module]
    if (!needed) return true // screens without a permission: any signed-in staff
    return canAny(...asList(needed))
  }

  const canEdit = (module: string): boolean => {
    if (!user) return false
    const needed = EDIT[module]
    if (!needed) return isAdmin
    return canAny(...asList(needed))
  }

  return {
    can,
    canAny,
    canAccess,
    canEdit,
    isAdmin,
    isManager: user?.role === 'MANAGER',
    isOperator: user?.role === 'OPERATOR',
    isQuality: user?.role === 'QUALITY',
    isFinance: user?.role === 'FINANCE',
    isHR: user?.role === 'HR',
    isSafety: user?.role === 'SAFETY',
    isStoreKeeper: user?.role === 'STORE_KEEPER',
  }
}

/** First screen the user may open — where a sign-in lands when the dashboard isn't theirs. */
export const HOME_CANDIDATES: { path: string; module: string }[] = [
  { path: '/dashboard', module: 'dashboard' },
  { path: '/shopfloor', module: 'shopfloor' },
  { path: '/sales/quotations', module: 'sales' },
  { path: '/production/work-orders', module: 'production' },
  { path: '/quality/inspections', module: 'quality' },
  { path: '/stores/stock', module: 'stores' },
  { path: '/scrap/stock', module: 'scrap' },
  { path: '/procurement/purchase-orders', module: 'procurement' },
  { path: '/engineering/drawings', module: 'engineering' },
  { path: '/ballooning', module: 'ballooning' },
  { path: '/tags', module: 'tags' },
  { path: '/cam', module: 'cam' },
  { path: '/master/items', module: 'master/items' },
  { path: '/maintenance/tickets', module: 'maintenance' },
  { path: '/dispatch/finished-goods', module: 'dispatch' },
  { path: '/finance/ar', module: 'finance' },
  { path: '/finance/ap', module: 'finance' },
  { path: '/hr/employees', module: 'hr/employees' },
  { path: '/safety/incidents', module: 'safety' },
  { path: '/reports/oee', module: 'reports' },
  { path: '/admin/roles', module: 'admin/roles' },
  { path: '/admin/users', module: 'admin/users' },
]

/** Where to send a user after signing in (customers → portal, operators → shop floor, else first allowed screen). */
export function homePathFor(user: { role: string; permissions?: string[] } | null | undefined): string {
  if (!user) return '/login'
  if (user.role === 'CUSTOMER') return '/portal/orders'
  if (user.role === 'OPERATOR') return '/shopfloor'
  if (user.role === 'ADMIN') return '/dashboard'
  const granted = new Set(user.permissions ?? [])
  const allowed = (module: string) => {
    const needed = VIEW[module]
    return !needed || asList(needed).some((p) => granted.has(p))
  }
  return HOME_CANDIDATES.find((c) => allowed(c.module))?.path ?? '/profile'
}

/** Is this screen part of a feature the company does not have (Super admin → Company → features)? */
export const isHiddenPath = (hiddenPaths: readonly string[] | undefined, path: string | undefined | null) =>
  !!path && !!hiddenPaths?.some((p) => path === p || path.startsWith(`${p}/`) || path.startsWith(`${p}?`))

export function useHiddenPath() {
  const { user } = useAuth()
  const hidden = user?.company?.hiddenPaths
  return (path: string | undefined | null) => isHiddenPath(hidden, path)
}
