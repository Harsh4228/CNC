import { Request, Response, NextFunction } from 'express'
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { oeeReport } from '@/modules/reports/oee'
import { machines } from '@/db/schema'
import { success } from '@/utils/response'
import { computeOee, defaultRange } from '../dashboard.helpers'
import type { DateRange } from '../dashboard.types'

export const oeeController = {
  /** OEE per machine per day (reports/oee.ts) */
  report: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { machineId } = req.query as { machineId?: string }
      const { dateFrom, dateTo } = req.query as unknown as DateRange
      success(res, await oeeReport(machineId, dateFrom, dateTo))
    } catch (err) { next(err) }
  },

  // Unknown machine → 200 with data: null (as before)
  machine: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { fromDate, toDate } = req.query as unknown as DateRange
      const machineId = req.params.machineId
      const { from, to } = defaultRange(fromDate, toDate)

      const [machine] = await db
        .select({ id: machines.id, code: machines.code, name: machines.name })
        .from(machines)
        .where(eq(machines.id, machineId))
        .limit(1)
      if (!machine) {
        success(res, null)
        return
      }

      const o = await computeOee(machineId, from, to)
      success(res, {
        machine,
        period: { from, to },
        availability: o.availability,
        quality: o.quality,
        performance: o.performance,
        oee: o.oee,
        totalDowntimeMin: Math.round(o.downtimeMin),
        totalGoodPieces: o.goodPieces,
        totalRejectedPieces: o.rejectPieces,
      })
    } catch (err) { next(err) }
  },
}
