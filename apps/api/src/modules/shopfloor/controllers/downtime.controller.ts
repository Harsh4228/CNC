// HTTP handler for manual downtime entries.
import { Request, Response, NextFunction } from 'express'
import { db } from '@/config/database'
import { downtimeLogs } from '@/db/schema'
import { success } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import type { LogDowntimeBody } from '../shopfloor.validation'
import { resolveActor } from '../actor'
import { resolveShiftId } from '../shopfloorOps'

export const downtimeController = {
  logDowntime: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as LogDowntimeBody
      const actor = await resolveActor(req, data.operatorId)
      const operatorId: string | null = actor.operatorId
      const shiftId = data.shiftId ?? (operatorId ? await resolveShiftId(operatorId) : null)
      if (!shiftId) throw new AppError('Shift is required', 400)
      const durationMin = data.endTime ? ((data.endTime.getTime() - data.startTime.getTime()) / 60000).toFixed(2) : null
      const [log] = await db.insert(downtimeLogs).values({
        machineId: data.machineId,
        jobCardId: data.jobCardId ?? null,
        operatorId,
        shiftId,
        startTime: data.startTime,
        endTime: data.endTime ?? null,
        durationMin,
        reasonCategory: data.reasonCategory,
        description: data.description ?? null,
      }).returning({
        id: downtimeLogs.id,
        machineId: downtimeLogs.machineId,
        jobCardId: downtimeLogs.jobCardId,
        startTime: downtimeLogs.startTime,
        endTime: downtimeLogs.endTime,
        durationMin: downtimeLogs.durationMin,
        reasonCategory: downtimeLogs.reasonCategory,
      })
      success(res, log, 'Downtime logged', 201)
    } catch (err) { next(err) }
  },
}
