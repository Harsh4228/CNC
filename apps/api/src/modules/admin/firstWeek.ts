// Customer onboarding (feature #23): the "first week" checklist after setup (setupStatus.ts covers the master
// data). Each step is done when the work exists in the company's data — nothing to tick by hand — and can carry a
// short help video the platform owner links in Super admin → Branding → Help videos (stored on the platform,
// the same for every company; only links, no files).
import { count, eq, ne } from 'drizzle-orm'
import { db } from '@/config/database'
import { quotations, salesOrders, workOrders, lotTasks, pieceMeasurements, dispatchNotes, users } from '@/db/schema'
import { platformDb } from '@/platform/db'
import { platformSettings } from '@/platform/schema'

export interface FirstWeekStep { key: string; label: string; hint: string; href: string; done: boolean; videoUrl: string | null }

const VIDEOS_KEY = 'help_videos'
/** Steps a help video can be linked to: the setup steps and the first-week steps */
export const VIDEO_KEYS = ['company', 'shifts', 'machines', 'staff', 'operations', 'items', 'routings', 'quote', 'order', 'workorder', 'tablet', 'measure', 'dispatch'] as const

export const getHelpVideos = async (): Promise<Record<string, string>> => {
  const [row] = await platformDb.select({ value: platformSettings.value }).from(platformSettings).where(eq(platformSettings.key, VIDEOS_KEY)).limit(1)
  const v = row?.value
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, string> : {}
}

export const saveHelpVideos = async (videos: Record<string, string>) => {
  await platformDb.insert(platformSettings).values({ key: VIDEOS_KEY, value: videos })
    .onConflictDoUpdate({ target: platformSettings.key, set: { value: videos, updatedAt: new Date() } })
  return getHelpVideos()
}

const has = async (q: Promise<{ n: number }[]>) => Number((await q)[0]?.n ?? 0) > 0

export const firstWeekStatus = async () => {
  const [quote, order, wo, tablet, measure, dispatch, operators, videos] = await Promise.all([
    has(db.select({ n: count() }).from(quotations)),
    has(db.select({ n: count() }).from(salesOrders)),
    has(db.select({ n: count() }).from(workOrders).where(ne(workOrders.status, 'PLANNED'))),
    has(db.select({ n: count() }).from(lotTasks).where(ne(lotTasks.status, 'OPEN'))),
    has(db.select({ n: count() }).from(pieceMeasurements)),
    has(db.select({ n: count() }).from(dispatchNotes)),
    has(db.select({ n: count() }).from(users).where(eq(users.role, 'OPERATOR'))),
    getHelpVideos(),
  ])
  const v = (k: string) => videos[k] ?? null
  const steps: FirstWeekStep[] = [
    { key: 'quote', label: 'Send a quotation', hint: 'Material on full input weight and machine time (machine rates include shop cost)', href: '/sales/quotations', done: quote, videoUrl: v('quote') },
    { key: 'order', label: 'Book a sales order', hint: 'From the accepted quotation', href: '/sales/orders', done: order, videoUrl: v('order') },
    { key: 'workorder', label: 'Release a work order', hint: 'Issue material and release: job cards and tasks are made', href: '/production/work-orders', done: wo, videoUrl: v('workorder') },
    { key: 'tablet', label: 'Run a job on the tablet', hint: operators ? 'An operator signs in with machine PIN + own PIN and starts the task' : 'Add an operator with a tablet PIN first (HR → Employees)', href: '/shopfloor', done: tablet, videoUrl: v('tablet') },
    { key: 'measure', label: 'Record measurements', hint: 'Piece-wise inspection — they feed SPC / Cpk', href: '/quality/piece-inspection', done: measure, videoUrl: v('measure') },
    { key: 'dispatch', label: 'Dispatch the first lot', hint: 'Dispatch note and invoice', href: '/dispatch/notes', done: dispatch, videoUrl: v('dispatch') },
  ]
  return { steps, done: steps.filter(s => s.done).length, total: steps.length }
}
