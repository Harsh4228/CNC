import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, asc, sql, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  items, vendors, itemBom, materials, scrapTypes, workOrders, drawings, drawingRevisions, drawingExtractions,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { redact, type RedactRules } from '@/utils/visibility'
import { peekItemCode } from '../itemCode'
import { itemCols, type BomInput, type ItemWithLinks, type NewItemBody } from '../master.types'
import { listParams, role, sendPage, paginate, whereAll, searchOn, n, pct, money } from '../master.helpers'
import { findRouting } from './routing.controller'
import { setItemDrawings, syncItemPrimary } from '@/modules/engineering/drawingLinks'
import { followPrimaryRevision } from '../revisionRoutings'
import { ensureItemRouting } from '../itemRouting'
import { insertItem, itemUpdateValues } from '../masterWrites'
import { releaseItem, unreleaseItem, releaseBlockers, findDuplicateItems } from '../itemRelease'
import { itemScrap, bomRawMaterial } from '../itemScrap'

// ── Field visibility per role (see utils/visibility) ─────────────────────────
const bomRules: RedactRules = { cost: ['unitCost', 'lineCost', 'scrapRate'] }
const itemRules: RedactRules = {
  cost: ['boughtPricePerPiece'],
  nested: { bom: bomRules, rawMaterial: { cost: ['unitCost', 'scrapRate'] }, scrap: { cost: ['scrapValue'] } },
}

/** BOM lines with material code / name, unit cost and cost per piece (cost fields redacted per role by callers). */
const findBom = async (itemId: string) => {
  const rows = await db
    .select({
      id: itemBom.id, materialId: itemBom.materialId, quantityPerPiece: itemBom.quantityPerPiece,
      unit: itemBom.unit, notes: itemBom.notes, materialCode: materials.code, materialName: materials.name,
      unitCost: materials.unitCost, materialType: materials.materialType, materialUnit: materials.unit,
      scrapRate: scrapTypes.ratePerKg, scrapTypeName: scrapTypes.name,
    })
    .from(itemBom)
    .leftJoin(materials, eq(itemBom.materialId, materials.id))
    .leftJoin(scrapTypes, eq(materials.scrapTypeId, scrapTypes.id))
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
      filePath: drawingRevisions.filePath, modelFilePath: drawingRevisions.modelFilePath, approvedAt: drawingRevisions.approvedAt,
      // Part weight read from the drawing (AI reading) — offered for the item's input / finish weight
      weightKg: sql<string | null>`(${drawingExtractions.rawResult} -> 'part' ->> 'estimatedWeightKg')`,
    })
    .from(drawings)
    .leftJoin(drawingRevisions, and(eq(drawingRevisions.drawingId, drawings.id), eq(drawingRevisions.isCurrent, true)))
    .leftJoin(drawingExtractions, eq(drawingExtractions.revisionId, drawingRevisions.id))
    .where(eq(drawings.itemId, itemId))
    .orderBy(desc(drawings.isPrimary), asc(drawings.drawingNo))
  return rows
}

const findItem = async (id: string) => {
  const [row] = await db
    .select({
      ...itemCols, boughtPricePerPiece: items.boughtPricePerPiece, description: items.description, weightKg: items.weightKg, customerName: vendors.name,
      stockShape: items.stockShape, stockSizeMm: items.stockSizeMm, stockWidthMm: items.stockWidthMm,
      stockLengthMm: items.stockLengthMm, stockWeightKg: items.stockWeightKg, releasedAt: items.releasedAt,
      rawMaterialId: items.rawMaterialId, rmCode: materials.code, rmName: materials.name, rmUnit: materials.unit,
      rmUnitCost: materials.unitCost, rmScrapRate: scrapTypes.ratePerKg, rmScrapType: scrapTypes.name,
    })
    .from(items)
    .leftJoin(vendors, eq(items.customerId, vendors.id))
    .leftJoin(materials, eq(items.rawMaterialId, materials.id))
    .leftJoin(scrapTypes, eq(materials.scrapTypeId, scrapTypes.id))
    .where(eq(items.id, id))
    .limit(1)
  if (!row) throw new AppError('Item not found', 404)
  const { customerName, rmCode, rmName, rmUnit, rmUnitCost, rmScrapRate, rmScrapType, ...rest } = row
  const [bom, itemDrawingList, blockers] = await Promise.all([findBom(id), findDrawings(id), releaseBlockers(id)])
  // Not picked on the item yet: the BOM's raw material (fromBom — the item form preselects it, costing uses it)
  const bomRaw = rest.rawMaterialId || !rest.stockWeightKg ? null : bomRawMaterial(bom)
  const rawMaterial = rest.rawMaterialId
    ? { id: rest.rawMaterialId, code: rmCode, name: rmName, unit: rmUnit, unitCost: rmUnitCost, scrapRate: rmScrapRate, scrapTypeName: rmScrapType, fromBom: false }
    : bomRaw && {
      id: bomRaw.materialId, code: bomRaw.material?.code ?? null, name: bomRaw.material?.name ?? null, unit: bomRaw.materialUnit,
      unitCost: bomRaw.unitCost, scrapRate: bomRaw.scrapRate, scrapTypeName: bomRaw.scrapTypeName, fromBom: true,
    }
  const numOrNull = (v: string | null) => (v === null ? null : Number(v))
  const item = {
    ...rest, customer: customerName ? { name: customerName } : null, bom, drawings: itemDrawingList, rawMaterial,
    scrap: itemScrap(numOrNull(rest.stockWeightKg), numOrNull(rest.weightKg), numOrNull(rawMaterial?.scrapRate ?? null)),
    // What still stops a DRAFT item from being released
    releaseBlockers: rest.status === 'RELEASED' ? [] : blockers,
  }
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
    await followPrimaryRevision(tx, itemId)
  } else if (primaryDrawingId) {
    await syncItemPrimary(tx, itemId, primaryDrawingId)
    await followPrimaryRevision(tx, itemId)
  }
}

export const itemController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(items, ['id', 'code', 'name', 'category', 'drawingNo', 'materialSpec', 'unit', 'customerId', 'isActive', 'customerPartNo', 'status', 'itemType', 'handlingCharge']), items.id)
      const params = listParams(req)
      const where = tq.whereWith(whereAll([
        searchOn(params.search, items.name, items.code, items.drawingNo, items.customerPartNo),
        params.isActive !== undefined ? eq(items.isActive, params.isActive) : undefined,
      ]))
      const result = await paginate(params, items, where, (limit, offset) =>
        db.select({
          ...itemCols, customerName: vendors.name,
          // The item's first photo (an image among its documents) for the list's picture column
          photoPath: sql<string | null>`(select d.file_path from item_documents d where d.item_id = ${items.id}
            and d.file_path ~* '\\.(jpe?g|png|webp|gif)$' order by d.is_main desc, d.created_at desc limit 1)`,
          // Ready to make: a 3D model on a current drawing revision, a routing with steps, and an approved (released) NC program
          readyToMake: sql<boolean>`(exists (select 1 from drawings dr join drawing_revisions rv on rv.drawing_id = dr.id and rv.is_current = true
            where dr.item_id = ${items.id} and rv.model_file_path is not null)
            and exists (select 1 from item_routings ir join routing_operations ro on ro.routing_id = ir.id where ir.item_id = ${items.id} and ir.is_active = true)
            and exists (select 1 from nc_programs np join nc_program_versions nv on nv.nc_program_id = np.id
              where np.item_id = ${items.id} and nv.status = 'RELEASED' and nv.is_current = true))`,
          photoCount: sql<number>`(select count(*)::int from item_documents d where d.item_id = ${items.id}
            and d.file_path ~* '\\.(jpe?g|png|webp|gif)$')`,
        })
          .from(items)
          .leftJoin(vendors, eq(items.customerId, vendors.id))
          .where(where)
          // Newest first (code as a tie-breaker so paging stays stable)
          .orderBy(...tq.orderBy(desc(items.createdAt), asc(items.code)))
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
      const { bom, drawingIds, primaryDrawingId, ...fields } = req.body as NewItemBody
      const materialIds = [...(bom ?? []).map(b => b.materialId), ...(fields.rawMaterialId ? [fields.rawMaterialId] : [])]
      await assertMaterialsExist(materialIds)
      const itemId = await db.transaction(async (tx) => {
        // The code is generated in the insert transaction — the client never sends one
        const item = await insertItem(tx, fields)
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
      const { bom, drawingIds, primaryDrawingId, ...rest } = req.body as Partial<ItemWithLinks>
      const [current] = await db.select({ itemType: items.itemType, rawMaterialId: items.rawMaterialId, startFrom: items.startFrom, boughtPricePerPiece: items.boughtPricePerPiece }).from(items).where(eq(items.id, id)).limit(1)
      if (!current) throw new AppError('Item not found', 404)
      const materialIds = [...(bom ?? []).map(b => b.materialId), ...(rest.rawMaterialId ? [rest.rawMaterialId] : [])]
      await assertMaterialsExist(materialIds)
      // Neither the code nor the type can be changed after creation
      const fields = itemUpdateValues(current, rest) as Record<string, unknown>
      // With a primary drawing the Drawing ID is that drawing's number (Drawings tab), not a typed one
      if ('drawingNo' in fields) {
        const [primary] = await db.select({ id: drawings.id }).from(drawings).where(and(eq(drawings.itemId, id), eq(drawings.isPrimary, true))).limit(1)
        if (primary) delete fields.drawingNo
      }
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

  /** DRAFT → RELEASED (needs an approved primary drawing + approved routing); only released items are quoted / made. */
  release: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await releaseItem(req.params.id, req.user!.userId)
      const item = await findItem(req.params.id)
      success(res, redact(role(req), item, itemRules), 'Item released — it can now be quoted and produced')
    } catch (err) { next(err) }
  },

  unrelease: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await unreleaseItem(req.params.id, req.user!.userId, req.body.reason)
      const item = await findItem(req.params.id)
      success(res, redact(role(req), item, itemRules), 'Item is back to draft')
    } catch (err) { next(err) }
  },

  /** GET /items/next-code?type= — the part code the next new item of this type gets */
  nextCode: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, { code: await peekItemCode((req.query as { type: 'IN_HOUSE' | 'JOB_WORK' }).type) }) } catch (err) { next(err) }
  },

  /** Items already using this code / customer part no / drawing no (warning on the item form). */
  duplicates: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const qy = req.query as { code?: string | null; customerPartNo?: string | null; drawingNo?: string | null; excludeId?: string }
      const duplicates = await findDuplicateItems({
        code: qy.code ?? undefined, customerPartNo: qy.customerPartNo ?? undefined,
        drawingNo: qy.drawingNo ?? undefined, excludeId: qy.excludeId,
      })
      success(res, duplicates)
    } catch (err) { next(err) }
  },

  /** The item's one routing with every step, tool and gauge — created empty (DRAFT) the first time. */
  getRouting: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await assertItemExists(req.params.id)
      const routingId = await ensureItemRouting(db, req.params.id, req.user?.userId ?? null)
      const routing = await findRouting(routingId)
      success(res, routing)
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
