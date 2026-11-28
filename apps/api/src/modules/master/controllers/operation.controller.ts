import { Request, Response, NextFunction } from 'express'
import { db } from '@/config/database'
import { operations } from '@/db/schema'
import { success } from '@/utils/response'
import { operationCols } from '../master.types'
import { makeCrudController } from '../master.helpers'
import { newOperationValues } from '../operationCode'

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
        const [r] = await tx.insert(operations).values(await newOperationValues(tx, req.body)).returning(operationCols)
        return r
      })
      success(res, row, 'Operation created', 201)
    } catch (err) { next(err) }
  },
}
