// Shared helpers for the procurement controllers: paging, line maths, PO totals, PO header lookup.
import { eq, and, sql, inArray } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import { purchaseOrders, poItems, materials } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { assertWholeQty } from '@/utils/units'
import type { PoItemInput } from './procurement.validation'

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

export const round2 = (n: number) => Math.round(n * 100) / 100
export const round3 = (n: number) => Math.round(n * 1000) / 1000
export const pageOf = (q: { page?: number; pageSize?: number }) => {
  const page = q.page ?? 1
  const pageSize = q.pageSize ?? 20
  return { page, pageSize, offset: (page - 1) * pageSize }
}
export const whereOf = (conditions: (SQL | undefined)[]) => {
  const c = conditions.filter((x): x is SQL => !!x)
  return c.length ? and(...c) : undefined
}

/** Line amounts: subtotal = qty × price, tax = subtotal × tax%, total = subtotal + tax. */
export const lineAmounts = (qty: number, price: number, taxPct: number) => {
  const lineSubtotal = qty * price
  const lineTax = lineSubtotal * (taxPct / 100)
  return { lineSubtotal: round2(lineSubtotal), lineTax: round2(lineTax), lineTotal: round2(lineSubtotal + lineTax) }
}

/** PO totals are always recomputed server-side from the stored lines — never taken from the client. */
export const recalcPoTotal = async (tx: Tx | typeof db, poId: string) => {
  const [t] = await tx
    .select({
      subtotal: sql<string>`coalesce(sum(${poItems.qty} * ${poItems.unitPrice}), 0)`,
      tax: sql<string>`coalesce(sum(${poItems.qty} * ${poItems.unitPrice} * coalesce(${poItems.taxPct}, 0) / 100), 0)`,
    })
    .from(poItems)
    .where(eq(poItems.poId, poId))
  const subtotal = Number(t?.subtotal ?? 0)
  const tax = Number(t?.tax ?? 0)
  await tx.update(purchaseOrders).set({
    totalAmount: String(round2(subtotal + tax)),
    taxAmount: String(round2(tax)),
  }).where(eq(purchaseOrders.id, poId))
}

export const getPoHeader = async (id: string) => {
  const [po] = await db
    .select({ id: purchaseOrders.id, status: purchaseOrders.status, poNo: purchaseOrders.poNo })
    .from(purchaseOrders)
    .where(eq(purchaseOrders.id, id))
    .limit(1)
  if (!po) throw new AppError('Purchase order not found', 404)
  return po
}

export const statusResult = { id: purchaseOrders.id, poNo: purchaseOrders.poNo, status: purchaseOrders.status }

export const toItemRow = (poId: string, i: PoItemInput) => ({
  poId,
  materialId: i.materialId,
  itemId: i.itemId,
  description: i.description,
  qty: i.qty,
  unitPrice: i.unitPrice,
  taxPct: i.taxPct,
  notes: i.notes,
})

/** PO lines for a piece-unit material (PCS / NOS) must be a whole number of pieces. */
export const assertPoLinesWhole = async (lines: { materialId?: string | null; itemId?: string | null; qty: string | number }[]) => {
  // Bought items are counted in pieces
  for (const l of lines) if (l.itemId) assertWholeQty('pcs', l.qty, 'Quantity')
  const withMaterial = lines.filter(l => l.materialId)
  if (!withMaterial.length) return
  const rows = await db
    .select({ id: materials.id, unit: materials.unit })
    .from(materials)
    .where(inArray(materials.id, withMaterial.map(l => l.materialId!)))
  const unitById = new Map(rows.map(r => [r.id, r.unit]))
  for (const l of withMaterial) assertWholeQty(unitById.get(l.materialId!), l.qty, 'Quantity')
}
