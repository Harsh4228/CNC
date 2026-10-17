// Shared helpers for the quality controllers: request accessors, paging, tolerance verdicts, login → employee.
import { Request } from 'express'
import { eq, and, type SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import { users } from '@/db/schema'
import type { Page, Verdict } from './quality.types'

// Query / params / body are already parsed and typed by validate() in quality.routes.ts.
// Quality payloads carry no cost or PII fields, so no redact() rules apply here.
export const q = <T>(req: Request) => req.query as unknown as T

export const paging = (p: Page) => {
  const page = p.page ?? 1
  const pageSize = p.pageSize ?? 20
  return { page, pageSize, offset: (page - 1) * pageSize }
}

export const round2 = (n: number) => Math.round(n * 100) / 100
export const pct = (part: number, whole: number) => (whole > 0 ? round2((part / whole) * 100) : 0)
export const endOfDay = (d: Date) => { const x = new Date(d); x.setHours(23, 59, 59, 999); return x }
/** drizzle's and() skips undefined entries and returns undefined when none remain. */
export const whereAll = (conds: (SQL | undefined)[]) => and(...conds)

export const EPS = 1e-9
export const num = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? null : Number(v))

/** In-tolerance check: actual must lie within nominal − tolMinus … nominal + tolPlus. */
export const evaluateReading = (
  actual: string | number | null | undefined,
  nominal: string | number | null | undefined,
  tolPlus: string | number | null | undefined,
  tolMinus: string | number | null | undefined,
): Verdict | null => {
  const a = num(actual)
  const n = num(nominal)
  if (a === null || n === null) return null
  const plus = num(tolPlus)
  const minus = num(tolMinus)
  if (plus !== null && a > n + Math.abs(plus) + EPS) return 'NG'
  if (minus !== null && a < n - Math.abs(minus) - EPS) return 'NG'
  return 'OK'
}

/** Absolute-bound check used by the setting approval form (upper / lower limits in mm). */
export const evaluateBounds = (v: number | null | undefined, upper: number | null, lower: number | null): Verdict | null => {
  if (v === null || v === undefined) return null
  if (upper !== null && v > upper + EPS) return 'NG'
  if (lower !== null && v < lower - EPS) return 'NG'
  return 'OK'
}

export const summarise = (results: (Verdict | null | undefined)[]) => {
  const evaluated = results.filter((r): r is Verdict => r === 'OK' || r === 'NG')
  const ngCount = evaluated.filter(r => r === 'NG').length
  const okCount = evaluated.length - ngCount
  return {
    totalReadings: results.length,
    evaluatedReadings: evaluated.length,
    okCount,
    ngCount,
    passRate: evaluated.length ? pct(okCount, evaluated.length) : null,
    overallResult: (evaluated.length ? (ngCount ? 'NG' : 'OK') : null) as Verdict | null,
  }
}

/** Resolves the employee linked to a login; FK columns like inspectorId reference employees, not users. */
export const employeeIdOf = async (userId?: string) => {
  if (!userId) return null
  const [u] = await db.select({ employeeId: users.employeeId }).from(users).where(eq(users.id, userId)).limit(1)
  return u?.employeeId ?? null
}
