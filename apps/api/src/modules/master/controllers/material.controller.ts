import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, asc, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { materials, materialLots, scrapTypes } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { redact, type RedactRules } from '@/utils/visibility'
import { materialCols, type MaterialInsert, type StockStatus } from '../master.types'
import { listParams, role, sendPage, paginate, whereAll, searchOn, n } from '../master.helpers'
import { isPieceUnit } from '@/utils/units'
import { nextMaterialCode } from '../materialCode'

// ── Field visibility per role (see utils/visibility) ─────────────────────────
const materialRules: RedactRules = { cost: ['unitCost', 'scrapRate'] }

/** The scrap type a material turns into, with the price per kg that comes from it. */
const scrapCols = {
  scrapTypeName: scrapTypes.name,
  scrapRate: scrapTypes.ratePerKg,
}

export const materialController = {
  /** Materials with available stock, lot count and a stock status (OUT / OK). */
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(materials, ['id', 'code', 'name', 'materialType', 'unit', 'ownerType', 'weightPerPieceKg', 'scrapTypeId', 'isActive']), materials.id)
      const params = listParams(req) as ReturnType<typeof listParams> & { ownerType?: 'OWN' | 'CUSTOMER' }
      const where = tq.whereWith(whereAll([
        searchOn(params.search, materials.name, materials.code),
        params.isActive !== undefined ? eq(materials.isActive, params.isActive) : undefined,
        params.ownerType ? eq(materials.ownerType, params.ownerType) : undefined,
      ]))
      const result = await paginate(params, materials, where, (limit, offset) =>
        db.select({
          ...materialCols,
          ...scrapCols,
          currentStock: sql<string>`coalesce(sum(case when ${materialLots.status} = 'AVAILABLE' then ${materialLots.qtyAvailable}::numeric else 0 end), 0)::text`,
          lotCount: sql<number>`count(case when ${materialLots.status} = 'AVAILABLE' then 1 end)::int`,
        })
          .from(materials)
          .leftJoin(materialLots, eq(materialLots.materialId, materials.id))
          .leftJoin(scrapTypes, eq(materials.scrapTypeId, scrapTypes.id))
          .where(where)
          .groupBy(materials.id, scrapTypes.id)
          .orderBy(...tq.orderBy(asc(materials.code)))
          .limit(limit)
          .offset(offset))
      const rows = result.items.map(m => {
        const stockStatus: StockStatus = n(m.currentStock) <= 0 ? 'OUT' : 'OK'
        return { ...m, stockStatus }
      })
      const page = { ...result, items: rows }
      sendPage(res, redact(role(req), page, materialRules))
    } catch (err) { next(err) }
  },

  /** The code (MI###) is generated here, in the insert transaction — the client never sends one. */
  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as Omit<MaterialInsert, 'code' | 'ownerType'>
      const [mat] = await db.transaction(async (tx) => {
        const code = await nextMaterialCode('OWN', tx)
        return tx.insert(materials)
          .values({ ...data, code, ownerType: 'OWN', weightPerPieceKg: isPieceUnit(data.unit) ? data.weightPerPieceKg : null })
          .returning(materialCols)
      })
      success(res, redact(role(req), mat, materialRules), `Material ${mat.code} – ${mat.name} created`, 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as Partial<MaterialInsert>
      const [current] = await db.select({ unit: materials.unit }).from(materials).where(eq(materials.id, req.params.id)).limit(1)
      if (!current) throw new AppError('Material not found', 404)
      // Weight per piece only makes sense for piece units — clear it when the unit is not one
      const set = isPieceUnit(data.unit ?? current.unit) ? data : { ...data, weightPerPieceKg: null }
      const [mat] = await db.update(materials).set(set).where(eq(materials.id, req.params.id)).returning(materialCols)
      success(res, redact(role(req), mat, materialRules), `Material ${mat.code} – ${mat.name} updated`)
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await db.update(materials).set({ isActive: false }).where(eq(materials.id, req.params.id))
      success(res, null, 'Material deactivated')
    } catch (err) { next(err) }
  },
}
