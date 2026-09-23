import { Request, Response, NextFunction } from 'express'
import { eq, asc } from 'drizzle-orm'
import { db } from '@/config/database'
import { rejectReasons } from '@/db/schema'
import { success } from '@/utils/response'
import { rejectReasonCols, type RejectReasonInsert } from '../master.types'

export const rejectReasonController = {
  list: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const reasons = await db
        .select(rejectReasonCols)
        .from(rejectReasons)
        .where(eq(rejectReasons.isActive, true))
        .orderBy(asc(rejectReasons.code))
      success(res, reasons)
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as RejectReasonInsert
      const [reason] = await db.insert(rejectReasons).values(data).returning(rejectReasonCols)
      success(res, reason, 'Reject reason created', 201)
    } catch (err) { next(err) }
  },
}
