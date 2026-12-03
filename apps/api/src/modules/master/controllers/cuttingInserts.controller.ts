import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, lte, asc, ilike } from 'drizzle-orm'
import { moveStock } from '@/modules/toolroom/toolingStock'
import { db } from '@/config/database'
import { cuttingInserts, vendors } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { redact, type RedactRules } from '@/utils/visibility'
import { cuttingInsertCols, type CuttingInsertInsert } from '../master.types'
import { listParams, role, sendPage, paginate, whereAll, searchOn } from '../master.helpers'

// Prices only reach roles with costing.view (same as tools)
const insertRules: RedactRules = { cost: ['pricePerInsert'] }

export const cuttingInsertsController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(cuttingInserts, ['id', 'code', 'name', 'shape', 'inscribedCircleMm', 'thicknessMm', 'cornerRadiusMm', 'cuttingEdges', 'grade', 'make', 'coating', 'material', 'vendorId', 'pricePerInsert', 'piecesPerEdge', 'currentStock', 'minStockQty', 'notes', 'isActive', 'createdAt', 'updatedAt']), cuttingInserts.id)
      const params = listParams(req)
      const lowStock = req.query.lowStock === 'true'

      const where = tq.whereWith(whereAll([
        searchOn(params.search, cuttingInserts.name, cuttingInserts.code, cuttingInserts.size, cuttingInserts.make),
        params.isActive !== undefined ? eq(cuttingInserts.isActive, params.isActive) : undefined,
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

      sendPage(res, redact(role(req), result, insertRules))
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
      success(res, redact(role(req), row, insertRules))
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CuttingInsertInsert
      // A code made from the name may be taken already: -2, -3…
      const taken = new Set((await db.select({ code: cuttingInserts.code }).from(cuttingInserts)
        .where(ilike(cuttingInserts.code, `${data.code}%`))).map(r => r.code.toUpperCase()))
      let code = data.code
      for (let n = 2; taken.has(code.toUpperCase()); n++) code = `${data.code}-${n}`
      const [row] = await db.insert(cuttingInserts).values({ ...data, code }).returning(cuttingInsertCols)
      success(res, redact(role(req), row, insertRules), 'Cutting insert created', 201)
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
      success(res, redact(role(req), row, insertRules), 'Cutting insert updated')
    } catch (err) { next(err) }
  },

  adjustStock: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { delta, reason } = req.body as { delta: number; reason: string }

      await db.transaction(tx => moveStock(tx, {
        kind: 'insert', id: req.params.id, delta, txnType: 'ADJUSTMENT', reason, userId: req.user?.userId,
      }))
      const [row] = await db.select(cuttingInsertCols).from(cuttingInserts).where(eq(cuttingInserts.id, req.params.id)).limit(1)
      success(res, redact(role(req), row, insertRules), `Stock adjusted by ${delta > 0 ? '+' : ''}${delta} (${reason})`)
    } catch (err) { next(err) }
  },
}
