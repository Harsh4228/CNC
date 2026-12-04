// Costing a quotation line from the item's routing and storing it: shop pricing defaults, the frozen
// snapshot of what the price was built from, line values and the quotation total.
// Shared by the quotation, quotation-item and piece-cost controllers.
import { eq, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { quotations, quotationItems } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { getCostingSettings, type CostingSettings } from '@/services/costingSettings'
import type { ShopOverhead } from '@/services/shopOverhead'
import type { MachineTypeRate } from '@/modules/master/machineRates'
import { findPrimaryRevision, type Db } from '@/modules/engineering/drawingLinks'
import { costItem } from './quoteCosting'
import type { ItemCostEstimate } from './sales.types'
import type { QuotationCostInput } from './sales.validation'
import { round, num, defined } from './sales.helpers'
import { computeQuotationLine, type PricingDefaults } from './quotationLine'

export const pricingDefaults = async (): Promise<PricingDefaults> => {
  const s = await getCostingSettings()
  return {
    // Shop cost is in the machine rates: no overhead % on top
    overheadPct: 0, marginPct: s.defaultMarginPercent, scrapPct: s.defaultScrapPercent,
    packingPct: s.packingPercent, freightPerKg: s.freightPerKg,
  }
}

/** What a line's price was built from — frozen on the line (see quoteCosting.ts). */
export type LineSnapshot = Pick<typeof quotationItems.$inferInsert,
  'lotSize' | 'routingId' | 'drawingRevisionId' | 'drawingNo' | 'drawingRevision' | 'isEstimate' | 'costBreakdown' | 'costedAt'>

const snapshotOf = (e: ItemCostEstimate): LineSnapshot => ({
  lotSize: e.lotSize,
  routingId: e.routingId,
  drawingRevisionId: e.drawingRevisionId,
  drawingNo: e.drawingNo,
  drawingRevision: e.drawingRevision,
  isEstimate: e.isEstimate,
  costBreakdown: e.breakdown,
  costedAt: new Date(),
})

/** Manual line (costs typed in): no routing, but the drawing revision is still recorded. */
export const manualSnapshot = async (itemId: string, lotSize: number | null): Promise<LineSnapshot> => {
  const drawing = await findPrimaryRevision(db, itemId)
  return {
    lotSize, routingId: null, isEstimate: false, costBreakdown: null, costedAt: null,
    drawingRevisionId: drawing?.id ?? null, drawingNo: drawing?.drawingNo ?? null, drawingRevision: drawing?.revision ?? null,
  }
}

export const quotationLineValues = (
  quotationId: string, itemId: string, line: ReturnType<typeof computeQuotationLine>, snapshot?: LineSnapshot,
) => ({
  quotationId,
  itemId,
  qty: String(line.qty),
  materialCost: String(line.materialCost),
  machineCost: String(line.machineCost),
  toolingCost: String(line.toolingCost),
  outsourcingCost: String(line.outsourcingCost),
  handlingCost: String(line.handlingCost),
  otherCost: String(line.otherCost),
  scrapPct: String(line.scrapPct),
  nreCost: String(line.nreCost),
  overheadPct: String(line.overheadPct),
  overheadCost: line.overheadCost === null ? null : String(line.overheadCost),
  marginPct: String(line.marginPct),
  packingPct: String(line.packingPct),
  freightCost: String(line.freightCost),
  unitPrice: String(line.unitPrice),
  totalPrice: line.totalPrice.toFixed(2),
  ...snapshot,
})

export const recalcQuotationTotal = async (quotationId: string, tx: Db = db) => {
  const [{ total }] = await tx
    .select({ total: sql<string>`coalesce(sum(${quotationItems.totalPrice}), 0)` })
    .from(quotationItems)
    .where(eq(quotationItems.quotationId, quotationId))
  await tx.update(quotations).set({ totalAmount: num(total).toFixed(2) }).where(eq(quotations.id, quotationId))
}

export const assertDraftQuotation = async (quotationId: string) => {
  const [quot] = await db.select({ status: quotations.status }).from(quotations).where(eq(quotations.id, quotationId)).limit(1)
  if (!quot) throw new AppError('Quotation not found', 404)
  if (quot.status !== 'DRAFT') throw new AppError(`Cannot edit line items of a ${quot.status} quotation`, 400)
}

/** Costs of one piece from the item's routing; `input` values that are set override the calculated ones. */
export const costedLine = async (
  itemId: string, input: QuotationCostInput, lotSize: number | null | undefined, defaults: PricingDefaults,
  shared?: { typeRates?: MachineTypeRate[]; settings?: CostingSettings; overhead?: ShopOverhead; revisionId?: string | null },
) => {
  const estimate = await costItem(itemId, { qty: input.qty, lotSize, ...shared })
  // Freight from the finished weight when the shop quotes freight per kg (else ex-works, freight extra)
  const weight = estimate.breakdown.weightKg
  const freightCost = defaults.freightPerKg > 0 && weight ? round(defaults.freightPerKg * weight, 4) : undefined
  const line = computeQuotationLine({
    freightCost,
    materialCost: estimate.materialCost,
    machineCost: estimate.machineCost,
    toolingCost: estimate.toolingCost,
    outsourcingCost: estimate.outsourcingCost,
    handlingCost: estimate.handlingCost,
    scrapPct: estimate.scrapPct,
    overheadCost: estimate.overheadCost,
    ...defined(input),
    qty: input.qty,
  }, defaults)
  return { line, snapshot: snapshotOf(estimate), warnings: estimate.breakdown.warnings, gaps: estimate.breakdown.gaps ?? [] }
}
