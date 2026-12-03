import { Request, Response, NextFunction } from 'express'
import { and, eq, ilike, isNull, or } from 'drizzle-orm'
import { db } from '@/config/database'
import { gauges, gaugeIssues, gaugeCalibrations, employees } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { gaugeColumns, gaugeIssueColumns, calibrationColumns } from '../toolroom.types'
import { q, whereAll, like, withCalibrationState, DAY_MS } from '../toolroom.helpers'
import type { CalibrateGaugeInput } from '../toolroom.validation'

/** Active gauges with their calibration due state (shared by the list, overdue and due-calibration routes). */
const listGaugesWithStatus = async (params: { search?: string } = {}) => {
  const rows = await db
    .select(gaugeColumns)
    .from(gauges)
    .where(whereAll([
      eq(gauges.isActive, true),
      params.search ? or(ilike(gauges.code, like(params.search)), ilike(gauges.name, like(params.search))) : undefined,
    ]))
    .orderBy(gauges.code)
  const now = new Date()
  return rows.map(g => withCalibrationState(g, now))
}

const getGaugeIssue = async (issueId: string) => {
  const [issue] = await db
    .select(gaugeIssueColumns)
    .from(gaugeIssues)
    .leftJoin(gauges, eq(gaugeIssues.gaugeId, gauges.id))
    .leftJoin(employees, eq(gaugeIssues.issuedTo, employees.id))
    .where(eq(gaugeIssues.id, issueId))
    .limit(1)
  if (!issue) throw new AppError('Gauge issue record not found', 404)
  return issue
}

export const gaugeController = {
  /** Sent out for calibration: cannot be issued until the calibration is recorded (which brings it back) */
  sendForCalibration: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { sentTo, date } = req.body as { sentTo?: string | null; date?: Date | null }
      const [open] = await db.select({ id: gaugeIssues.id }).from(gaugeIssues)
        .where(and(eq(gaugeIssues.gaugeId, req.params.id), isNull(gaugeIssues.returnedAt))).limit(1)
      if (open) throw new AppError('It is issued to someone — return it first', 409)
      const [g] = await db.update(gauges).set({ calibrationStatus: 'IN_CALIBRATION', calibrationSentTo: sentTo ?? null, calibrationSentAt: date ?? new Date() })
        .where(eq(gauges.id, req.params.id)).returning({ id: gauges.id, code: gauges.code })
      if (!g) throw new AppError('Instrument not found', 404)
      success(res, g, `${g.code} sent for calibration`)
    } catch (err) { next(err) }
  },

  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await listGaugesWithStatus(q<{ search?: string }>(req)))
    } catch (err) { next(err) }
  },

  getOverdue: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, (await listGaugesWithStatus()).filter(g => g.dueState === 'OVERDUE'))
    } catch (err) { next(err) }
  },

  /** Overdue plus due within DUE_SOON_DAYS, soonest first. */
  getDueCalibrations: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const due = (await listGaugesWithStatus())
        .filter(g => g.dueState === 'OVERDUE' || g.dueState === 'DUE_SOON')
        .sort((a, b) => (a.daysUntilDue ?? -Infinity) - (b.daysUntilDue ?? -Infinity))
      success(res, due)
    } catch (err) { next(err) }
  },

  issue: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const gaugeId = req.params.id
      const { jobCardId, inspectionId, issuedTo, purpose } = req.body
      const [gauge] = await db
        .select({ id: gauges.id, isActive: gauges.isActive, calibrationStatus: gauges.calibrationStatus, nextCalibrationDue: gauges.nextCalibrationDue })
        .from(gauges)
        .where(eq(gauges.id, gaugeId))
        .limit(1)
      if (!gauge) throw new AppError('Gauge not found', 404)
      if (!gauge.isActive) throw new AppError('Gauge is inactive and cannot be issued', 400)
      const state = withCalibrationState(gauge)
      if (state.isOverdue) throw new AppError('Gauge is overdue for calibration and cannot be issued', 400)
      if (state.dueState === 'IN_CALIBRATION') throw new AppError('Gauge is out for calibration and cannot be issued', 400)
      // One piece, one holder: it must come back before it goes out again
      const [held] = await db.select({ name: employees.name }).from(gaugeIssues)
        .leftJoin(employees, eq(gaugeIssues.issuedTo, employees.id))
        .where(and(eq(gaugeIssues.gaugeId, gaugeId), isNull(gaugeIssues.returnedAt))).limit(1)
      if (held) throw new AppError(`Already issued to ${held.name ?? 'someone'} — return it first`, 409)

      const [issue] = await db
        .insert(gaugeIssues)
        .values({ gaugeId, jobCardId: jobCardId ?? null, inspectionId: inspectionId ?? null, issuedTo, purpose: purpose ?? null })
        .returning({ id: gaugeIssues.id })
      success(res, await getGaugeIssue(issue.id), 'Gauge issued', 201)
    } catch (err) { next(err) }
  },

  return: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const gaugeId = req.params.id
      const issueId = req.body.issueId
      const current = await getGaugeIssue(issueId)
      if (current.gaugeId !== gaugeId) throw new AppError('Gauge issue record not found for this gauge', 404)
      if (current.returnedAt) throw new AppError('This gauge has already been returned', 409)
      await db.update(gaugeIssues).set({ returnedAt: new Date() }).where(eq(gaugeIssues.id, issueId))
      success(res, await getGaugeIssue(issueId), 'Gauge returned')
    } catch (err) { next(err) }
  },

  /** Records a calibration and updates the gauge. validUntil defaults to date + calibration frequency on PASS. */
  calibrate: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const gaugeId = req.params.id
      const data = req.body as CalibrateGaugeInput
      const [gauge] = await db
        .select({ id: gauges.id, calibrationFrequencyDays: gauges.calibrationFrequencyDays })
        .from(gauges)
        .where(eq(gauges.id, gaugeId))
        .limit(1)
      if (!gauge) throw new AppError('Gauge not found', 404)

      const validUntil = data.validUntil
        ?? (data.result === 'PASS' && gauge.calibrationFrequencyDays
          ? new Date(data.calibrationDate.getTime() + gauge.calibrationFrequencyDays * DAY_MS)
          : null)

      const id = await db.transaction(async tx => {
        const [calibration] = await tx
          .insert(gaugeCalibrations)
          .values({
            gaugeId,
            calibrationDate: data.calibrationDate,
            doneBy: data.doneBy ?? null,
            certificateNo: data.certificateNo ?? null,
            validUntil,
            result: data.result,
            notes: data.notes ?? null,
          })
          .returning({ id: gaugeCalibrations.id })

        await tx
          .update(gauges)
          .set({
            calibrationStatus: data.result === 'PASS' ? 'VALID' : 'OVERDUE',
            lastCalibratedAt: data.calibrationDate,
            nextCalibrationDue: validUntil,
            certificateNo: data.certificateNo ?? null,
            // Back from calibration
            calibrationSentTo: null,
            calibrationSentAt: null,
          })
          .where(eq(gauges.id, gaugeId))
        return calibration.id
      })

      const [row] = await db
        .select(calibrationColumns)
        .from(gaugeCalibrations)
        .leftJoin(gauges, eq(gaugeCalibrations.gaugeId, gauges.id))
        .where(eq(gaugeCalibrations.id, id))
        .limit(1)
      success(res, row, 'Calibration recorded', 201)
    } catch (err) { next(err) }
  },
}
