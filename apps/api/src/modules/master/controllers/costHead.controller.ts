// Cost heads are route-level restricted to costing.view (see master.routes.ts).
import { Request, Response, NextFunction } from 'express'
import { eq, asc } from 'drizzle-orm'
import { db } from '@/config/database'
import { costHeads } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { costHeadCols, type CostHeadInsert } from '../master.types'
import { listParams, sendPage, paginate, whereAll, searchOn } from '../master.helpers'

export const costHeadController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const params = listParams(req)
      const where = whereAll([
        searchOn(params.search, costHeads.name, costHeads.code),
        params.isActive !== undefined ? eq(costHeads.isActive, params.isActive) : undefined,
      ])
      const result = await paginate(params, costHeads, where, (limit, offset) =>
        db.select(costHeadCols).from(costHeads).where(where)
          .orderBy(asc(costHeads.category), asc(costHeads.name)).limit(limit).offset(offset))
      sendPage(res, result)
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CostHeadInsert
      const [head] = await db.insert(costHeads).values(data).returning(costHeadCols)
      success(res, head, 'Cost head created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as Partial<CostHeadInsert>
      const [head] = await db.update(costHeads).set(data).where(eq(costHeads.id, req.params.id)).returning(costHeadCols)
      if (!head) throw new AppError('Cost head not found', 404)
      success(res, head, 'Cost head updated')
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await db.update(costHeads).set({ isActive: false }).where(eq(costHeads.id, req.params.id))
      success(res, null, 'Cost head deactivated')
    } catch (err) { next(err) }
  },
}
