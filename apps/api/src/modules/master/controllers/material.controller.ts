import { Request, Response, NextFunction } from 'express'
import { eq, asc, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { materials, materialLots } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { redact, type RedactRules } from '@/utils/visibility'
import { materialCols, type MaterialInsert, type StockStatus } from '../master.types'
import { listParams, role, sendPage, paginate, whereAll, searchOn, n } from '../master.helpers'

// ── Field visibility per role (see utils/visibility) ─────────────────────────
const materialRules: RedactRules = { cost: ['unitCost', 'scrapRate'] }

export const materialController = {
  /** Materials with available stock, lot count and a stock status (OUT / LOW / OK). */
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const params = listParams(req)
      const where = whereAll([
        searchOn(params.search, materials.name, materials.code),
        params.isActive !== undefined ? eq(materials.isActive, params.isActive) : undefined,
      ])
      const result = await paginate(params, materials, where, (limit, offset) =>
        db.select({
          ...materialCols,
          currentStock: sql<string>`coalesce(sum(case when ${materialLots.status} = 'AVAILABLE' then ${materialLots.qtyAvailable}::numeric else 0 end), 0)::text`,
          lotCount: sql<number>`count(case when ${materialLots.status} = 'AVAILABLE' then 1 end)::int`,
        })
          .from(materials)
          .leftJoin(materialLots, eq(materialLots.materialId, materials.id))
          .where(where)
          .groupBy(materials.id)
          .orderBy(asc(materials.code))
          .limit(limit)
          .offset(offset))
      const rows = result.items.map(m => {
        const stock = n(m.currentStock)
        const min = n(m.minStockQty)
        const stockStatus: StockStatus = stock <= 0 ? 'OUT' : min > 0 && stock <= min ? 'LOW' : 'OK'
        return { ...m, stockStatus }
      })
      const page = { ...result, items: rows }
      sendPage(res, redact(role(req), page, materialRules))
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as MaterialInsert
      const [mat] = await db.insert(materials).values(data).returning(materialCols)
      success(res, redact(role(req), mat, materialRules), 'Material created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as Partial<MaterialInsert>
      const [mat] = await db.update(materials).set(data).where(eq(materials.id, req.params.id)).returning(materialCols)
      if (!mat) throw new AppError('Material not found', 404)
      success(res, redact(role(req), mat, materialRules), 'Material updated')
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await db.update(materials).set({ isActive: false }).where(eq(materials.id, req.params.id))
      success(res, null, 'Material deactivated')
    } catch (err) { next(err) }
  },
}
