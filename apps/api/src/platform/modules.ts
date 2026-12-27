// Modules a company can be given (Super admin → Company → Modules).
//
// A module is a permission group of the role catalog (modules/access/permissions.ts) plus a few features that are
// not permissions (customer portal, AI). A company's users only ever hold permissions of the modules it has
// (rolePermissions.ts intersects every role with them), so menus, screens, buttons and requirePermission checks
// all follow the company's modules without any extra code in the modules themselves.
import { PERMISSION_GROUPS } from '@/modules/access/permissions'

export interface ModuleDef {
  key: string
  label: string
  description: string
  /** Always on: the app does not work without it */
  core?: boolean
}

const DESCRIPTIONS: Record<string, string> = {
  dashboard: 'Management and owner dashboards',
  master: 'Customers, vendors, machines, items, routings, materials, tools, gauges, shifts',
  costing: 'Machine rates, cost heads and every price / cost on screen',
  sales: 'RFQs, quotations, sales orders, customer complaints',
  chat_quotes: 'Quote requests from the CellMate chat app (2D drawing, 3D model) priced here, quotation PDF sent back to the chat. Paid per quote + AI used',
  engineering: 'Drawings, dimensions, process planning, NC programs',
  tags: 'Lot and batch tags on A4: raw material, finish machining, in-process, OK, rework and rejection',
  ballooning: 'Upload a drawing, balloon every dimension, edit the numbers and download it',
  cam: 'Machining code from a STEP 3D model: turning and drilling, with tool path preview',
  procurement: 'Purchase requests, purchase orders, vendor follow-up',
  stores: 'Material stock, GRN, issues, material requests',
  production: 'Batches, planning board, job cards, live board',
  shopfloor: 'Operator tablet panel: tasks, timers, pieces, measurements',
  quality: 'Inspections, first-off, NCR, quality reports',
  toolroom: 'Tool and insert stock, tool life, regrinds',
  maintenance: 'Breakdowns, preventive maintenance, spares',
  scrap: 'Scrap types, scrap stock and sales',
  dispatch: 'Packing, dispatch notes, invoices',
  finance: 'Shop costs, receivables, Tally export',
  hr: 'Employees, attendance, skills, PINs',
  safety: 'Incidents, permits, safety checks',
  reports: 'OEE and production reports',
  admin: 'Users, roles & permissions, company settings, audit log',
}

const CORE = new Set(['dashboard', 'master', 'admin'])

export const MODULES: ModuleDef[] = [
  ...PERMISSION_GROUPS.map(g => ({
    key: g.module,
    label: g.label,
    description: DESCRIPTIONS[g.module] ?? g.label,
    core: CORE.has(g.module) || undefined,
  })),
  { key: 'portal', label: 'Customer portal', description: 'Customers sign in to follow their orders and dispatches' },
  { key: 'ai', label: 'AI drawing reading', description: 'Reads drawings, plans processes and writes NC programs with AI (uses AI credits)' },
  {
    key: 'machine_connect', label: 'Machine connection',
    description: 'Machines report running / idle / alarm and their part count: real run time in OEE, stops without a reason, alarm tickets',
  },
  { key: 'whatsapp', label: 'WhatsApp alerts', description: 'Breakdowns, dispatches, payment reminders and a daily summary on WhatsApp (each message is charged by WhatsApp)' },
]

export const MODULE_KEYS = new Set(MODULES.map(m => m.key))
export const CORE_MODULES = MODULES.filter(m => m.core).map(m => m.key)
/** What a newly approved company gets unless the super admin changes it */
/** Switched on per company by the super admin, never by default: paid per use, or needs connectors on the machines */
const PAID_EXTRAS = new Set(['ai', 'whatsapp', 'machine_connect', 'chat_quotes'])
export const DEFAULT_MODULES = MODULES.filter(m => !PAID_EXTRAS.has(m.key)).map(m => m.key)

/** permission key → its module */
const MODULE_OF_PERMISSION = new Map(PERMISSION_GROUPS.flatMap(g => g.permissions.map(p => [p.key, g.module] as const)))
export const moduleOfPermission = (permission: string) => MODULE_OF_PERMISSION.get(permission)

/** Stored list → the modules in force (unknown keys dropped, core always added). */
export const effectiveModules = (stored: readonly string[] | null | undefined): Set<string> =>
  new Set([...CORE_MODULES, ...(stored ?? []).filter(k => MODULE_KEYS.has(k))])
