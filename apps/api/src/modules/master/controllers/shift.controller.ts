import { Request, Response, NextFunction } from 'express'
import { eq, asc } from 'drizzle-orm'
import { db } from '@/config/database'
import { shifts } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { shiftCols, type ShiftInsert } from '../master.types'

export const shiftController = {
  list: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const activeShifts = await db.select(shiftCols).from(shifts).where(eq(shifts.isActive, true)).orderBy(asc(shifts.startTime))
      success(res, activeShifts)
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as ShiftInsert
      const [shift] = await db.insert(shifts).values(data).returning(shiftCols)
      success(res, shift, 'Shift created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as Partial<ShiftInsert>
      const [shift] = await db.update(shifts).set(data).where(eq(shifts.id, req.params.id)).returning(shiftCols)
      if (!shift) throw new AppError('Shift not found', 404)
      success(res, shift, 'Shift updated')
    } catch (err) { next(err) }
  },
}
