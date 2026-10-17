// HTTP handlers for QR scan lookups and the machine's current job.
import { Request, Response, NextFunction } from 'express'
import { eq, and } from 'drizzle-orm'
import { db } from '@/config/database'
import { jobCards } from '@/db/schema'
import { success } from '@/utils/response'
import { withProgress } from '../shopfloor.helpers'
import { resolveQrCode } from '../shopfloorOps'

export const scanController = {
  resolveQrCode: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await resolveQrCode(req.params.qrCode))
    } catch (err) { next(err) }
  },

  resolveQrCodeByBody: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await resolveQrCode(req.body.qrCode))
    } catch (err) { next(err) }
  },

  getMachineCurrentJob: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const machineId = req.params.id
      const [jc] = await db
        .select({
          id: jobCards.id,
          jcNo: jobCards.jcNo,
          status: jobCards.status,
          operatorId: jobCards.operatorId,
          plannedQty: jobCards.plannedQty,
          goodQty: jobCards.goodQty,
          rejectQty: jobCards.rejectQty,
          startedAt: jobCards.startedAt,
        })
        .from(jobCards)
        .where(and(eq(jobCards.machineId, machineId), eq(jobCards.status, 'IN_PROGRESS')))
        .limit(1)
      success(res, jc ? withProgress(jc) : null)
    } catch (err) { next(err) }
  },
}
