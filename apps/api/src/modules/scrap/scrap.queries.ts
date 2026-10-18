// Read models of the scrap module. "Expected" is worked out live from the sales order lines and the items' weights
// (quantity × machining scrap per piece), grouped by the scrap type of the item's raw material; "produced" is what the
// ledger says was booked against the order. Nothing here writes.
import { and, eq, inArray, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { salesOrders, soItems, items, materials, itemBom, customers, scrapTypes, scrapLedger } from '@/db/schema'
import { scrapPerPiece, expectedForLine, soScrapStatus, remainingKg, scrapValue, type SoScrapStatus } from './scrap.rules'

const num = (v: unknown) => Number(v ?? 0) || 0
const r3 = (v: number) => Math.round(v * 1000) / 1000

export interface ExpectedLine {
  soId: string
  itemId: string
  itemCode: string
  itemName: string
  qty: number
  scrapKgPerPiece: number | null
  expectedKg: number | null
  scrapTypeId: string | null
  scrapTypeName: string | null
  /** Why nothing is expected: missing weights, material or scrap type */
  gap: string | null
}

/** Scrap type of an item: its raw material's, else its first BOM raw material in kg. */
const scrapTypeByItem = async (itemRows: { id: string; rawMaterialId: string | null }[]) => {
  const out = new Map<string, string | null>()
  const needBom = itemRows.filter(i => !i.rawMaterialId).map(i => i.id)
  const bomRaw = new Map<string, string>()
  if (needBom.length) {
    const rows = await db.select({ itemId: itemBom.itemId, materialId: itemBom.materialId })
      .from(itemBom).innerJoin(materials, eq(itemBom.materialId, materials.id))
      .where(and(inArray(itemBom.itemId, needBom), eq(materials.materialType, 'RAW_MATERIAL'), sql`upper(${materials.unit}) in ('KG', 'KGS')`))
    for (const r of rows) if (!bomRaw.has(r.itemId)) bomRaw.set(r.itemId, r.materialId)
  }
  const materialIds = [...new Set(itemRows.map(i => i.rawMaterialId ?? bomRaw.get(i.id)).filter((x): x is string => !!x))]
  const mats = materialIds.length
    ? await db.select({ id: materials.id, scrapTypeId: materials.scrapTypeId }).from(materials).where(inArray(materials.id, materialIds))
    : []
  const typeOf = new Map(mats.map(m => [m.id, m.scrapTypeId]))
  for (const i of itemRows) {
    const mid = i.rawMaterialId ?? bomRaw.get(i.id) ?? null
    out.set(i.id, mid ? typeOf.get(mid) ?? null : null)
  }
  return out
}

/** Expected scrap per sales order line. Pass `soIds` to limit it. */
export const expectedLines = async (soIds?: string[]): Promise<ExpectedLine[]> => {
  const rows = await db
    .select({
      soId: soItems.soId, itemId: soItems.itemId, qty: soItems.qty,
      itemCode: items.code, itemName: items.name, inputKg: items.stockWeightKg, finishKg: items.weightKg, rawMaterialId: items.rawMaterialId,
    })
    .from(soItems).innerJoin(items, eq(soItems.itemId, items.id))
    .where(soIds ? inArray(soItems.soId, soIds) : undefined)
  if (!rows.length) return []
  const typeOf = await scrapTypeByItem([...new Map(rows.map(r => [r.itemId, { id: r.itemId, rawMaterialId: r.rawMaterialId }])).values()])
  const typeIds = [...new Set([...typeOf.values()].filter((x): x is string => !!x))]
  const types = typeIds.length ? await db.select({ id: scrapTypes.id, name: scrapTypes.name }).from(scrapTypes).where(inArray(scrapTypes.id, typeIds)) : []
  const nameOf = new Map(types.map(t => [t.id, t.name]))
  return rows.map((r): ExpectedLine => {
    const per = scrapPerPiece(num(r.inputKg), num(r.finishKg))
    const scrapTypeId = typeOf.get(r.itemId) ?? null
    const gap = !per ? 'no input and finish weight on the item' : !scrapTypeId ? 'the raw material has no scrap type' : null
    return {
      soId: r.soId, itemId: r.itemId, itemCode: r.itemCode, itemName: r.itemName, qty: num(r.qty),
      scrapKgPerPiece: per?.machiningKg ?? null, expectedKg: gap ? null : expectedForLine(num(r.qty), per),
      scrapTypeId, scrapTypeName: scrapTypeId ? nameOf.get(scrapTypeId) ?? null : null, gap,
    }
  })
}

/** Scrap produced (booked) against each order, by scrap type. */
const producedBySo = async (soIds?: string[]) => {
  const rows = await db
    .select({ soId: scrapLedger.soId, scrapTypeId: scrapLedger.scrapTypeId, kg: sql<string>`coalesce(sum(${scrapLedger.qtyKg}), 0)::text` })
    .from(scrapLedger)
    .where(and(eq(scrapLedger.txnType, 'PRODUCED'), soIds ? inArray(scrapLedger.soId, soIds) : sql`${scrapLedger.soId} is not null`))
    .groupBy(scrapLedger.soId, scrapLedger.scrapTypeId)
  return rows
}

export interface OrderScrap {
  soId: string
  soNo: string
  soStatus: string
  customer: string | null
  expectedKg: number
  producedKg: number
  remainingKg: number
  status: SoScrapStatus
  /** Order lines whose scrap cannot be worked out */
  gaps: number
  /** Expected value at the scrap types' reference prices (null if none has a price) */
  expectedValue: number | null
}

export const orderScrap = async (opts: { soIds?: string[] } = {}): Promise<OrderScrap[]> => {
  const lines = await expectedLines(opts.soIds)
  const produced = await producedBySo(opts.soIds)
  const ids = [...new Set([...lines.map(l => l.soId), ...produced.map(p => p.soId!).filter(Boolean)])]
  if (!ids.length) return []
  const sos = await db
    .select({ id: salesOrders.id, soNo: salesOrders.soNo, status: salesOrders.status, customer: customers.name })
    .from(salesOrders).leftJoin(customers, eq(salesOrders.customerId, customers.id)).where(inArray(salesOrders.id, ids))
  const rates = new Map((await db.select({ id: scrapTypes.id, rate: scrapTypes.ratePerKg }).from(scrapTypes)).map(t => [t.id, t.rate === null ? null : Number(t.rate)]))
  return sos.map((so): OrderScrap => {
    const mine = lines.filter(l => l.soId === so.id)
    const expectedKg = r3(mine.reduce((s, l) => s + (l.expectedKg ?? 0), 0))
    const producedKg = r3(produced.filter(p => p.soId === so.id).reduce((s, p) => s + num(p.kg), 0))
    const values = mine.filter(l => l.expectedKg !== null && l.scrapTypeId && rates.get(l.scrapTypeId) != null)
      .map(l => scrapValue(l.expectedKg!, rates.get(l.scrapTypeId!))!)
    return {
      soId: so.id, soNo: so.soNo, soStatus: so.status, customer: so.customer ?? null,
      expectedKg, producedKg, remainingKg: remainingKg(expectedKg, producedKg), status: soScrapStatus(expectedKg, producedKg),
      gaps: mine.filter(l => l.gap).length, expectedValue: values.length ? Math.round(values.reduce((s, v) => s + v, 0) * 100) / 100 : null,
    }
  }).sort((a, b) => b.soNo.localeCompare(a.soNo))
}
