// Each company's own clock. The time zone is the company setting (Admin → Settings → Time zone, system_configs
// TIMEZONE); the server's PLANT_TIMEZONE (default Asia/Kolkata) is only the fallback for a company that has none.
// Day, shift and month boundaries everywhere (reports, attendance, salary, e-invoice dates…) use it.
//
// The zone is cached per company (30 s) so plantTimeZone() can stay synchronous: loadCompanyClock() (middleware on
// every company request) and refreshCompanyTimeZone() (background jobs, after a settings save) fill the cache.
import type { Request, Response, NextFunction } from 'express'
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { systemConfigs } from '@/db/schema'
import { maybeTenant } from '@/platform/context'
import { zonedToUtc, addDays as addIsoDays } from '@/modules/reports/shiftTime'

const TTL_MS = 30_000
const zones = new Map<string, { tz: string; at: number }>()

export const serverTimeZone = () => process.env.PLANT_TIMEZONE || 'Asia/Kolkata'

/** A real IANA zone ("Asia/Kolkata", "Asia/Dubai"); anything else is rejected */
export const isTimeZone = (tz: string) => {
  try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); return true } catch { return false }
}

/** Reads the current company's zone into the cache (call inside the company's context) */
export const refreshCompanyTimeZone = async () => {
  const t = maybeTenant()
  if (!t) return serverTimeZone()
  const [row] = await db.select({ v: systemConfigs.configValue }).from(systemConfigs).where(eq(systemConfigs.configKey, 'TIMEZONE')).limit(1)
  const tz = row?.v && isTimeZone(row.v) ? row.v : serverTimeZone()
  zones.set(t.slug, { tz, at: Date.now() })
  return tz
}

/** The current company's zone (cached), else the server's */
export const companyTimeZone = () => {
  const t = maybeTenant()
  return (t && zones.get(t.slug)?.tz) || serverTimeZone()
}

/** Middleware: makes sure the company's zone is loaded before the route runs */
export const loadCompanyClock = async (_req: Request, _res: Response, next: NextFunction) => {
  try {
    const t = maybeTenant()
    const hit = t && zones.get(t.slug)
    if (t && (!hit || Date.now() - hit.at > TTL_MS)) await refreshCompanyTimeZone()
  } catch (err) {
    console.error('[clock] company time zone not loaded, using the server zone:', err)
  }
  next()
}

/** Wall-clock parts of an instant in a zone */
const partsIn = (ms: number, tz: string) => {
  const p: Record<string, string> = {}
  for (const x of new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms))) p[x.type] = x.value
  return { year: Number(p.year), month: Number(p.month), day: Number(p.day) }
}

/** 'YYYY-MM-DD' of an instant on the company's calendar */
export const companyDay = (ms = Date.now()) => {
  const { year, month, day } = partsIn(ms, companyTimeZone())
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** Year and month (1–12) of an instant on the company's calendar */
export const companyMonth = (ms = Date.now()) => {
  const { year, month } = partsIn(ms, companyTimeZone())
  return { year, month }
}

// ── Boundaries on the company's calendar (UTC instants) ──────────────────────

/** The instant the company's day 'YYYY-MM-DD' begins */
export const companyDayStart = (isoDay: string) => new Date(zonedToUtc(isoDay, '00:00', companyTimeZone()))

/** [start, end] of a company day (end = the last millisecond before the next day) */
export const companyDayBounds = (isoDay = companyDay()) => ({
  start: companyDayStart(isoDay),
  end: new Date(companyDayStart(addIsoDays(isoDay, 1)).getTime() - 1),
})

/** First and last instant of a calendar month on the company's clock */
export const companyMonthBounds = (month: number, year: number) => {
  const first = `${year}-${String(month).padStart(2, '0')}-01`
  const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`
  return { from: companyDayStart(first), to: new Date(companyDayStart(next).getTime() - 1) }
}

/** Hour and minute of an instant on the company's wall clock */
export const companyClockOf = (d: Date) => {
  const p: Record<string, string> = {}
  for (const x of new Intl.DateTimeFormat('en-GB', { timeZone: companyTimeZone(), hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).formatToParts(d)) p[x.type] = x.value
  return { hour: Number(p.hour), minute: Number(p.minute) }
}
