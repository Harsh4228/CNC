import { Request, Response, NextFunction } from 'express'
import { eq, and, or, ilike, count, asc, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { materialLots, materials } from '@/db/schema'
import { success } from '@/utils/response'
import type { StockQuery } from '../stores.validation'
import { round3, pageOf, whereOf, availableQtySql, stockStatusOf, isExpired } from '../stores.helpers'

// Visibility: stores responses carry quantities only — no unit cost / stock valuation is selected,
// so there is nothing to redact per role.

export const stockController = {
  // Stock overview (paginated, with material join)
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const params: Partial<StockQuery> = req.query as unknown as StockQuery
      const { page, pageSize, offset } = pageOf(params)
      const s = params.search ? `%${params.search}%` : undefined
      const where = whereOf([
        eq(materials.isActive, true),
        s ? or(ilike(materials.name, s), ilike(materials.code, s)) : undefined,
      ])

      const rows = await db
        .select({
          materialId: materials.id,
          code: materials.code,
          name: materials.name,
          materialType: materials.materialType,
          unit: materials.unit,
          minStockQty: materials.minStockQty,
          reorderQty: materials.reorderQty,
          totalAvailable: sql<string>`${availableQtySql}::text`,
          lotCount: sql<number>`count(case when ${materialLots.status} = 'AVAILABLE' then 1 end)::int`,
        })
        .from(materials)
        .leftJoin(materialLots, eq(materialLots.materialId, materials.id))
        .where(where)
        .groupBy(materials.id)
        .orderBy(materials.name)
        .limit(pageSize)
        .offset(offset)

      // Counts over every matching material (not just this page)
      const perMaterial = db
        .select({
          minStock: sql<string>`coalesce(${materials.minStockQty}, 0)`.as('min_stock'),
          available: availableQtySql.as('available'),
        })
        .from(materials)
        .leftJoin(materialLots, eq(materialLots.materialId, materials.id))
        .where(where)
        .groupBy(materials.id)
        .as('per_material')

      const [agg] = await db
        .select({
          total: count(),
          outCount: sql<number>`count(*) filter (where ${perMaterial.available} = 0)::int`,
          lowCount: sql<number>`count(*) filter (where ${perMaterial.available} > 0 and ${perMaterial.minStock} > 0 and ${perMaterial.available} <= ${perMaterial.minStock})::int`,
        })
        .from(perMaterial)

      const items = rows.map((r) => {
        const available = Number(r.totalAvailable)
        return { ...r, totalAvailable: available, stockStatus: stockStatusOf(available, Number(r.minStockQty ?? 0)) }
      })

      const result = {
        items,
        total: Number(agg?.total ?? 0),
        page,
        pageSize,
        summary: {
          totalMaterials: Number(agg?.total ?? 0),
          lowCount: Number(agg?.lowCount ?? 0),
          outCount: Number(agg?.outCount ?? 0),
        },
      }
      success(res, { ...result, limit: result.pageSize, totalPages: Math.ceil(result.total / result.pageSize) })
    } catch (err) { next(err) }
  },

  /** Available lots of a material, FIFO (oldest received first). */
  materialLots: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const materialId = req.params.materialId
      const lots = await db
        .select({
          id: materialLots.id,
          lotNo: materialLots.lotNo,
          qtyAvailable: materialLots.qtyAvailable,
          unit: materialLots.unit,
          status: materialLots.status,
          storageLocation: materialLots.storageLocation,
          expiryDate: materialLots.expiryDate,
        })
        .from(materialLots)
        .where(and(eq(materialLots.materialId, materialId), eq(materialLots.status, 'AVAILABLE')))
        .orderBy(asc(materialLots.createdAt))
      const now = new Date()
      success(res, lots.map(l => ({ ...l, isExpired: isExpired(l.expiryDate, now) })))
    } catch (err) { next(err) }
  },

  /** Materials at or below min stock, with the shortfall and a reorder suggestion. */
  lowStock: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db
        .select({
          id: materials.id,
          code: materials.code,
          name: materials.name,
          materialType: materials.materialType,
          unit: materials.unit,
          minStockQty: materials.minStockQty,
          reorderQty: materials.reorderQty,
          totalAvailable: sql<string>`${availableQtySql}::text`,
        })
        .from(materials)
        .leftJoin(materialLots, eq(materialLots.materialId, materials.id))
        .where(eq(materials.isActive, true))
        .groupBy(materials.id)
        .having(sql`${materials.minStockQty} is not null and ${availableQtySql} <= ${materials.minStockQty}`)
        .orderBy(materials.name)

      success(res, rows.map(r => {
        const available = Number(r.totalAvailable)
        const minStock = Number(r.minStockQty ?? 0)
        const shortfall = round3(Math.max(minStock - available, 0))
        return {
          ...r,
          totalAvailable: available,
          stockStatus: stockStatusOf(available, minStock),
          shortfall,
          // Order the configured reorder qty, but never less than what brings stock back to min
          suggestedOrderQty: round3(Math.max(Number(r.reorderQty ?? 0), shortfall)),
        }
      }))
    } catch (err) { next(err) }
  },
}
