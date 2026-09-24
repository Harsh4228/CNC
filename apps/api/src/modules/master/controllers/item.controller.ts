import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, asc, sql, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  items, customers, itemRoutings, routingOperations, operations, vendors, itemBom, materials, workOrders,
  drawings, drawingRevisions, operationTools, operationGauges,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { redact, type RedactRules } from '@/utils/visibility'
import { itemCols, routingCols, type BomInput, type ItemWithLinks, type NewRoutingInput } from '../master.types'
import { listParams, role, sendPage, paginate, whereAll, searchOn, n, pct, money, routingStatus } from '../master.helpers'
import { findRouting } from './routing.controller'
import { setItemDrawings, syncItemPrimary, flagRoutingForReview, findPrimaryRevision } from '@/modules/engineering/drawingLinks'

// ── Field visibility per role (see utils/visibility) ─────────────────────────
const bomRules: RedactRules = { cost: ['unitCost', 'lineCost'] }
const itemRules: RedactRules = { nested: { bom: bomRules } }

/** BOM lines with material code / name, unit cost and cost per piece (cost fields redacted per role by callers). */
const findBom = async (itemId: string) => {
  const rows = await db
    .select({
      id: itemBom.id, materialId: itemBom.materialId, quantityPerPiece: itemBom.quantityPerPiece,
      unit: itemBom.unit, notes: itemBom.notes, materialCode: materials.code, materialName: materials.name,
      unitCost: materials.unitCost,
    })
    .from(itemBom)
    .leftJoin(materials, eq(itemBom.materialId, materials.id))
    .where(eq(itemBom.itemId, itemId))
  const bom = rows.map(({ materialCode, materialName, ...b }) => ({
    ...b,
    lineCost: money(n(b.quantityPerPiece) * n(b.unitCost)),
    material: materialName ? { code: materialCode, name: materialName } : null,
  }))
  return bom
}

/** The item's drawings (primary first), each with its current revision file. */
const findDrawings = async (itemId: string) => {
  const rows = await db
    .select({
      id: drawings.id, drawingNo: drawings.drawingNo, title: drawings.title, drawingType: drawings.drawingType,
      isPrimary: drawings.isPrimary, currentRevision: drawings.currentRevision,
      filePath: drawingRevisions.filePath, approvedAt: drawingRevisions.approvedAt,
    })
    .from(drawings)
    .leftJoin(drawingRevisions, and(eq(drawingRevisions.drawingId, drawings.id), eq(drawingRevisions.isCurrent, true)))
    .where(eq(drawings.itemId, itemId))
    .orderBy(desc(drawings.isPrimary), asc(drawings.drawingNo))
  return rows
}

const findItem = async (id: string) => {
  const [row] = await db
    .select({ ...itemCols, description: items.description, weightKg: items.weightKg, customerName: customers.name })
    .from(items)
    .leftJoin(customers, eq(items.customerId, customers.id))
    .where(eq(items.id, id))
    .limit(1)
  if (!row) throw new AppError('Item not found', 404)
  const { customerName, ...rest } = row
  const [bom, itemDrawingList] = await Promise.all([findBom(id), findDrawings(id)])
  const item = { ...rest, customer: customerName ? { name: customerName } : null, bom, drawings: itemDrawingList }
  return item
}

const assertItemExists = async (itemId: string) => {
  const [item] = await db.select({ id: items.id }).from(items).where(eq(items.id, itemId)).limit(1)
  if (!item) throw new AppError('Item not found', 404)
}

/** Fails with 422 unless every material id exists. */
const assertMaterialsExist = async (ids: string[]) => {
  if (!ids.length) return
  const found = await db.select({ id: materials.id }).from(materials).where(inArray(materials.id, ids))
  const missing = ids.filter(id => !found.some(f => f.id === id))
  if (missing.length) throw new AppError(`Material not found: ${missing.join(', ')}`, 422)
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** Copies every step of one routing (with its tools and gauges) into another. */
const copyRoutingSteps = async (tx: Tx, fromRoutingId: string, toRoutingId: string) => {
  const steps = await tx.select().from(routingOperations)
    .where(eq(routingOperations.routingId, fromRoutingId))
    .orderBy(asc(routingOperations.sequence))
  if (!steps.length) return

  const stepValues = steps.map(({ id: _id, routingId: _r, ...step }) => ({ ...step, routingId: toRoutingId }))
  const inserted = await tx.insert(routingOperations).values(stepValues).returning({ id: routingOperations.id })
  // Old step id → new step id (insert order is preserved by RETURNING)
  const newIdOf = new Map(steps.map((s, i) => [s.id, inserted[i].id]))
  const oldIds = steps.map(s => s.id)

  const [toolRows, gaugeRows] = await Promise.all([
    tx.select().from(operationTools).where(inArray(operationTools.routingOperationId, oldIds)),
    tx.select().from(operationGauges).where(inArray(operationGauges.routingOperationId, oldIds)),
  ])
  const toolValues = toolRows.map(({ id: _id, routingOperationId, ...t }) => ({ ...t, routingOperationId: newIdOf.get(routingOperationId)! }))
  const gaugeValues = gaugeRows.map(({ id: _id, routingOperationId, ...g }) => ({ ...g, routingOperationId: newIdOf.get(routingOperationId)! }))
  if (toolValues.length) await tx.insert(operationTools).values(toolValues)
  if (gaugeValues.length) await tx.insert(operationGauges).values(gaugeValues)
}

/**
 * Replaces the item's BOM lines and/or drawings inside a transaction (undefined = leave untouched).
 * Drawings follow the shared rules in engineering/drawingLinks (one item per drawing, one primary, ≥ 1 drawing).
 */
const replaceItemLinks = async (
  tx: Tx,
  itemId: string,
  bom: BomInput[] | undefined,
  drawingIds: string[] | undefined,
  primaryDrawingId: string | null | undefined,
) => {
  if (bom) {
    await tx.delete(itemBom).where(eq(itemBom.itemId, itemId))
    if (bom.length) await tx.insert(itemBom).values(bom.map(b => ({ ...b, itemId })))
  }
  if (drawingIds) {
    await setItemDrawings(tx, itemId, drawingIds, primaryDrawingId)
    await flagRoutingForReview(tx, itemId)
  } else if (primaryDrawingId) {
    await syncItemPrimary(tx, itemId, primaryDrawingId)
    await flagRoutingForReview(tx, itemId)
  }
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
      const item = await findItem(req.params.id)
      success(res, redact(role(req), item, itemRules))
    } catch (err) { next(err) }
  },

  /** Item with its BOM lines and drawings (at least one, one primary), saved in one transaction. */
  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { bom, drawingIds, primaryDrawingId, ...fields } = req.body as ItemWithLinks
      await assertMaterialsExist((bom ?? []).map(b => b.materialId))
      const itemId = await db.transaction(async (tx) => {
        const [item] = await tx.insert(items).values(fields).returning({ id: items.id })
        await replaceItemLinks(tx, item.id, bom, drawingIds, primaryDrawingId)
        return item.id
      })
      const item = await findItem(itemId)
      success(res, redact(role(req), item, itemRules), 'Item created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const { bom, drawingIds, primaryDrawingId, ...fields } = req.body as Partial<ItemWithLinks>
      await assertMaterialsExist((bom ?? []).map(b => b.materialId))
      await db.transaction(async (tx) => {
        const [item] = Object.keys(fields).length
          ? await tx.update(items).set(fields).where(eq(items.id, id)).returning({ id: items.id })
          : await tx.select({ id: items.id }).from(items).where(eq(items.id, id)).limit(1)
        if (!item) throw new AppError('Item not found', 404)
        await replaceItemLinks(tx, id, bom, drawingIds, primaryDrawingId)
      })
      const item = await findItem(id)
      success(res, redact(role(req), item, itemRules), 'Item updated')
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

      const primaryRev = await findPrimaryRevision(db, itemId)
      const routingId = await db.transaction(async (tx) => {
        const [{ maxRev }] = await tx
          .select({ maxRev: sql<number>`coalesce(max(${itemRoutings.revision}), 0)::int` })
          .from(itemRoutings)
          .where(eq(itemRoutings.itemId, itemId))
        const [current] = await tx
          .select({ id: itemRoutings.id })
          .from(itemRoutings)
          .where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, true)))
          .orderBy(desc(itemRoutings.revision))
          .limit(1)
        if (data.copyFromCurrent && !current) throw new AppError('This item has no current routing to copy from', 422)

        // The new revision becomes the active one; older revisions stay as history
        await tx.update(itemRoutings).set({ isActive: false }).where(eq(itemRoutings.itemId, itemId))
        const [routing] = await tx
          .insert(itemRoutings)
          .values({
            itemId, revision: data.revision ?? Number(maxRev) + 1, createdBy: req.user?.userId ?? null,
            // Built for the item's current primary drawing revision
            drawingRevisionId: primaryRev?.id ?? null, needsReview: false,
          })
          .returning({ id: itemRoutings.id })

        if (data.copyFromCurrent && current) {
          await copyRoutingSteps(tx, current.id, routing.id)
        } else if (data.operations.length) {
          const opValues = data.operations.map((op, i) => ({
            ...op,
            sequence: op.sequence ?? (i + 1) * 10,
            isExternal: op.isExternal ?? false,
            routingId: routing.id,
          }))
          await tx.insert(routingOperations).values(opValues)
        }
        return routing.id
      })

      const routing = await findRouting(routingId)
      success(res, routing, 'Routing created', 201)
    } catch (err) { next(err) }
  },

  getBom: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const bom = await findBom(req.params.id)
      success(res, redact(role(req), bom, bomRules))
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
      success(res, redact(role(req), bom, bomRules), 'BOM updated')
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
