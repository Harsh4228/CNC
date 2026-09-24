import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, asc, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { items, customers, itemRoutings, routingOperations, operations, vendors, itemBom, materials, workOrders } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { itemCols, routingCols, type ItemInsert, type BomInput, type NewRoutingInput } from '../master.types'
import { listParams, sendPage, paginate, whereAll, searchOn, n, pct, routingStatus } from '../master.helpers'
import { findRouting } from './routing.controller'

const findBom = async (itemId: string) => {
  const rows = await db
    .select({
      id: itemBom.id, materialId: itemBom.materialId, quantityPerPiece: itemBom.quantityPerPiece,
      unit: itemBom.unit, notes: itemBom.notes, materialCode: materials.code, materialName: materials.name,
    })
    .from(itemBom)
    .leftJoin(materials, eq(itemBom.materialId, materials.id))
    .where(eq(itemBom.itemId, itemId))
  const bom = rows.map(({ materialCode, materialName, ...b }) => ({
    ...b, material: materialName ? { code: materialCode, name: materialName } : null,
  }))
  return bom
}

const assertItemExists = async (itemId: string) => {
  const [item] = await db.select({ id: items.id }).from(items).where(eq(items.id, itemId)).limit(1)
  if (!item) throw new AppError('Item not found', 404)
}

export const itemController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const params = listParams(req)
      const where = whereAll([
        searchOn(params.search, items.name, items.code, items.drawingNo),
        params.isActive !== undefined ? eq(items.isActive, params.isActive) : undefined,
      ])
      const result = await paginate(params, items, where, (limit, offset) =>
        db.select({ ...itemCols, customerName: customers.name })
          .from(items)
          .leftJoin(customers, eq(items.customerId, customers.id))
          .where(where)
          .orderBy(asc(items.code))
          .limit(limit)
          .offset(offset))
      const rows = result.items.map(({ customerName, ...r }) => ({ ...r, customer: customerName ? { name: customerName } : null }))
      sendPage(res, { ...result, items: rows })
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [row] = await db
        .select({ ...itemCols, description: items.description, weightKg: items.weightKg, customerName: customers.name })
        .from(items)
        .leftJoin(customers, eq(items.customerId, customers.id))
        .where(eq(items.id, req.params.id))
        .limit(1)
      if (!row) throw new AppError('Item not found', 404)
      const { customerName, ...rest } = row
      const bom = await findBom(req.params.id)
      const item = { ...rest, customer: customerName ? { name: customerName } : null, bom }
      success(res, item)
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as ItemInsert
      const [item] = await db.insert(items).values(data).returning(itemCols)
      success(res, item, 'Item created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as Partial<ItemInsert>
      const [item] = await db.update(items).set(data).where(eq(items.id, req.params.id)).returning(itemCols)
      if (!item) throw new AppError('Item not found', 404)
      success(res, item, 'Item updated')
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await db.update(items).set({ isActive: false }).where(eq(items.id, req.params.id))
      success(res, null, 'Item deactivated')
    } catch (err) { next(err) }
  },

  /** The item's active routing with operation / vendor names, or null. */
  getRouting: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [routing] = await db
        .select(routingCols)
        .from(itemRoutings)
        .where(and(eq(itemRoutings.itemId, req.params.id), eq(itemRoutings.isActive, true)))
        .orderBy(desc(itemRoutings.revision))
        .limit(1)
      if (!routing) return success(res, null)

      const ops = await db
        .select({
          id: routingOperations.id, sequence: routingOperations.sequence, operationId: routingOperations.operationId,
          machineType: routingOperations.machineType, setupTimeMin: routingOperations.setupTimeMin,
          cycleTimeMin: routingOperations.cycleTimeMin, isExternal: routingOperations.isExternal,
          vendorId: routingOperations.vendorId, operationName: operations.name, vendorName: vendors.name,
        })
        .from(routingOperations)
        .leftJoin(operations, eq(routingOperations.operationId, operations.id))
        .leftJoin(vendors, eq(routingOperations.vendorId, vendors.id))
        .where(eq(routingOperations.routingId, routing.id))
        .orderBy(asc(routingOperations.sequence))

      const routingOps = ops.map(({ operationName, vendorName, ...op }) => ({
        ...op,
        operation: operationName ? { name: operationName } : null,
        vendor: vendorName ? { name: vendorName } : null,
      }))
      const activeRouting = { ...routing, status: routingStatus(routing), operations: routingOps }
      success(res, activeRouting)
    } catch (err) { next(err) }
  },

  createRouting: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const itemId = req.params.id
      const data = req.body as NewRoutingInput
      await assertItemExists(itemId)

      const routingId = await db.transaction(async (tx) => {
        const existing = await tx
          .select({ revision: itemRoutings.revision })
          .from(itemRoutings)
          .where(eq(itemRoutings.itemId, itemId))
          .orderBy(desc(itemRoutings.createdAt))
          .limit(1)
        await tx.update(itemRoutings).set({ isActive: false }).where(eq(itemRoutings.itemId, itemId))
        // Auto-increment numeric revisions; if user provided a string keep it
        let nextRev: string
        if (data.revision != null && String(data.revision).trim() !== '') {
          nextRev = String(data.revision)
        } else {
          const lastRev = existing[0]?.revision ?? '0'
          const lastNum = parseInt(lastRev, 10)
          nextRev = String(isNaN(lastNum) ? 1 : lastNum + 1)
        }
        const [routing] = await tx
          .insert(itemRoutings)
          .values({ itemId, revision: nextRev, createdBy: req.user?.userId ?? null })
          .returning({ id: itemRoutings.id })
        const opValues = (data.operations ?? []).map((op, i) => ({
          ...op,
          sequence: op.sequence ?? (i + 1) * 10,
          isExternal: op.isExternal ?? false,
          routingId: routing.id,
        }))
        if (opValues.length) await tx.insert(routingOperations).values(opValues)
        return routing.id
      })

      const routing = await findRouting(routingId)
      success(res, routing, 'Routing created', 201)
    } catch (err) { next(err) }
  },

  getBom: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const bom = await findBom(req.params.id)
      success(res, bom)
    } catch (err) { next(err) }
  },

  upsertBom: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const itemId = req.params.id
      const bomItems = req.body as BomInput[]
      await assertItemExists(itemId)
      await db.transaction(async (tx) => {
        await tx.delete(itemBom).where(eq(itemBom.itemId, itemId))
        if (bomItems.length) await tx.insert(itemBom).values(bomItems.map(b => ({ ...b, itemId })))
      })
      const bom = await findBom(itemId)
      success(res, bom, 'BOM updated')
    } catch (err) { next(err) }
  },

  /** Work-order totals and yield for the item (the page lists WOs from the production API). */
  getProductionAnalytics: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [agg] = await db
        .select({
          total: count(),
          totalQty: sql<string>`coalesce(sum(${workOrders.qty}), 0)`,
          totalCompleted: sql<string>`coalesce(sum(${workOrders.qtyCompleted}), 0)`,
          totalRejected: sql<string>`coalesce(sum(${workOrders.qtyRejected}), 0)`,
        })
        .from(workOrders)
        .where(eq(workOrders.itemId, req.params.id))
      const totalCompleted = n(agg.totalCompleted)
      const totalRejected = n(agg.totalRejected)
      const analytics = {
        summary: {
          total: Number(agg.total),
          totalQty: n(agg.totalQty),
          totalCompleted,
          totalRejected,
          yieldRate: pct(totalCompleted, totalCompleted + totalRejected),
        },
      }
      success(res, analytics)
    } catch (err) { next(err) }
  },
}
