// Setup checklist of a new company (dashboard card for its admin): what a shop needs before the first job runs.
// Each step is done when the data exists — nothing to tick by hand, nothing stored.
import { and, count, eq, ne } from 'drizzle-orm'
import { db } from '@/config/database'
import { machines, items, operations, itemRoutings, shifts, users } from '@/db/schema'
import { currentTenant } from '@/platform/context'
import { getTenantSettings } from './tenantSettings'
import { getHelpVideos } from './firstWeek'

export interface SetupStep { key: string; label: string; hint: string; href: string; done: boolean; videoUrl?: string | null }

const has = async (q: Promise<{ n: number }[]>) => Number((await q)[0]?.n ?? 0) > 0

export const setupStatus = async (): Promise<{ steps: SetupStep[]; done: number; total: number }> => {
  const [settings, shiftsOk, machinesOk, staffOk, itemsOk, operationsOk, routingsOk] = await Promise.all([
    getTenantSettings(),
    has(db.select({ n: count() }).from(shifts).where(eq(shifts.isActive, true))),
    has(db.select({ n: count() }).from(machines).where(eq(machines.isActive, true))),
    // Someone besides the first admin has a login
    db.select({ n: count() }).from(users).where(and(eq(users.isActive, true), ne(users.role, 'CUSTOMER')))
      .then(r => Number(r[0]?.n ?? 0) > 1),
    has(db.select({ n: count() }).from(items)),
    has(db.select({ n: count() }).from(operations)),
    has(db.select({ n: count() }).from(itemRoutings)),
  ])
  const steps: SetupStep[] = [
    { key: 'company', label: 'Company details', hint: 'Name, GST, address and logo for quotes and invoices', href: '/admin/settings', done: !!(settings.company_name && settings.gst_number && settings.address) },
    { key: 'shifts', label: 'Shifts', hint: 'Working hours and breaks', href: '/master/shifts', done: shiftsOk },
    { key: 'machines', label: 'Machines', hint: 'Every machine with its type and hourly costs', href: '/master/machines', done: machinesOk },
    { key: 'staff', label: 'Team', hint: 'Employees with logins; operators get a tablet PIN', href: currentTenant().modules.has('hr') ? '/hr/employees' : '/admin/users', done: staffOk },
    { key: 'operations', label: 'Operations', hint: 'Turning, milling, drilling… the steps you perform', href: '/master/operations', done: operationsOk },
    { key: 'items', label: 'Items', hint: 'The parts you make, with drawings and material', href: '/master/items', done: itemsOk },
    { key: 'routings', label: 'Routings', hint: 'Which operations on which machine for each item', href: '/master/routings', done: routingsOk },
  ]
  // Help videos the platform linked (Super admin → Branding → Help videos)
  const videos = await getHelpVideos().catch(() => ({} as Record<string, string>))
  const withVideos = steps.map(s => ({ ...s, videoUrl: videos[s.key] ?? null }))
  return { steps: withVideos, done: steps.filter(s => s.done).length, total: steps.length }
}
