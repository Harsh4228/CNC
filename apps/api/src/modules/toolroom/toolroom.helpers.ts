// Shared helpers for the toolroom controllers: request accessor, paging, filters and row mappers.
import { Request } from 'express'
import { and, isNull, isNotNull, type SQL } from 'drizzle-orm'
import { toolIssues, gaugeIssues } from '@/db/schema'
import type { IssueState, Page } from './toolroom.types'

// Query / params / body are already parsed and typed by validate() in toolroom.routes.ts.
export const q = <T>(req: Request) => req.query as unknown as T

export const DAY_MS = 24 * 60 * 60 * 1000
/** Gauges due within this many days are flagged DUE_SOON. */
export const DUE_SOON_DAYS = 15
/** Tools below this % of total life (or below this absolute value when total life is unknown) raise a low-life alert. */
export const LOW_LIFE_THRESHOLD = 10

export const paging = (p: Page) => {
  const page = p.page ?? 1
  const pageSize = p.pageSize ?? 20
  return { page, pageSize, offset: (page - 1) * pageSize }
}

export const whereAll = (conds: (SQL | undefined)[]) => and(...conds)
export const like = (s: string) => `%${s}%`

export const withLife = <T extends { totalLife: string | null; currentLifeRemaining: string | null }>(t: T) => {
  const total = t.totalLife !== null ? Number(t.totalLife) : null
  const remaining = t.currentLifeRemaining !== null ? Number(t.currentLifeRemaining) : null
  const lifeRemainingPct = total && total > 0 && remaining !== null ? Math.round((remaining / total) * 1000) / 10 : null
  const lifeLowAlert = lifeRemainingPct !== null
    ? lifeRemainingPct < LOW_LIFE_THRESHOLD
    : remaining !== null && remaining < LOW_LIFE_THRESHOLD
  return { ...t, lifeRemainingPct, lifeLowAlert }
}

export const withCalibrationState = <T extends { nextCalibrationDue: Date | null; calibrationStatus: string }>(g: T, now = new Date()) => {
  const daysUntilDue = g.nextCalibrationDue ? Math.ceil((g.nextCalibrationDue.getTime() - now.getTime()) / DAY_MS) : null
  const isOverdue = g.calibrationStatus === 'OVERDUE' || (daysUntilDue !== null && daysUntilDue < 0)
  const dueState = isOverdue
    ? 'OVERDUE'
    : g.calibrationStatus === 'IN_CALIBRATION'
      ? 'IN_CALIBRATION'
      : daysUntilDue !== null && daysUntilDue <= DUE_SOON_DAYS ? 'DUE_SOON' : 'VALID'
  return { ...g, isOverdue, daysUntilDue, dueState }
}

export const withIssueState = <T extends { issuedQty: number; returnedQty: number; returnedAt: Date | null }>(i: T) => ({
  ...i,
  isOpen: i.returnedAt === null,
  outstandingQty: i.returnedAt === null ? i.issuedQty : Math.max(0, i.issuedQty - i.returnedQty),
})

export const withMaintenanceState = <T extends { nextMaintenanceDue: Date | null }>(f: T, now = new Date()) =>
  ({ ...f, maintenanceOverdue: f.nextMaintenanceDue !== null && f.nextMaintenanceDue < now })

export const issueStateFilter = (col: typeof toolIssues.returnedAt | typeof gaugeIssues.returnedAt, status?: IssueState) =>
  status === 'open' ? isNull(col) : status === 'returned' ? isNotNull(col) : undefined
