// HTTP handlers for the production reports (F-PDN-01 daily production, F-IDLE downtime).
import { Request, Response, NextFunction } from 'express'
import { eq, and, gte, lte } from 'drizzle-orm'
import { db } from '@/config/database'
import { jobCards, pieceLogs, downtimeLogs, machines } from '@/db/schema'
import { success } from '@/utils/response'
import { SHIFT_HOURS, DOWNTIME_CATEGORIES, round, pct, slotKeyFor, dayWindow } from '../shopfloor.helpers'
import type { DowntimeReason } from '../shopfloorOps'

export const reportController = {
  // ── Production Reports (F-PDN-01) ─────────────────────────────────────────
  getDailyProductionReport: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const params = req.query as { machineId?: string; date?: string }
      const { target, start, end } = dayWindow(params.date)

      const conditions = [gte(pieceLogs.loggedAt, start), lte(pieceLogs.loggedAt, end)]
      if (params.machineId) conditions.push(eq(jobCards.machineId, params.machineId))

      const rows = await db
        .select({ loggedAt: pieceLogs.loggedAt, goodQty: pieceLogs.goodQty, rejectQty: pieceLogs.rejectQty })
        .from(pieceLogs)
        .innerJoin(jobCards, eq(pieceLogs.jobCardId, jobCards.id))
        .where(and(...conditions))
        .orderBy(pieceLogs.loggedAt)

      const hourlyMap = new Map(SHIFT_HOURS.map(slot => [slot, { goodQty: 0, rejectQty: 0 }]))
      for (const row of rows) {
        const bucket = hourlyMap.get(slotKeyFor(row.loggedAt))
        if (!bucket) continue
        bucket.goodQty += Number(row.goodQty)
        bucket.rejectQty += Number(row.rejectQty)
      }

      const hourlySlots = SHIFT_HOURS.map(slot => {
        const b = hourlyMap.get(slot)!
        return { slot, goodQty: b.goodQty, rejectQty: b.rejectQty, totalQty: b.goodQty + b.rejectQty }
      })

      const goodQty = hourlySlots.reduce((s, r) => s + r.goodQty, 0)
      const rejectQty = hourlySlots.reduce((s, r) => s + r.rejectQty, 0)
      const totalQty = goodQty + rejectQty

      success(res, {
        date: target.toISOString().split('T')[0],
        machineId: params.machineId,
        hourlySlots,
        maxSlotQty: Math.max(1, ...hourlySlots.map(s => s.totalQty)),
        totals: { goodQty, rejectQty, totalQty, rejectionPct: pct(rejectQty, totalQty) },
      })
    } catch (err) { next(err) }
  },

  // ── Downtime Report (F-IDLE) ───────────────────────────────────────────────
  getDowntimeReport: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const params = req.query as { machineId?: string; date?: string; shiftId?: string }
      const { target, start, end } = dayWindow(params.date)

      const conditions = [gte(downtimeLogs.startTime, start), lte(downtimeLogs.startTime, end)]
      if (params.machineId) conditions.push(eq(downtimeLogs.machineId, params.machineId))
      if (params.shiftId) conditions.push(eq(downtimeLogs.shiftId, params.shiftId))

      const rows = await db
        .select({
          id: downtimeLogs.id,
          machineCode: machines.code,
          machineName: machines.name,
          startTime: downtimeLogs.startTime,
          endTime: downtimeLogs.endTime,
          durationMin: downtimeLogs.durationMin,
          reasonCategory: downtimeLogs.reasonCategory,
          description: downtimeLogs.description,
        })
        .from(downtimeLogs)
        .leftJoin(machines, eq(downtimeLogs.machineId, machines.id))
        .where(and(...conditions))
        .orderBy(downtimeLogs.startTime)

      const byCategory = Object.fromEntries(DOWNTIME_CATEGORIES.map(c => [c, 0])) as Record<DowntimeReason, number>
      const grid = new Map(SHIFT_HOURS.map(slot => [slot, Object.fromEntries(DOWNTIME_CATEGORIES.map(c => [c, 0])) as Record<DowntimeReason, number>]))

      for (const row of rows) {
        const mins = Number(row.durationMin ?? 0)
        byCategory[row.reasonCategory] += mins
        const cell = grid.get(slotKeyFor(row.startTime))
        if (cell) cell[row.reasonCategory] += mins
      }

      const roundAll = (r: Record<DowntimeReason, number>) =>
        Object.fromEntries(Object.entries(r).map(([k, v]) => [k, round(v)])) as Record<DowntimeReason, number>

      const totalDowntimeMin = round(Object.values(byCategory).reduce((s, v) => s + v, 0))

      success(res, {
        date: target.toISOString().split('T')[0],
        machineId: params.machineId,
        rows,
        byCategory: roundAll(byCategory),
        byCategoryHrs: Object.fromEntries(Object.entries(byCategory).map(([k, v]) => [k, round(v / 60)])),
        hourlyGrid: SHIFT_HOURS.map(slot => {
          const cell = grid.get(slot)!
          return { slot, ...roundAll(cell), total: round(Object.values(cell).reduce((s, v) => s + v, 0)) }
        }),
        categories: DOWNTIME_CATEGORIES,
        totalDowntimeMin,
        totalDowntimeHrs: round(totalDowntimeMin / 60),
      })
    } catch (err) { next(err) }
  },
}
