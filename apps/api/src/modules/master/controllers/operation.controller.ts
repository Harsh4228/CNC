import { Request, Response, NextFunction } from 'express'
import { db } from '@/config/database'
import { operations } from '@/db/schema'
import { success } from '@/utils/response'
import { operationCols } from '../master.types'
import { makeCrudController } from '../master.helpers'
import { newOperationValues } from '../operationCode'
import { eq } from 'drizzle-orm'
import { AppError } from '@/middleware/errorHandler'
import { addOperationType, listOperationTypes, removeOperationType, resolveOperationType } from '../operationTypes'

export const operationController = {
  ...makeCrudController({
    table: operations,
    cols: operationCols,
    singularName: 'Operation',
  }),
  /** Without a code the operation gets the next OP-#### */
  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const row = await db.transaction(async tx => {
        const t = await resolveOperationType(tx, req.body.operationType)
        const [r] = await tx.insert(operations).values(await newOperationValues(tx, { ...req.body, ...t })).returning(operationCols)
        return r
      })
      success(res, row, 'Operation created', 201)
    } catch (err) { next(err) }
  },
  /** The type picked may be one the company added: its built-in kind is stored with it */
  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = { ...req.body }
      if (body.operationType !== undefined) Object.assign(body, await resolveOperationType(db, body.operationType))
      const [row] = await db.update(operations).set(body).where(eq(operations.id, req.params.id)).returning(operationCols)
      if (!row) throw new AppError('Operation not found', 404)
      success(res, row, 'Operation updated')
    } catch (err) { next(err) }
  },
  types: async (_req: Request, res: Response, next: NextFunction) => {
    try { success(res, await listOperationTypes()) } catch (err) { next(err) }
  },
  addType: async (req: Request, res: Response, next: NextFunction) => {
    try { const t = await addOperationType(req.body.name, req.body.baseType); success(res, t, `Type ${t.name} added`, 201) } catch (err) { next(err) }
  },
  removeType: async (req: Request, res: Response, next: NextFunction) => {
    try { await removeOperationType(req.params.code); success(res, null, 'Type removed') } catch (err) { next(err) }
  },
}
