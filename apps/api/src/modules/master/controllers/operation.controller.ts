import { Request, Response, NextFunction } from 'express'
import { eq, asc } from 'drizzle-orm'
import { db } from '@/config/database'
import { operations } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { operationCols, type OperationInsert } from '../master.types'
import { listParams, sendPage, paginate, whereAll, searchOn } from '../master.helpers'

export const operationController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const params = listParams(req)
      const where = whereAll([
        searchOn(params.search, operations.name, operations.code),
        params.isActive !== undefined ? eq(operations.isActive, params.isActive) : undefined,
      ])
      const result = await paginate(params, operations, where, (limit, offset) =>
        db.select(operationCols).from(operations).where(where).orderBy(asc(operations.code)).limit(limit).offset(offset))
      sendPage(res, result)
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as OperationInsert
      const [op] = await db.insert(operations).values(data).returning(operationCols)
      success(res, op, 'Operation created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as Partial<OperationInsert>
      const [op] = await db.update(operations).set(data).where(eq(operations.id, req.params.id)).returning(operationCols)
      if (!op) throw new AppError('Operation not found', 404)
      success(res, op, 'Operation updated')
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await db.update(operations).set({ isActive: false }).where(eq(operations.id, req.params.id))
      success(res, null, 'Operation deactivated')
    } catch (err) { next(err) }
  },
}
