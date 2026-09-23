import { Request, Response, NextFunction } from 'express'
import { eq, asc } from 'drizzle-orm'
import { db } from '@/config/database'
import { gauges } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { gaugeCols, type GaugeInsert } from '../master.types'
import { listParams, sendPage, paginate, whereAll, searchOn } from '../master.helpers'

export const gaugeController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const params = listParams(req)
      const where = whereAll([
        searchOn(params.search, gauges.name, gauges.code),
        params.isActive !== undefined ? eq(gauges.isActive, params.isActive) : undefined,
      ])
      const result = await paginate(params, gauges, where, (limit, offset) =>
        db.select(gaugeCols).from(gauges).where(where).orderBy(asc(gauges.code)).limit(limit).offset(offset))
      sendPage(res, result)
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as GaugeInsert
      const [gauge] = await db.insert(gauges).values(data).returning(gaugeCols)
      success(res, gauge, 'Gauge created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as Partial<GaugeInsert>
      const [gauge] = await db.update(gauges).set(data).where(eq(gauges.id, req.params.id)).returning(gaugeCols)
      if (!gauge) throw new AppError('Gauge not found', 404)
      success(res, gauge, 'Gauge updated')
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await db.update(gauges).set({ isActive: false }).where(eq(gauges.id, req.params.id))
      success(res, null, 'Gauge deactivated')
    } catch (err) { next(err) }
  },
}
