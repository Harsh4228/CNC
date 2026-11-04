// The bar of a work order whose item starts from bar: how much it needs and how much it has been given.
import { and, eq, inArray, or, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { itemBom, items, jobCards, materialIssues, materials, workOrders } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { barNeedForWorkOrder } from '@/modules/master/itemStart'
import { bomRawMaterial } from '@/modules/master/itemScrap'

type Db = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0]

export const workOrderMaterial = async (tx: Db, woId: string) => {
  const [wo] = await tx.select({
    woNo: workOrders.woNo, qty: workOrders.qty, itemId: workOrders.itemId, itemCode: items.code, startFrom: items.startFrom,
    inputKg: items.stockWeightKg, rawMaterialId: items.rawMaterialId,
  }).from(workOrders).innerJoin(items, eq(workOrders.itemId, items.id)).where(eq(workOrders.id, woId)).limit(1)
  if (!wo) throw new AppError('Work order not found', 404)
  const base = { woNo: wo.woNo, itemCode: wo.itemCode, startFrom: wo.startFrom }
  if (wo.startFrom !== 'BAR') return { ...base, material: null, needed: null, issued: 0 }

  // The raw material picked on the item, else the one in its BOM (same rule as quoting)
  let materialId = wo.rawMaterialId
  if (!materialId) {
    const bom = await tx.select({
      materialId: itemBom.materialId, qtyPerPiece: itemBom.quantityPerPiece, unit: itemBom.unit, code: materials.code, name: materials.name,
      unitCost: materials.unitCost, materialType: materials.materialType, materialUnit: materials.unit, scrapRate: sql<string | null>`null`,
    }).from(itemBom).leftJoin(materials, eq(itemBom.materialId, materials.id)).where(eq(itemBom.itemId, wo.itemId))
    materialId = bomRawMaterial(bom)?.materialId ?? null
  }
  if (!materialId) return { ...base, material: null, needed: null, issued: 0 }

  const [material] = await tx.select({ id: materials.id, code: materials.code, name: materials.name, unit: materials.unit })
    .from(materials).where(eq(materials.id, materialId)).limit(1)
  const needed = barNeedForWorkOrder(material?.unit, wo.inputKg === null ? null : Number(wo.inputKg), Number(wo.qty))

  const cards = await tx.select({ id: jobCards.id }).from(jobCards).where(eq(jobCards.woId, woId))
  const [row] = await tx.select({ total: sql<string>`coalesce(sum(${materialIssues.qtyIssued}), 0)` }).from(materialIssues)
    .where(and(
      eq(materialIssues.materialId, materialId),
      or(eq(materialIssues.woId, woId), cards.length ? inArray(materialIssues.jobCardId, cards.map(c => c.id)) : undefined),
    ))
  return { ...base, material: material ?? null, needed, issued: Number(row?.total ?? 0) }
}
