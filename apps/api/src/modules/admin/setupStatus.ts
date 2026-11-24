// Setup checklist of a new company (dashboard card for its admin): what a shop needs before the first job runs,
// in the order of the user guide (/guide, Part B and C). Each step is done when the data exists — nothing to tick
// by hand, nothing stored. Steps of a module or screen the company's plan leaves out are not shown.
import { and, count, eq, gt, ne } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import type { SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  machines, machineCosts, items, operations, itemRoutings, shifts, users, shopCosts, customers, vendors, materials,
  tools, cuttingInserts, gauges,
} from '@/db/schema'
import { currentTenant } from '@/platform/context'
import { getTenantSettings } from './tenantSettings'
import { getHelpVideos } from './firstWeek'

export type SetupGroup = 'company' | 'costs' | 'masters' | 'part'

export interface SetupStep {
  key: string
  group: SetupGroup
  label: string
  /** What to do, in one line */
  hint: string
  /** Why it is needed before the first job */
  why: string
  href: string
  /** Section of the user guide (/guide/index.html#<guide>) */
  guide: string
  /** Not needed by every shop: shown, but not counted */
  optional?: boolean
  done: boolean
  /** How-to video linked by the platform (Super admin → Branding → Help videos) */
  videoUrl?: string | null
}

const exists = async (table: PgTable, where?: SQL) =>
  Number((await db.select({ n: count() }).from(table).where(where))[0]?.n ?? 0) > 0

export const setupStatus = async (): Promise<{ steps: SetupStep[]; done: number; total: number }> => {
  const t = currentTenant()
  // A step shows only when its module is in the plan and its screen is not switched off
  const on = (module: string, feature?: string) => t.modules.has(module) && !(feature && t.disabledFeatures.has(feature))

  const [settings, shiftsOk, staffOk, machinesOk, machineCostsOk, shopCostsOk, customersOk, vendorsOk, operationsOk,
    materialsOk, toolsOk, insertsOk, gaugesOk, itemsOk, routingsOk] = await Promise.all([
    getTenantSettings(),
    exists(shifts, eq(shifts.isActive, true)),
    // Someone besides the first admin has a login
    db.select({ n: count() }).from(users).where(and(eq(users.isActive, true), ne(users.role, 'CUSTOMER')))
      .then(r => Number(r[0]?.n ?? 0) > 1),
    exists(machines, eq(machines.isActive, true)),
    exists(machineCosts, gt(machineCosts.amount, '0')),
    on('finance', 'finance.shop-costs') ? exists(shopCosts, eq(shopCosts.isActive, true)) : false,
    exists(customers, eq(customers.isActive, true)),
    exists(vendors, eq(vendors.isActive, true)),
    exists(operations, eq(operations.isActive, true)),
    exists(materials, eq(materials.isActive, true)),
    exists(tools, eq(tools.isActive, true)),
    exists(cuttingInserts, eq(cuttingInserts.isActive, true)),
    exists(gauges, eq(gauges.isActive, true)),
    exists(items),
    exists(itemRoutings),
  ])

  const all: (SetupStep & { show: boolean })[] = [
    // ── Your company ──
    { key: 'company', group: 'company', label: 'Company details', show: true,
      hint: 'Name, GST number, address and logo', why: 'Printed on every quote, dispatch note and invoice',
      href: '/admin/settings', guide: 'b2', done: !!(settings.company_name && settings.gst_number && settings.address) },
    { key: 'shifts', group: 'company', label: 'Shifts', show: on('master', 'master.shifts'),
      hint: 'Working hours and breaks of each shift', why: 'Planning, operator reports and OEE use the shift hours',
      href: '/master/shifts', guide: 'b3', done: shiftsOk },
    { key: 'staff', group: 'company', label: 'Team and logins', show: true,
      hint: 'Add employees; operators get a tablet PIN', why: 'Nobody but you can sign in until they have a login',
      href: t.modules.has('hr') ? '/hr/employees' : '/admin/users', guide: 'b6', done: staffOk },
    // ── Machines and costs ──
    { key: 'machines', group: 'costs', label: 'Machines', show: true,
      hint: 'Every machine with its type, size and purchase cost', why: 'Routings, planning and the operator tablet need them',
      href: '/master/machines', guide: 'b4', done: machinesOk },
    { key: 'machine-costs', group: 'costs', label: 'Machine running costs', show: true,
      hint: 'Open a machine → Cost heads: power, labour, maintenance…', why: 'Gives each machine its ₹ per hour rate for quotes',
      href: '/master/machines', guide: 'b4', done: machineCostsOk },
    { key: 'shop-costs', group: 'costs', label: 'Shop costs (overhead)', show: on('finance', 'finance.shop-costs'),
      hint: 'Rent, salaries, office power… in ₹ per month', why: 'Quotes add this overhead to every piece',
      href: '/finance/shop-costs', guide: 'b5', done: shopCostsOk },
    // ── Master data ──
    { key: 'customers', group: 'masters', label: 'Customers', show: on('master', 'master.customers'),
      hint: 'Who you make parts for, with GST and credit days', why: 'Items, quotes and orders belong to a customer',
      href: '/master/customers', guide: 'b7', done: customersOk },
    { key: 'vendors', group: 'masters', label: 'Vendors', show: on('master', 'master.vendors'), optional: true,
      hint: 'Suppliers of material and outside work (plating, heat treatment)', why: 'Needed for purchase orders and outside operations',
      href: '/master/vendors', guide: 'b7', done: vendorsOk },
    { key: 'operations', group: 'masters', label: 'Operations', show: on('master', 'master.operations'),
      hint: 'Turning, milling, drilling, inspection… the steps you perform', why: 'A routing is built from these steps',
      href: '/master/operations', guide: 'b8', done: operationsOk },
    { key: 'materials', group: 'masters', label: 'Materials', show: on('master', 'master.materials'),
      hint: 'Bar, castings and consumables with their price', why: 'Quotes charge material from this price',
      href: '/master/materials', guide: 'b9', done: materialsOk },
    { key: 'tooling', group: 'masters', label: 'Tools and inserts',
      show: on('master', 'master.tools') || on('master', 'master.inserts'),
      hint: 'Cutters and inserts with cost and life', why: 'Routings pick tools; tool cost per piece goes into quotes',
      href: on('master', 'master.tools') ? '/master/tools' : '/master/cutting-inserts', guide: 'b10', done: toolsOk || insertsOk },
    { key: 'gauges', group: 'masters', label: 'Gauges', show: on('master', 'master.gauges'), optional: true,
      hint: 'Measuring instruments with calibration dates', why: 'Quality checks name the gauge to use',
      href: '/master/gauges', guide: 'b10', done: gaugesOk },
    // ── Your first part ──
    { key: 'items', group: 'part', label: 'First item', show: true,
      hint: 'A part you make, with its drawing and material', why: 'Every quote and work order is for an item',
      href: '/master/items', guide: 'c1', done: itemsOk },
    { key: 'routings', group: 'part', label: 'Routing of the item', show: on('master', 'master.routings'),
      hint: 'Which operations, on which machine, in which order', why: 'Without a routing nothing can be quoted or made',
      href: '/master/routings', guide: 'c5', done: routingsOk },
  ]
  // Help videos the platform linked (Super admin → Branding → Help videos)
  const videos = await getHelpVideos().catch(() => ({} as Record<string, string>))
  const steps: SetupStep[] = all.filter(s => s.show).map(({ show: _show, ...s }) => ({ ...s, videoUrl: videos[s.key] ?? null }))
  const counted = steps.filter(s => !s.optional)
  return { steps, done: counted.filter(s => s.done).length, total: counted.length }
}
