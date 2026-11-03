// Cost heads are route-level restricted to costing.view (see master.routes.ts).
import { Request, Response, NextFunction } from 'express'
import { eq, asc } from 'drizzle-orm'
import { db } from '@/config/database'
import { costHeads } from '@/db/schema'
import { costHeadCols, type CostHeadInsert } from '../master.types'
import { listParams, sendPage, paginate, whereAll, searchOn, makeCrudController } from '../master.helpers'

export const costHeadController = {
  ...makeCrudController<CostHeadInsert>({
    table: costHeads,
    cols: costHeadCols,
    singularName: 'Cost head',
  }),

  // Override list: cost heads order by category then name, not by code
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
}
