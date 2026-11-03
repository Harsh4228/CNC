import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, lte, asc, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { cuttingInserts, vendors } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { cuttingInsertCols, type CuttingInsertInsert } from '../master.types'
import { listParams, sendPage, paginate, whereAll, searchOn } from '../master.helpers'

export const cuttingInsertsController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(cuttingInserts, ['id', 'code', 'name', 'shape', 'inscribedCircleMm', 'thicknessMm', 'cornerRadiusMm', 'cuttingEdges', 'grade', 'coating', 'material', 'vendorId', 'pricePerInsert', 'piecesPerEdge', 'currentStock', 'minStockQty', 'notes', 'isActive', 'createdAt', 'updatedAt']), cuttingInserts.id)
      const params = listParams(req)
      const lowStock = req.query.lowStock === 'true'

      const where = tq.whereWith(whereAll([
        searchOn(params.search, cuttingInserts.name, cuttingInserts.code),
        params.isActive !== undefined ? eq(cuttingInserts.isActive, params.isActive) : eq(cuttingInserts.isActive, true),
        lowStock ? lte(cuttingInserts.currentStock, cuttingInserts.minStockQty) : undefined,
      ]))

      const result = await paginate(params, cuttingInserts, where, (limit, offset) =>
        db
          .select({ ...cuttingInsertCols, vendorName: vendors.name })
          .from(cuttingInserts)
          .leftJoin(vendors, eq(cuttingInserts.vendorId, vendors.id))
          .where(where)
          .orderBy(...tq.orderBy(asc(cuttingInserts.code)))
          .limit(limit)
          .offset(offset),
      )

      sendPage(res, result)
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [row] = await db
        .select({ ...cuttingInsertCols, vendorName: vendors.name })
        .from(cuttingInserts)
        .leftJoin(vendors, eq(cuttingInserts.vendorId, vendors.id))
        .where(eq(cuttingInserts.id, req.params.id))
        .limit(1)

      if (!row) throw new AppError('Cutting insert not found', 404)
      success(res, row)
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CuttingInsertInsert
      const [row] = await db.insert(cuttingInserts).values(data).returning(cuttingInsertCols)
      success(res, row, 'Cutting insert created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as Partial<CuttingInsertInsert>
      const [row] = await db
        .update(cuttingInserts)
        .set({ ...data, updatedAt: new Date() })
        .where(eq(cuttingInserts.id, req.params.id))
        .returning(cuttingInsertCols)
      if (!row) throw new AppError('Cutting insert not found', 404)
      success(res, row, 'Cutting insert updated')
    } catch (err) { next(err) }
  },

  adjustStock: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { delta, reason } = req.body as { delta: number; reason: string }
      if (typeof delta !== 'number' || !isFinite(delta)) {
        throw new AppError('delta must be a finite number', 400)
      }
      if (!reason || String(reason).trim() === '') {
        throw new AppError('reason is required', 400)
      }

      const [row] = await db
        .update(cuttingInserts)
        .set({
          currentStock: sql`${cuttingInserts.currentStock} + ${Math.trunc(delta)}`,
          updatedAt: new Date(),
        })
        .where(eq(cuttingInserts.id, req.params.id))
        .returning(cuttingInsertCols)

      if (!row) throw new AppError('Cutting insert not found', 404)
      success(res, row, `Stock adjusted by ${delta > 0 ? '+' : ''}${delta} (${reason})`)
    } catch (err) { next(err) }
  },
}
