import { eq, and, asc, count, desc, ilike, or, inArray, isNull, gte, lt, sql, SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  rfqs, rfqItems, quotations, quotationItems, salesOrders, soItems, customerComplaints, items, customers,
} from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import {
  getCostingSettings, updateCostingSettings, getQuoteTerms, updateQuoteTerms, type CostingSettings, type QuoteTerms,
} from '@/services/costingSettings'
import { getMachineTypeRates, type MachineTypeRate } from '@/modules/master/machineRates'
import { findPrimaryRevision, type Db } from '@/modules/engineering/drawingLinks'
import { costItem, activeRouting } from './quoteCosting'
import { assertItemsReleased } from '@/modules/master/itemRelease'
import { adminService } from '@/modules/admin/admin.service'
import { env } from '@/config/env'
import type { ItemCostEstimate } from './sales.types'
import type {
  CreateRfq, UpdateRfq, RfqItemInput, CreateQuotation, UpdateQuotation, QuotationCostInput,
  CreateQuotationItem, UpdateQuotationItem, RejectQuotation, UpdateCostingSettings,
  CreateSalesOrder, UpdateSalesOrder, SoItemInput, CreateComplaint, UpdateComplaint, ListParams,
} from './sales.validators'

type RfqStatus = typeof rfqs.$inferSelect['status']
type QuotationStatus = typeof quotations.$inferSelect['status']
type SoStatus = typeof salesOrders.$inferSelect['status']
type ComplaintStatus = typeof customerComplaints.$inferSelect['status']
type ComplaintSeverity = typeof customerComplaints.$inferSelect['severity']

// ── Helpers ──────────────────────────────────────────────────────────────────
const DEFAULT_OVERHEAD_PCT = 15
const DEFAULT_MARGIN_PCT = 20
const DEFAULT_TAX_PCT = 18

const round = (n: number, dp = 2) => Math.round((n + Number.EPSILON) * 10 ** dp) / 10 ** dp
const num = (v: unknown) => Number(v ?? 0) || 0
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0)

const pageOf = (params: { page?: number; pageSize?: number }) => {
  const page = params.page ?? 1
  const pageSize = params.pageSize ?? 20
  return { page, pageSize, offset: (page - 1) * pageSize }
}

const whereOf = (conditions: (SQL | undefined)[]) => {
  const list = conditions.filter((c): c is SQL => !!c)
  return list.length ? and(...list) : undefined
}

/** Drizzle throws on an empty SET — turn that into a clear 400. */
const nonEmpty = <T extends Record<string, unknown>>(values: T) => {
  const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined)) as T
  if (!Object.keys(clean).length) throw new AppError('Nothing to update', 400)
  return clean
}

const customerRef = (id: string | null, name: string | null, code: string | null) =>
  name ? { id, name, code } : null

const itemRef = (name: string | null, code: string | null) => (name ? { name, code } : null)

const assertActiveCustomer = async (customerId: string) => {
  const [customer] = await db.select({ id: customers.id, isActive: customers.isActive })
    .from(customers).where(eq(customers.id, customerId)).limit(1)
  if (!customer) throw new AppError('Customer not found', 404)
  if (!customer.isActive) throw new AppError('Customer is inactive', 400)
}

/** Defaults for fields a line doesn't send (shop costing settings). */
interface PricingDefaults { overheadPct: number; marginPct: number; scrapPct: number; packingPct: number; freightPerKg: number }
const PRICING_DEFAULTS: PricingDefaults = { overheadPct: DEFAULT_OVERHEAD_PCT, marginPct: DEFAULT_MARGIN_PCT, scrapPct: 0, packingPct: 0, freightPerKg: 0 }

const pricingDefaults = async (): Promise<PricingDefaults> => {
  const s = await getCostingSettings()
  return {
    overheadPct: s.defaultOverheadPercent, marginPct: s.defaultMarginPercent, scrapPct: s.defaultScrapPercent,
    packingPct: s.packingPercent, freightPerKg: s.freightPerKg,
  }
}

/**
 * Single source of truth for quotation line pricing (per piece):
 *   base       = material + machine + tooling + outsourcing + other
 *   with scrap = base ÷ (1 − scrap%)                      — the good pieces carry the rejected ones
 *   ex-works   = with scrap × (1 + overhead%) × (1 + margin%)
 *   unitPrice  = ex-works × (1 + packing%) + freight + NRE ÷ qty   (freight and NRE passed on at cost)
 * unless overridden.
 */
export const computeQuotationLine = (i: QuotationCostInput, defaults: PricingDefaults = PRICING_DEFAULTS) => {
  const qty = num(i.qty ?? 1)
  const materialCost = num(i.materialCost)
  const machineCost = num(i.machineCost)
  const toolingCost = num(i.toolingCost)
  const outsourcingCost = num(i.outsourcingCost)
  const otherCost = num(i.otherCost)
  const scrapPct = Math.min(i.scrapPct ?? defaults.scrapPct, 50)
  const nreCost = num(i.nreCost)
  const overheadPct = i.overheadPct ?? defaults.overheadPct
  const marginPct = i.marginPct ?? defaults.marginPct
  const packingPct = i.packingPct ?? defaults.packingPct
  const freightCost = num(i.freightCost)
  const baseCost = materialCost + machineCost + toolingCost + outsourcingCost + otherCost
  const scrapAmount = baseCost * (scrapPct / (100 - scrapPct))
  const costWithScrap = baseCost + scrapAmount
  const overheadAmount = costWithScrap * (overheadPct / 100)
  const costWithOverhead = costWithScrap + overheadAmount
  const nrePerPiece = qty > 0 ? nreCost / qty : 0
  const exWorksPrice = costWithOverhead * (1 + marginPct / 100)
  const packingAmount = exWorksPrice * (packingPct / 100)
  const calculatedUnitPrice = exWorksPrice + packingAmount + freightCost + nrePerPiece
  const unitPrice = round(i.unitPrice ?? calculatedUnitPrice, 4)
  return {
    qty,
    materialCost: round(materialCost, 4),
    machineCost: round(machineCost, 4),
    toolingCost: round(toolingCost, 4),
    outsourcingCost: round(outsourcingCost, 4),
    otherCost: round(otherCost, 4),
    scrapPct,
    nreCost: round(nreCost, 2),
    overheadPct,
    marginPct,
    packingPct,
    freightCost: round(freightCost, 4),
    baseCost: round(baseCost, 4),
    scrapAmount: round(scrapAmount, 4),
    overheadAmount: round(overheadAmount, 4),
    nrePerPiece: round(nrePerPiece, 4),
    exWorksPrice: round(exWorksPrice, 4),
    packingAmount: round(packingAmount, 4),
    calculatedUnitPrice: round(calculatedUnitPrice, 4),
    unitPrice,
    marginAmount: round(unitPrice - costWithOverhead - packingAmount - freightCost - nrePerPiece, 4),
    isOverride: i.unitPrice !== undefined,
    totalPrice: round(unitPrice * qty, 2),
  }
}

/** What a line's price was built from — frozen on the line (see quoteCosting.ts). */
type LineSnapshot = Pick<typeof quotationItems.$inferInsert,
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
const manualSnapshot = async (itemId: string, lotSize: number | null): Promise<LineSnapshot> => {
  const drawing = await findPrimaryRevision(db, itemId)
  return {
    lotSize, routingId: null, isEstimate: false, costBreakdown: null, costedAt: null,
    drawingRevisionId: drawing?.id ?? null, drawingNo: drawing?.drawingNo ?? null, drawingRevision: drawing?.revision ?? null,
  }
}

const quotationLineValues = (
  quotationId: string, itemId: string, line: ReturnType<typeof computeQuotationLine>, snapshot?: LineSnapshot,
) => ({
  quotationId,
  itemId,
  qty: String(line.qty),
  materialCost: String(line.materialCost),
  machineCost: String(line.machineCost),
  toolingCost: String(line.toolingCost),
  outsourcingCost: String(line.outsourcingCost),
  otherCost: String(line.otherCost),
  scrapPct: String(line.scrapPct),
  nreCost: String(line.nreCost),
  overheadPct: String(line.overheadPct),
  marginPct: String(line.marginPct),
  packingPct: String(line.packingPct),
  freightCost: String(line.freightCost),
  unitPrice: String(line.unitPrice),
  totalPrice: line.totalPrice.toFixed(2),
  ...snapshot,
})

/** Subtotal → discount → tax → grand total. */
const quotationSummary = (subtotal: number, discountPct: number, taxPct: number) => {
  const discountAmount = round(subtotal * (discountPct / 100))
  const taxableAmount = round(subtotal - discountAmount)
  const taxAmount = round(taxableAmount * (taxPct / 100))
  return {
    subtotal: round(subtotal),
    discountPct,
    discountAmount,
    taxableAmount,
    taxPct,
    taxAmount,
    grandTotal: round(taxableAmount + taxAmount),
  }
}

/** Letterhead for customer documents: Admin → Settings (company), else the .env defaults. */
const companyDetails = async () => {
  const t = await adminService.getTenantSettings()
  return {
    name: t.company_name || env.COMPANY_NAME,
    gstNumber: t.gst_number || env.COMPANY_GST || null,
    address: t.address || env.COMPANY_ADDRESS || null,
    phone: t.phone || null,
    email: t.email || null,
    logoUrl: t.logo_url || null,
  }
}

const recalcQuotationTotal = async (quotationId: string, tx: Db = db) => {
  const [{ total }] = await tx
    .select({ total: sql<string>`coalesce(sum(${quotationItems.totalPrice}), 0)` })
    .from(quotationItems)
    .where(eq(quotationItems.quotationId, quotationId))
  await tx.update(quotations).set({ totalAmount: num(total).toFixed(2) }).where(eq(quotations.id, quotationId))
}

const assertDraftQuotation = async (quotationId: string) => {
  const [quot] = await db.select({ status: quotations.status }).from(quotations).where(eq(quotations.id, quotationId)).limit(1)
  if (!quot) throw new AppError('Quotation not found', 404)
  if (quot.status !== 'DRAFT') throw new AppError(`Cannot edit line items of a ${quot.status} quotation`, 400)
}

const assertOpenSalesOrder = async (soId: string, action: string) => {
  const [so] = await db.select({ status: salesOrders.status }).from(salesOrders).where(eq(salesOrders.id, soId)).limit(1)
  if (!so) throw new AppError('Sales order not found', 404)
  if (so.status !== 'OPEN') throw new AppError(`Can only ${action} an OPEN sales order`, 400)
}

/** Ordered / dispatched totals per sales order (one grouped query for a page of orders). */
const soQtyTotals = async (soIds: string[]) => {
  if (!soIds.length) return new Map<string, { itemCount: number; totalQty: number; dispatchedQty: number }>()
  const rows = await db
    .select({
      soId: soItems.soId,
      itemCount: count(),
      totalQty: sql<string>`coalesce(sum(${soItems.qty}), 0)`,
      dispatchedQty: sql<string>`coalesce(sum(${soItems.qtyDispatched}), 0)`,
    })
    .from(soItems)
    .where(inArray(soItems.soId, soIds))
    .groupBy(soItems.soId)
  return new Map(rows.map(r => [r.soId, { itemCount: Number(r.itemCount), totalQty: num(r.totalQty), dispatchedQty: num(r.dispatchedQty) }]))
}

// ── Quotation costing / life cycle helpers ───────────────────────────────────
/** Drops undefined keys so a spread doesn't wipe the calculated values. */
const defined = <T extends Record<string, unknown>>(o: T) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>

const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d }
const daysFromNow = (days: number) => { const d = startOfToday(); d.setDate(d.getDate() + days); return d }

/** A DRAFT / SENT quote past its valid-until day reads as EXPIRED (the stored status is left as is). */
const effectiveStatus = (status: QuotationStatus, validUntil: Date | null): QuotationStatus =>
  (status === 'DRAFT' || status === 'SENT') && validUntil && validUntil < startOfToday() ? 'EXPIRED' : status

/** List filter matching effectiveStatus. */
const quotationStatusWhere = (status?: string) => {
  if (!status) return undefined
  const today = startOfToday()
  if (status === 'EXPIRED') {
    return or(eq(quotations.status, 'EXPIRED'), and(inArray(quotations.status, ['DRAFT', 'SENT']), lt(quotations.validUntil, today)))
  }
  if (status === 'DRAFT' || status === 'SENT') {
    return and(eq(quotations.status, status), or(isNull(quotations.validUntil), gte(quotations.validUntil, today)))
  }
  return eq(quotations.status, status as QuotationStatus)
}

/** Costs of one piece from the item's routing; `input` values that are set override the calculated ones. */
const costedLine = async (
  itemId: string, input: QuotationCostInput, lotSize: number | null | undefined, defaults: PricingDefaults,
  shared?: { typeRates: MachineTypeRate[]; settings: CostingSettings },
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
    scrapPct: estimate.scrapPct,
    ...defined(input),
    qty: input.qty,
  }, defaults)
  return { line, snapshot: snapshotOf(estimate), warnings: estimate.breakdown.warnings, gaps: estimate.breakdown.gaps ?? [] }
}

/** Current routing / drawing of each item, to compare with what the lines were priced from. */
const currentItemState = async (itemIds: string[]) => {
  const states = await Promise.all([...new Set(itemIds)].map(async itemId => {
    const [routing, drawing] = await Promise.all([activeRouting(itemId), findPrimaryRevision(db, itemId)])
    return [itemId, { routing, drawing }] as const
  }))
  return new Map(states)
}

interface LineForCheck {
  id: string; itemId: string; itemCode: string | null; routingId: string | null
  drawingRevisionId: string | null; isEstimate: boolean; costedAt: Date | null
}

/**
 * Readiness of each line against today's routing / drawing:
 *  - blockers stop Send / Accept (routing needs review, estimate on a routing that is still not approved
 *    or was changed after costing)
 *  - warnings only inform (drawing or routing changed since costing → recalculate)
 *  - estimateResolved: estimate lines whose routing got approved since, unchanged (the flag can be cleared)
 */
const checkLines = async (lines: LineForCheck[]) => {
  const state = await currentItemState(lines.map(l => l.itemId))
  const perLine = lines.map(l => {
    const { routing, drawing } = state.get(l.itemId)!
    const code = l.itemCode ?? 'Item'
    // The steps were edited after this line was costed (or the item's routing is a different one)
    const routingChanged = !!l.routingId && (
      !routing || routing.id !== l.routingId || (!!l.costedAt && routing.updatedAt > l.costedAt)
    )
    const estimateResolved = l.isEstimate && !routingChanged && !!routing?.approvedAt
    const flags = {
      id: l.id,
      needsReview: !!routing?.needsReview,
      isEstimate: l.isEstimate && !estimateResolved,
      estimateResolved,
      drawingChanged: !!drawing && !!l.drawingRevisionId && drawing.id !== l.drawingRevisionId,
      routingChanged,
      currentDrawingRevision: drawing?.revision ?? null,
      blockers: [] as string[],
      warnings: [] as string[],
    }
    if (flags.needsReview) flags.blockers.push(`${code}: routing needs review (drawing changed)`)
    if (flags.isEstimate) {
      flags.blockers.push(routingChanged
        ? `${code}: routing changed after costing — recalculate`
        : `${code}: priced from a routing that is not approved yet`)
    }
    if (flags.drawingChanged) flags.warnings.push(`${code}: drawing is now rev ${drawing!.revision} — recalculate`)
    if (routingChanged && !flags.isEstimate) flags.warnings.push(`${code}: routing changed since costing — recalculate`)
    return flags
  })
  return perLine
}

const lineCheckCols = {
  id: quotationItems.id, itemId: quotationItems.itemId, itemCode: items.code, routingId: quotationItems.routingId,
  drawingRevisionId: quotationItems.drawingRevisionId, isEstimate: quotationItems.isEstimate, costedAt: quotationItems.costedAt,
}

/** Why a quote can't go out (send / accept); clears estimate flags whose routing got approved meanwhile. */
const assertReadyToIssue = async (tx: Db, quot: { id: string; status: QuotationStatus; validUntil: Date | null }, action: string) => {
  if (quot.status === 'SUPERSEDED') throw new AppError(`Cannot ${action} a superseded quotation — use the latest revision`, 400)
  if (effectiveStatus(quot.status, quot.validUntil) === 'EXPIRED') {
    throw new AppError(`Quotation expired on ${quot.validUntil!.toISOString().slice(0, 10)} — extend its validity first`, 400)
  }
  const lines = await tx.select(lineCheckCols).from(quotationItems)
    .leftJoin(items, eq(quotationItems.itemId, items.id))
    .where(eq(quotationItems.quotationId, quot.id))
  if (!lines.length) throw new AppError(`Add at least one item before you ${action} the quotation`, 400)
  const checks = await checkLines(lines)
  const resolved = checks.filter(c => c.estimateResolved).map(c => c.id)
  if (resolved.length) await tx.update(quotationItems).set({ isEstimate: false }).where(inArray(quotationItems.id, resolved))
  const blockers = checks.flatMap(c => c.blockers)
  if (blockers.length) throw new AppError(`Cannot ${action}: ${blockers.join('; ')}`, 422)
}

export const salesService = {
  // ── RFQ ────────────────────────────────────────────────────────────────────
  listRfqs: async (params: ListParams) => {
    const { page, pageSize, offset } = pageOf(params)
    const where = whereOf([
      params.status ? eq(rfqs.status, params.status as RfqStatus) : undefined,
      params.customerId ? eq(rfqs.customerId, params.customerId) : undefined,
      params.search ? or(ilike(rfqs.rfqNo, `%${params.search}%`), ilike(customers.name, `%${params.search}%`)) : undefined,
    ])

    const rows = await db
      .select({
        id: rfqs.id,
        rfqNo: rfqs.rfqNo,
        customerId: rfqs.customerId,
        receivedDate: rfqs.receivedDate,
        requiredBy: rfqs.requiredBy,
        status: rfqs.status,
        createdAt: rfqs.createdAt,
        customerName: customers.name,
        customerCode: customers.code,
      })
      .from(rfqs)
      .leftJoin(customers, eq(rfqs.customerId, customers.id))
      .where(where)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(rfqs.createdAt))

    const ids = rows.map(r => r.id)
    const counts = ids.length
      ? await db.select({ rfqId: rfqItems.rfqId, n: count() }).from(rfqItems).where(inArray(rfqItems.rfqId, ids)).groupBy(rfqItems.rfqId)
      : []
    const countMap = new Map(counts.map(c => [c.rfqId, Number(c.n)]))

    const [{ total }] = await db
      .select({ total: count() })
      .from(rfqs)
      .leftJoin(customers, eq(rfqs.customerId, customers.id))
      .where(where)

    const itemsOut = rows.map(({ customerName, customerCode, ...r }) => ({
      ...r,
      itemCount: countMap.get(r.id) ?? 0,
      customer: customerRef(r.customerId, customerName, customerCode),
    }))
    return { items: itemsOut, total: Number(total), page, pageSize }
  },

  getRfq: async (id: string) => {
    const [rfq] = await db
      .select({
        id: rfqs.id,
        rfqNo: rfqs.rfqNo,
        customerId: rfqs.customerId,
        receivedDate: rfqs.receivedDate,
        requiredBy: rfqs.requiredBy,
        status: rfqs.status,
        notes: rfqs.notes,
        createdAt: rfqs.createdAt,
        customerName: customers.name,
        customerCode: customers.code,
      })
      .from(rfqs)
      .leftJoin(customers, eq(rfqs.customerId, customers.id))
      .where(eq(rfqs.id, id))
      .limit(1)
    if (!rfq) throw new AppError('RFQ not found', 404)

    const itemRows = await db
      .select({
        id: rfqItems.id,
        itemId: rfqItems.itemId,
        qty: rfqItems.qty,
        lotSize: rfqItems.lotSize,
        drawingNo: rfqItems.drawingNo,
        notes: rfqItems.notes,
        itemName: items.name,
        itemCode: items.code,
      })
      .from(rfqItems)
      .leftJoin(items, eq(rfqItems.itemId, items.id))
      .where(eq(rfqItems.rfqId, id))

    const { customerName, customerCode, ...rest } = rfq
    return {
      ...rest,
      customer: customerRef(rfq.customerId, customerName, customerCode),
      items: itemRows.map(({ itemName, itemCode, ...r }) => ({ ...r, item: itemRef(itemName, itemCode) })),
    }
  },

  createRfq: async (data: CreateRfq, createdBy: string) => {
    await assertActiveCustomer(data.customerId)
    const { rfqItems: lines, ...header } = data
    const rfqNo = await generateNumber('RFQ')
    const [rfq] = await db.insert(rfqs).values({
      ...header,
      rfqNo,
      createdBy,
      receivedDate: header.receivedDate ?? new Date(),
    }).returning({ id: rfqs.id, rfqNo: rfqs.rfqNo, status: rfqs.status })

    if (lines?.length) await db.insert(rfqItems).values(lines.map(i => ({ ...i, rfqId: rfq.id })))
    return rfq
  },

  updateRfq: async (id: string, data: UpdateRfq) => {
    if (data.customerId) await assertActiveCustomer(data.customerId)
    const { receivedDate, ...rest } = data
    const [rfq] = await db.update(rfqs)
      .set(nonEmpty({ ...rest, ...(receivedDate && { receivedDate }) }))
      .where(eq(rfqs.id, id))
      .returning({ id: rfqs.id, rfqNo: rfqs.rfqNo, status: rfqs.status })
    if (!rfq) throw new AppError('RFQ not found', 404)
    return rfq
  },

  addRfqItems: async (rfqId: string, lines: RfqItemInput[]) => {
    const [rfq] = await db.select({ status: rfqs.status }).from(rfqs).where(eq(rfqs.id, rfqId)).limit(1)
    if (!rfq) throw new AppError('RFQ not found', 404)
    if (rfq.status !== 'OPEN') throw new AppError(`Cannot add items to a ${rfq.status} RFQ`, 400)
    return db.insert(rfqItems).values(lines.map(i => ({ ...i, rfqId })))
      .returning({ id: rfqItems.id, itemId: rfqItems.itemId, qty: rfqItems.qty, lotSize: rfqItems.lotSize, drawingNo: rfqItems.drawingNo, notes: rfqItems.notes })
  },

  removeRfqItem: async (rfqId: string, rfqItemId: string) => {
    const [deleted] = await db.delete(rfqItems)
      .where(and(eq(rfqItems.id, rfqItemId), eq(rfqItems.rfqId, rfqId)))
      .returning({ id: rfqItems.id })
    if (!deleted) throw new AppError('RFQ item not found', 404)
    return deleted
  },

  // ── QUOTATIONS ─────────────────────────────────────────────────────────────
  listQuotations: async (params: ListParams) => {
    const { page, pageSize, offset } = pageOf(params)
    const where = whereOf([
      quotationStatusWhere(params.status),
      params.customerId ? eq(quotations.customerId, params.customerId) : undefined,
      params.search ? or(ilike(quotations.quotNo, `%${params.search}%`), ilike(customers.name, `%${params.search}%`)) : undefined,
    ])

    const rows = await db
      .select({
        id: quotations.id,
        quotNo: quotations.quotNo,
        rfqId: quotations.rfqId,
        customerId: quotations.customerId,
        validUntil: quotations.validUntil,
        status: quotations.status,
        revisionNo: quotations.revisionNo,
        totalAmount: quotations.totalAmount,
        createdAt: quotations.createdAt,
        customerName: customers.name,
        customerCode: customers.code,
      })
      .from(quotations)
      .leftJoin(customers, eq(quotations.customerId, customers.id))
      .where(where)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(quotations.createdAt))

    const [{ total }] = await db
      .select({ total: count() })
      .from(quotations)
      .leftJoin(customers, eq(quotations.customerId, customers.id))
      .where(where)

    const itemsOut = rows.map(({ customerName, customerCode, ...q }) => ({
      ...q,
      status: effectiveStatus(q.status, q.validUntil),
      customer: customerRef(q.customerId, customerName, customerCode),
    }))
    return { items: itemsOut, total: Number(total), page, pageSize }
  },

  getQuotation: async (id: string) => {
    const [quot] = await db
      .select({
        id: quotations.id,
        quotNo: quotations.quotNo,
        rfqId: quotations.rfqId,
        customerId: quotations.customerId,
        validUntil: quotations.validUntil,
        status: quotations.status,
        revisionNo: quotations.revisionNo,
        rootQuotationId: quotations.rootQuotationId,
        totalAmount: quotations.totalAmount,
        discountPct: quotations.discountPct,
        taxPct: quotations.taxPct,
        notes: quotations.notes,
        paymentTerms: quotations.paymentTerms,
        deliveryTerms: quotations.deliveryTerms,
        freightTerms: quotations.freightTerms,
        otherTerms: quotations.otherTerms,
        lostReason: quotations.lostReason,
        lostNote: quotations.lostNote,
        competitorPrice: quotations.competitorPrice,
        createdAt: quotations.createdAt,
        customerName: customers.name,
        customerCode: customers.code,
      })
      .from(quotations)
      .leftJoin(customers, eq(quotations.customerId, customers.id))
      .where(eq(quotations.id, id))
      .limit(1)
    if (!quot) throw new AppError('Quotation not found', 404)

    const itemRows = await db
      .select({
        id: quotationItems.id,
        itemId: quotationItems.itemId,
        qty: quotationItems.qty,
        lotSize: quotationItems.lotSize,
        materialCost: quotationItems.materialCost,
        machineCost: quotationItems.machineCost,
        toolingCost: quotationItems.toolingCost,
        outsourcingCost: quotationItems.outsourcingCost,
        otherCost: quotationItems.otherCost,
        scrapPct: quotationItems.scrapPct,
        nreCost: quotationItems.nreCost,
        overheadPct: quotationItems.overheadPct,
        marginPct: quotationItems.marginPct,
        packingPct: quotationItems.packingPct,
        freightCost: quotationItems.freightCost,
        unitPrice: quotationItems.unitPrice,
        totalPrice: quotationItems.totalPrice,
        routingId: quotationItems.routingId,
        drawingRevisionId: quotationItems.drawingRevisionId,
        drawingNo: quotationItems.drawingNo,
        drawingRevision: quotationItems.drawingRevision,
        isEstimate: quotationItems.isEstimate,
        costBreakdown: quotationItems.costBreakdown,
        costedAt: quotationItems.costedAt,
        itemName: items.name,
        itemCode: items.code,
      })
      .from(quotationItems)
      .leftJoin(items, eq(quotationItems.itemId, items.id))
      .where(eq(quotationItems.quotationId, id))

    const rootId = quot.rootQuotationId ?? quot.id
    const [checks, family] = await Promise.all([
      checkLines(itemRows),
      db.select({
        id: quotations.id, quotNo: quotations.quotNo, revisionNo: quotations.revisionNo, status: quotations.status,
        validUntil: quotations.validUntil, totalAmount: quotations.totalAmount, createdAt: quotations.createdAt,
      })
        .from(quotations)
        .where(or(eq(quotations.id, rootId), eq(quotations.rootQuotationId, rootId)))
        .orderBy(asc(quotations.revisionNo)),
    ])
    const checkById = new Map(checks.map(c => [c.id, c]))
    const status = effectiveStatus(quot.status, quot.validUntil)
    const open = status === 'DRAFT' || status === 'SENT'
    const blockers = [
      ...(status === 'EXPIRED' ? ['Quotation has expired — extend its validity'] : []),
      ...(open && !itemRows.length ? ['No items'] : []),
      ...(open ? checks.flatMap(c => c.blockers) : []),
    ]

    const subtotal = itemRows.reduce((s, r) => s + num(r.totalPrice), 0)
    const { customerName, customerCode, ...rest } = quot
    const lines = itemRows.map(({ itemName, itemCode, ...r }) => {
      const { id: _id, blockers: _b, estimateResolved: _e, ...check } = checkById.get(r.id)!
      return { ...r, item: itemRef(itemName, itemCode), check }
    })
    const revisions = family.map(f => ({ ...f, status: effectiveStatus(f.status, f.validUntil) }))
    return {
      ...rest,
      status,
      storedStatus: quot.status,
      customer: customerRef(quot.customerId, customerName, customerCode),
      items: lines,
      revisions,
      isLatestRevision: family[family.length - 1]?.id === quot.id,
      blockers,
      summary: quotationSummary(subtotal, num(quot.discountPct), quot.taxPct == null ? DEFAULT_TAX_PCT : num(quot.taxPct)),
    }
  },

  createQuotation: async (data: CreateQuotation, createdBy: string) => {
    await assertActiveCustomer(data.customerId)
    const { discountPct, taxPct, validUntil, ...rest } = data
    const [{ quoteValidityDays }, terms] = await Promise.all([getCostingSettings(), getQuoteTerms()])
    const quotNo = await generateNumber('QUOTATION')
    const [quot] = await db.insert(quotations).values({
      ...rest,
      // Terms not given start from Quote settings (blank fields arrive as null)
      paymentTerms: rest.paymentTerms ?? terms.paymentTerms,
      deliveryTerms: rest.deliveryTerms ?? terms.deliveryTerms,
      freightTerms: rest.freightTerms ?? terms.freightTerms,
      otherTerms: rest.otherTerms ?? terms.otherTerms,
      quotNo,
      createdBy,
      validUntil: validUntil ?? daysFromNow(quoteValidityDays),
      ...(discountPct !== undefined && { discountPct: String(discountPct) }),
      ...(taxPct !== undefined && { taxPct: String(taxPct) }),
    }).returning({ id: quotations.id, quotNo: quotations.quotNo, status: quotations.status })
    return quot
  },

  /** DRAFT: header fields. SENT: only validity (extend) and notes — prices change through a revision. */
  updateQuotation: async (id: string, data: UpdateQuotation) => {
    const [existing] = await db.select({ status: quotations.status }).from(quotations).where(eq(quotations.id, id)).limit(1)
    if (!existing) throw new AppError('Quotation not found', 404)
    if (existing.status !== 'DRAFT' && existing.status !== 'SENT') throw new AppError(`Cannot edit a ${existing.status} quotation`, 400)
    const pricedFields = [data.discountPct, data.taxPct, data.paymentTerms, data.deliveryTerms, data.freightTerms, data.otherTerms]
    if (existing.status === 'SENT' && pricedFields.some(v => v !== undefined)) {
      throw new AppError('The quotation was sent — revise it to change discount, tax or terms', 400)
    }
    const { discountPct, taxPct, ...rest } = data
    const [quot] = await db.update(quotations).set(nonEmpty({
      ...rest,
      ...(discountPct !== undefined && { discountPct: String(discountPct) }),
      ...(taxPct !== undefined && { taxPct: String(taxPct) }),
    })).where(eq(quotations.id, id))
      .returning({ id: quotations.id, quotNo: quotations.quotNo, status: quotations.status })
    return quot
  },

  /** Quotes every RFQ line from its item's routing; nothing is saved if any item can't be costed. */
  createQuotationFromRfq: async (rfqId: string, createdBy: string) => {
    const [rfq] = await db.select({ id: rfqs.id, customerId: rfqs.customerId, status: rfqs.status })
      .from(rfqs).where(eq(rfqs.id, rfqId)).limit(1)
    if (!rfq) throw new AppError('RFQ not found', 404)
    if (rfq.status !== 'OPEN') throw new AppError(`Cannot quote a ${rfq.status} RFQ`, 400)

    const rfqItemList = await db.select({ itemId: rfqItems.itemId, qty: rfqItems.qty, lotSize: rfqItems.lotSize })
      .from(rfqItems).where(eq(rfqItems.rfqId, rfqId))
    if (!rfqItemList.length) throw new AppError('RFQ has no items to quote', 400)
    await assertItemsReleased(rfqItemList.map(i => i.itemId), 'quote them')

    const [defaults, typeRates, settings, terms] = await Promise.all([pricingDefaults(), getMachineTypeRates(), getCostingSettings(), getQuoteTerms()])
    const costed = await Promise.all(rfqItemList.map(async rfqItem => ({
      itemId: rfqItem.itemId,
      ...await costedLine(rfqItem.itemId, { qty: num(rfqItem.qty) }, rfqItem.lotSize, defaults, { typeRates, settings }),
    })))

    const quotNo = await generateNumber('QUOTATION')
    const quot = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(quotations)
        .values({ ...terms, quotNo, rfqId, customerId: rfq.customerId, createdBy, status: 'DRAFT', validUntil: daysFromNow(settings.quoteValidityDays) })
        .returning({ id: quotations.id, quotNo: quotations.quotNo, status: quotations.status })
      await tx.insert(quotationItems).values(costed.map(c => quotationLineValues(created.id, c.itemId, c.line, c.snapshot)))
      await recalcQuotationTotal(created.id, tx)
      await tx.update(rfqs).set({ status: 'QUOTED' }).where(eq(rfqs.id, rfqId))
      return created
    })
    const warnings = costed.flatMap(c => c.warnings)
    return { ...quot, warnings }
  },

  sendQuotation: async (id: string) => {
    return db.transaction(async (tx) => {
      const [quot] = await tx.select({ id: quotations.id, status: quotations.status, validUntil: quotations.validUntil })
        .from(quotations).where(eq(quotations.id, id)).for('update').limit(1)
      if (!quot) throw new AppError('Quotation not found', 404)
      if (quot.status !== 'DRAFT') throw new AppError(`Cannot send a ${quot.status} quotation`, 400)
      await assertReadyToIssue(tx, quot, 'send')
      const [updated] = await tx.update(quotations).set({ status: 'SENT' }).where(eq(quotations.id, id))
        .returning({ id: quotations.id, quotNo: quotations.quotNo, status: quotations.status })
      return updated
    })
  },

  /**
   * Customer accepted → sales order, in one transaction (row lock on the quote). Accepting again returns the
   * same order. Each SO line keeps the drawing revision and routing the price was built on.
   */
  acceptQuotation: async (id: string, createdBy: string) => {
    return db.transaction(async (tx) => {
      const [quot] = await tx
        .select({ id: quotations.id, customerId: quotations.customerId, status: quotations.status, validUntil: quotations.validUntil })
        .from(quotations).where(eq(quotations.id, id)).for('update').limit(1)
      if (!quot) throw new AppError('Quotation not found', 404)
      if (quot.status === 'ACCEPTED') {
        const [existing] = await tx.select({ id: salesOrders.id, soNo: salesOrders.soNo, status: salesOrders.status })
          .from(salesOrders).where(eq(salesOrders.quotationId, id)).limit(1)
        if (existing) return existing
      }
      if (!['DRAFT', 'SENT', 'SUPERSEDED'].includes(quot.status)) throw new AppError(`Cannot accept a ${quot.status} quotation`, 400)
      await assertReadyToIssue(tx, quot, 'accept')

      await tx.update(quotations).set({ status: 'ACCEPTED' }).where(eq(quotations.id, id))
      const soNo = await generateNumber('SALES_ORDER', tx)
      const [so] = await tx
        .insert(salesOrders)
        .values({ soNo, customerId: quot.customerId, quotationId: id, soDate: new Date(), status: 'OPEN', createdBy })
        .returning({ id: salesOrders.id, soNo: salesOrders.soNo, status: salesOrders.status })

      const qItems = await tx
        .select({
          itemId: quotationItems.itemId, qty: quotationItems.qty, unitPrice: quotationItems.unitPrice,
          drawingRevision: quotationItems.drawingRevision, drawingRevisionId: quotationItems.drawingRevisionId,
          routingId: quotationItems.routingId,
        })
        .from(quotationItems).where(eq(quotationItems.quotationId, id))
      const soLines = qItems.map(qi => ({
        soId: so.id, itemId: qi.itemId, qty: qi.qty, unitPrice: qi.unitPrice ?? '0',
        drawingRev: qi.drawingRevision, drawingRevisionId: qi.drawingRevisionId, routingId: qi.routingId,
      }))
      if (soLines.length) await tx.insert(soItems).values(soLines)
      return so
    })
  },

  /** Lost quote: why (PRICE / DELIVERY / TECHNICAL / NO_RESPONSE / OTHER), a note and the competitor's price. */
  rejectQuotation: async (id: string, data: RejectQuotation) => {
    const [quot] = await db.select({ id: quotations.id, quotNo: quotations.quotNo, rfqId: quotations.rfqId, status: quotations.status })
      .from(quotations).where(eq(quotations.id, id)).limit(1)
    if (!quot) throw new AppError('Quotation not found', 404)
    if (!['DRAFT', 'SENT', 'EXPIRED'].includes(quot.status)) throw new AppError(`Cannot reject a ${quot.status} quotation`, 400)
    await db.update(quotations).set({
      status: 'REJECTED',
      lostReason: data.reason,
      lostNote: data.note ?? null,
      competitorPrice: data.competitorPrice == null ? null : String(data.competitorPrice),
    }).where(eq(quotations.id, id))
    if (quot.rfqId) await db.update(rfqs).set({ status: 'OPEN' }).where(eq(rfqs.id, quot.rfqId))
    return { id: quot.id, quotNo: quot.quotNo, status: 'REJECTED' as const }
  },

  /**
   * New revision (R1, R2 …) of a sent / lost / expired quote: copies the header and lines into a DRAFT with a
   * fresh validity; the old one becomes SUPERSEDED. Only the latest revision can be revised, sent or accepted.
   */
  reviseQuotation: async (id: string, createdBy: string) => {
    const { quoteValidityDays } = await getCostingSettings()
    return db.transaction(async (tx) => {
      const [quot] = await tx.select().from(quotations).where(eq(quotations.id, id)).for('update').limit(1)
      if (!quot) throw new AppError('Quotation not found', 404)
      if (quot.status === 'DRAFT') throw new AppError('This revision is still a draft — edit it directly', 400)
      if (quot.status === 'SUPERSEDED') throw new AppError('A newer revision exists — revise the latest one', 400)
      if (quot.status === 'ACCEPTED') throw new AppError('An accepted quotation cannot be revised', 400)

      const rootId = quot.rootQuotationId ?? quot.id
      const [root] = await tx.select({ quotNo: quotations.quotNo }).from(quotations).where(eq(quotations.id, rootId)).limit(1)
      const [{ maxRev }] = await tx.select({ maxRev: sql<number>`coalesce(max(${quotations.revisionNo}), 0)` })
        .from(quotations).where(or(eq(quotations.id, rootId), eq(quotations.rootQuotationId, rootId)))
      const revisionNo = Number(maxRev) + 1

      const [created] = await tx.insert(quotations).values({
        quotNo: `${root?.quotNo ?? quot.quotNo}-R${revisionNo}`,
        rfqId: quot.rfqId,
        customerId: quot.customerId,
        validUntil: daysFromNow(quoteValidityDays),
        status: 'DRAFT',
        totalAmount: quot.totalAmount,
        discountPct: quot.discountPct,
        taxPct: quot.taxPct,
        notes: quot.notes,
        paymentTerms: quot.paymentTerms,
        deliveryTerms: quot.deliveryTerms,
        freightTerms: quot.freightTerms,
        otherTerms: quot.otherTerms,
        revisionNo,
        rootQuotationId: rootId,
        createdBy,
      }).returning({ id: quotations.id, quotNo: quotations.quotNo, status: quotations.status, revisionNo: quotations.revisionNo })

      const lines = await tx.select().from(quotationItems).where(eq(quotationItems.quotationId, id))
      const copies = lines.map(({ id: _id, quotationId: _q, ...line }) => ({ ...line, quotationId: created.id }))
      if (copies.length) await tx.insert(quotationItems).values(copies)
      await tx.update(quotations).set({ status: 'SUPERSEDED' }).where(eq(quotations.id, id))
      return created
    })
  },

  /** Live pricing preview for the line-item form — nothing is saved. */
  calculateQuotationItem: async (data: QuotationCostInput) => computeQuotationLine(data, await pricingDefaults()),

  /** Cost build-up of an item from its routing for a qty / lot size — preview only. */
  estimateItem: async (itemId: string, qty: number, lotSize?: number) => costItem(itemId, { qty, lotSize }),

  addQuotationItem: async (quotationId: string, data: CreateQuotationItem) => {
    await assertDraftQuotation(quotationId)
    await assertItemsReleased([data.itemId], 'quote them')
    const { itemId, lotSize, autoCost, ...input } = data
    const defaults = await pricingDefaults()
    const { line, snapshot, warnings } = autoCost === false
      ? { line: computeQuotationLine(input, defaults), snapshot: await manualSnapshot(itemId, lotSize ?? null), warnings: [] as string[] }
      : await costedLine(itemId, input, lotSize, defaults)
    const [inserted] = await db.insert(quotationItems).values(quotationLineValues(quotationId, itemId, line, snapshot))
      .returning({ id: quotationItems.id })
    await recalcQuotationTotal(quotationId)
    return { id: inserted.id, itemId, ...line, isEstimate: snapshot.isEstimate, warnings }
  },

  /**
   * Patch a line. A line costed from the routing is re-costed when the item, qty or lot size changes
   * (setup share depends on them) or when recost is sent; costs sent in the patch still win.
   */
  updateQuotationItem: async (quotationId: string, quotItemId: string, data: UpdateQuotationItem) => {
    await assertDraftQuotation(quotationId)
    const [existing] = await db.select().from(quotationItems)
      .where(and(eq(quotationItems.id, quotItemId), eq(quotationItems.quotationId, quotationId)))
      .limit(1)
    if (!existing) throw new AppError('Quotation item not found', 404)

    const { recost, lotSize, itemId: newItemId, ...patch } = data
    const itemId = newItemId ?? existing.itemId
    const qty = patch.qty ?? num(existing.qty)
    const lot = lotSize ?? existing.lotSize
    const costedFromRouting = existing.costedAt !== null
    const itemChanged = itemId !== existing.itemId
    if (itemChanged) await assertItemsReleased([itemId], 'quote them')
    const needsRecost = !!recost || (costedFromRouting && (itemChanged || patch.qty !== undefined || lotSize !== undefined))

    const stored: QuotationCostInput = {
      qty,
      materialCost: num(existing.materialCost),
      machineCost: num(existing.machineCost),
      toolingCost: num(existing.toolingCost),
      outsourcingCost: num(existing.outsourcingCost),
      otherCost: num(existing.otherCost),
      scrapPct: num(existing.scrapPct),
      nreCost: num(existing.nreCost),
      overheadPct: num(existing.overheadPct),
      marginPct: num(existing.marginPct),
      packingPct: num(existing.packingPct),
      freightCost: num(existing.freightCost),
    }
    const defaults = await pricingDefaults()
    let result: { line: ReturnType<typeof computeQuotationLine>; snapshot?: LineSnapshot; warnings: string[] }
    if (needsRecost) {
      // Fresh routing costs; the line's own other / NRE / overhead / margin stay unless patched
      const { materialCost: _m, machineCost: _c, toolingCost: _t, outsourcingCost: _o, scrapPct: _s, ...kept } = stored
      result = await costedLine(itemId, { ...kept, ...defined(patch), qty }, lot, defaults)
    } else {
      const snapshot = itemChanged ? await manualSnapshot(itemId, lot ?? null) : lotSize !== undefined ? { lotSize } : undefined
      result = { line: computeQuotationLine({ ...stored, ...defined(patch), qty }, defaults), snapshot, warnings: [] }
    }
    await db.update(quotationItems).set(quotationLineValues(quotationId, itemId, result.line, result.snapshot))
      .where(eq(quotationItems.id, quotItemId))
    await recalcQuotationTotal(quotationId)
    return { id: quotItemId, itemId, ...result.line, warnings: result.warnings }
  },

  /** Re-costs every routing-costed line of a draft from today's rates, routing and tool data. */
  recostQuotation: async (quotationId: string) => {
    await assertDraftQuotation(quotationId)
    const lines = await db.select().from(quotationItems).where(eq(quotationItems.quotationId, quotationId))
    const [defaults, typeRates, settings] = await Promise.all([pricingDefaults(), getMachineTypeRates(), getCostingSettings()])
    const updates = await Promise.all(lines.filter(x => x.costedAt !== null).map(async l => {
      const input: QuotationCostInput = {
        qty: num(l.qty), otherCost: num(l.otherCost), nreCost: num(l.nreCost),
        overheadPct: num(l.overheadPct), marginPct: num(l.marginPct),
        packingPct: num(l.packingPct), freightCost: num(l.freightCost),
      }
      return { id: l.id, itemId: l.itemId, ...await costedLine(l.itemId, input, l.lotSize, defaults, { typeRates, settings }) }
    }))
    await db.transaction(async (tx) => {
      for (const u of updates) {
        await tx.update(quotationItems).set(quotationLineValues(quotationId, u.itemId, u.line, u.snapshot)).where(eq(quotationItems.id, u.id))
      }
      await recalcQuotationTotal(quotationId, tx)
    })
    const warnings = updates.flatMap(u => u.warnings)
    return { recosted: updates.length, manual: lines.length - updates.length, warnings }
  },

  removeQuotationItem: async (quotationId: string, quotItemId: string) => {
    await assertDraftQuotation(quotationId)
    const [deleted] = await db.delete(quotationItems)
      .where(and(eq(quotationItems.id, quotItemId), eq(quotationItems.quotationId, quotationId)))
      .returning({ id: quotationItems.id })
    if (!deleted) throw new AppError('Quotation item not found', 404)
    await recalcQuotationTotal(quotationId)
    return deleted
  },

  // ── COSTING SETTINGS ───────────────────────────────────────────────────────
  getCostingSettings: () => getCostingSettings(),
  updateCostingSettings: (data: UpdateCostingSettings, updatedBy: string) => updateCostingSettings(data, updatedBy),
  getQuoteTerms: () => getQuoteTerms(),
  updateQuoteTerms: (data: Partial<QuoteTerms>, updatedBy: string) => updateQuoteTerms(data, updatedBy),

  /**
   * Cost of one piece of an item from its routing, priced exactly like a new quote line with the shop defaults
   * (scrap, overhead, margin, packing, freight) — Item → Piece cost.
   */
  pieceCost: async (itemId: string, qty: number, lotSize?: number) => {
    const defaults = await pricingDefaults()
    const { line, snapshot } = await costedLine(itemId, { qty }, lotSize, defaults)
    return { breakdown: snapshot.costBreakdown as ItemCostEstimate['breakdown'], isEstimate: snapshot.isEstimate,
      drawingNo: snapshot.drawingNo, drawingRevision: snapshot.drawingRevision, price: line }
  },

  /**
   * What the customer receives: header, company and customer details, items with drawing revision, prices,
   * totals and terms. Built from an explicit list of fields — internal costs, margins and breakdowns never
   * leave the server here.
   */
  quotationDocument: async (id: string) => {
    const [q] = await db
      .select({
        id: quotations.id, quotNo: quotations.quotNo, status: quotations.status, revisionNo: quotations.revisionNo,
        createdAt: quotations.createdAt, validUntil: quotations.validUntil,
        discountPct: quotations.discountPct, taxPct: quotations.taxPct, notes: quotations.notes,
        paymentTerms: quotations.paymentTerms, deliveryTerms: quotations.deliveryTerms,
        freightTerms: quotations.freightTerms, otherTerms: quotations.otherTerms,
        rfqNo: rfqs.rfqNo,
        customerName: customers.name, customerCode: customers.code, customerAddress: customers.address,
        customerState: customers.state, customerGst: customers.gstNumber,
        customerContact: customers.contactPerson, customerPhone: customers.phone, customerEmail: customers.email,
      })
      .from(quotations)
      .innerJoin(customers, eq(quotations.customerId, customers.id))
      .leftJoin(rfqs, eq(quotations.rfqId, rfqs.id))
      .where(eq(quotations.id, id))
      .limit(1)
    if (!q) throw new AppError('Quotation not found', 404)

    const lines = await db
      .select({
        itemCode: items.code, itemName: items.name, customerPartNo: items.customerPartNo,
        drawingNo: quotationItems.drawingNo, drawingRevision: quotationItems.drawingRevision,
        qty: quotationItems.qty, unitPrice: quotationItems.unitPrice, totalPrice: quotationItems.totalPrice,
      })
      .from(quotationItems)
      .innerJoin(items, eq(quotationItems.itemId, items.id))
      .where(eq(quotationItems.quotationId, id))
      .orderBy(asc(items.code))

    const company = await companyDetails()
    const subtotal = lines.reduce((s, l) => s + num(l.totalPrice), 0)
    return {
      quotation: {
        quotNo: q.quotNo, status: effectiveStatus(q.status, q.validUntil), revisionNo: q.revisionNo,
        date: q.createdAt, validUntil: q.validUntil, rfqNo: q.rfqNo, notes: q.notes,
      },
      company,
      customer: {
        name: q.customerName, code: q.customerCode, address: q.customerAddress, state: q.customerState,
        gstNumber: q.customerGst, contactPerson: q.customerContact, phone: q.customerPhone, email: q.customerEmail,
      },
      lines: lines.map((l, i) => ({
        sr: i + 1, itemCode: l.itemCode, description: l.itemName, customerPartNo: l.customerPartNo,
        drawingNo: l.drawingNo, drawingRevision: l.drawingRevision,
        qty: num(l.qty), unitPrice: round(num(l.unitPrice), 2), totalPrice: round(num(l.totalPrice), 2),
      })),
      summary: quotationSummary(subtotal, num(q.discountPct), num(q.taxPct ?? DEFAULT_TAX_PCT)),
      terms: { payment: q.paymentTerms, delivery: q.deliveryTerms, freight: q.freightTerms, other: q.otherTerms },
    }
  },

  // ── SALES ORDERS ───────────────────────────────────────────────────────────
  listSalesOrders: async (params: ListParams) => {
    const { page, pageSize, offset } = pageOf(params)
    const where = whereOf([
      params.customerId ? eq(salesOrders.customerId, params.customerId) : undefined,
      params.status ? eq(salesOrders.status, params.status as SoStatus) : undefined,
      params.search
        ? or(
          ilike(salesOrders.soNo, `%${params.search}%`),
          ilike(salesOrders.customerPoNo, `%${params.search}%`),
          ilike(customers.name, `%${params.search}%`),
        )
        : undefined,
    ])

    const rows = await db
      .select({
        id: salesOrders.id,
        soNo: salesOrders.soNo,
        customerId: salesOrders.customerId,
        quotationId: salesOrders.quotationId,
        customerPoNo: salesOrders.customerPoNo,
        soDate: salesOrders.soDate,
        deliveryDate: salesOrders.deliveryDate,
        status: salesOrders.status,
        createdAt: salesOrders.createdAt,
        customerName: customers.name,
        customerCode: customers.code,
      })
      .from(salesOrders)
      .leftJoin(customers, eq(salesOrders.customerId, customers.id))
      .where(where)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(salesOrders.createdAt))

    const totals = await soQtyTotals(rows.map(r => r.id))
    const [{ total }] = await db
      .select({ total: count() })
      .from(salesOrders)
      .leftJoin(customers, eq(salesOrders.customerId, customers.id))
      .where(where)

    const itemsOut = rows.map(({ customerName, customerCode, ...s }) => {
      const t = totals.get(s.id) ?? { itemCount: 0, totalQty: 0, dispatchedQty: 0 }
      return {
        ...s,
        customer: customerRef(s.customerId, customerName, customerCode),
        itemCount: t.itemCount,
        totalQty: t.totalQty,
        dispatchedQty: t.dispatchedQty,
        dispatchPct: pct(t.dispatchedQty, t.totalQty),
      }
    })
    return { items: itemsOut, total: Number(total), page, pageSize }
  },

  getSalesOrder: async (id: string) => {
    const [so] = await db
      .select({
        id: salesOrders.id,
        soNo: salesOrders.soNo,
        customerId: salesOrders.customerId,
        quotationId: salesOrders.quotationId,
        customerPoNo: salesOrders.customerPoNo,
        soDate: salesOrders.soDate,
        deliveryDate: salesOrders.deliveryDate,
        status: salesOrders.status,
        notes: salesOrders.notes,
        createdAt: salesOrders.createdAt,
        customerName: customers.name,
        customerGstNumber: customers.gstNumber,
      })
      .from(salesOrders)
      .leftJoin(customers, eq(salesOrders.customerId, customers.id))
      .where(eq(salesOrders.id, id))
      .limit(1)
    if (!so) throw new AppError('Sales order not found', 404)

    const itemRows = await db
      .select({
        id: soItems.id,
        itemId: soItems.itemId,
        qty: soItems.qty,
        qtyDispatched: soItems.qtyDispatched,
        unitPrice: soItems.unitPrice,
        drawingRev: soItems.drawingRev,
        deliveryDate: soItems.deliveryDate,
        itemName: items.name,
        itemCode: items.code,
      })
      .from(soItems)
      .leftJoin(items, eq(soItems.itemId, items.id))
      .where(eq(soItems.soId, id))

    const lines = itemRows.map(({ itemName, itemCode, ...r }) => {
      const qty = num(r.qty)
      const dispatched = num(r.qtyDispatched)
      return {
        ...r,
        item: itemRef(itemName, itemCode),
        lineTotal: round(qty * num(r.unitPrice)),
        remainingQty: qty - dispatched,
        dispatchPct: pct(dispatched, qty),
      }
    })

    const totalQty = lines.reduce((s, l) => s + num(l.qty), 0)
    const dispatchedQty = lines.reduce((s, l) => s + num(l.qtyDispatched), 0)
    const totalAmount = round(lines.reduce((s, l) => s + l.lineTotal, 0))

    const { customerName, customerGstNumber, ...rest } = so
    return {
      ...rest,
      totalAmount,
      customer: { id: so.customerId, name: customerName, gstNumber: customerGstNumber },
      items: lines,
      summary: { totalAmount, totalQty, dispatchedQty, remainingQty: totalQty - dispatchedQty, dispatchPct: pct(dispatchedQty, totalQty) },
    }
  },

  createSalesOrder: async (data: CreateSalesOrder, createdBy: string) => {
    await assertActiveCustomer(data.customerId)
    if (data.quotationId) {
      const [quot] = await db.select({ id: quotations.id }).from(quotations).where(eq(quotations.id, data.quotationId)).limit(1)
      if (!quot) throw new AppError('Quotation not found', 404)
    }

    const soNo = await generateNumber('SALES_ORDER')
    const { items: lineItems, ...soData } = data
    const [so] = await db.insert(salesOrders).values({
      ...soData,
      soNo,
      createdBy,
      soDate: soData.soDate ?? new Date(),
    }).returning({ id: salesOrders.id, soNo: salesOrders.soNo, status: salesOrders.status })

    if (lineItems?.length) await db.insert(soItems).values(lineItems.map(i => ({ ...i, soId: so.id })))
    return so
  },

  updateSalesOrder: async (id: string, data: UpdateSalesOrder) => {
    if (data.quotationId) {
      const [quot] = await db.select({ id: quotations.id }).from(quotations).where(eq(quotations.id, data.quotationId)).limit(1)
      if (!quot) throw new AppError('Quotation not found', 404)
    }
    const { soDate, ...rest } = data
    const [so] = await db.update(salesOrders)
      .set(nonEmpty({ ...rest, ...(soDate && { soDate }) }))
      .where(eq(salesOrders.id, id))
      .returning({ id: salesOrders.id, soNo: salesOrders.soNo, status: salesOrders.status })
    if (!so) throw new AppError('Sales order not found', 404)
    return so
  },

  cancelSalesOrder: async (id: string) => {
    const [so] = await db.select({ status: salesOrders.status }).from(salesOrders).where(eq(salesOrders.id, id)).limit(1)
    if (!so) throw new AppError('Sales order not found', 404)
    if (['CANCELLED', 'CLOSED', 'INVOICED'].includes(so.status)) throw new AppError(`Cannot cancel a ${so.status} sales order`, 400)
    const [updated] = await db.update(salesOrders).set({ status: 'CANCELLED' }).where(eq(salesOrders.id, id))
      .returning({ id: salesOrders.id, soNo: salesOrders.soNo, status: salesOrders.status })
    return updated
  },

  closeSalesOrder: async (id: string) => {
    const [so] = await db.select({ status: salesOrders.status }).from(salesOrders).where(eq(salesOrders.id, id)).limit(1)
    if (!so) throw new AppError('Sales order not found', 404)
    if (['CANCELLED', 'CLOSED'].includes(so.status)) throw new AppError(`Cannot close a ${so.status} sales order`, 400)
    const [updated] = await db.update(salesOrders).set({ status: 'CLOSED' }).where(eq(salesOrders.id, id))
      .returning({ id: salesOrders.id, soNo: salesOrders.soNo, status: salesOrders.status })
    return updated
  },

  addSoItem: async (soId: string, data: SoItemInput) => {
    await assertOpenSalesOrder(soId, 'add items to')
    const [item] = await db.insert(soItems).values({ ...data, soId })
      .returning({ id: soItems.id, itemId: soItems.itemId, qty: soItems.qty, unitPrice: soItems.unitPrice })
    return item
  },

  removeSoItem: async (soId: string, soItemId: string) => {
    await assertOpenSalesOrder(soId, 'remove items from')
    const [deleted] = await db.delete(soItems).where(and(eq(soItems.id, soItemId), eq(soItems.soId, soId)))
      .returning({ id: soItems.id })
    if (!deleted) throw new AppError('SO item not found', 404)
    return deleted
  },

  // ── COMPLAINTS ─────────────────────────────────────────────────────────────
  listComplaints: async (params: ListParams) => {
    const { page, pageSize, offset } = pageOf(params)
    const where = whereOf([
      params.status ? eq(customerComplaints.status, params.status as ComplaintStatus) : undefined,
      params.severity ? eq(customerComplaints.severity, params.severity as ComplaintSeverity) : undefined,
      params.customerId ? eq(customerComplaints.customerId, params.customerId) : undefined,
      params.search
        ? or(
          ilike(customerComplaints.complaintNo, `%${params.search}%`),
          ilike(customerComplaints.description, `%${params.search}%`),
          ilike(customers.name, `%${params.search}%`),
        )
        : undefined,
    ])

    const rows = await db
      .select({
        id: customerComplaints.id,
        complaintNo: customerComplaints.complaintNo,
        customerId: customerComplaints.customerId,
        soId: customerComplaints.soId,
        complaintDate: customerComplaints.complaintDate,
        description: customerComplaints.description,
        severity: customerComplaints.severity,
        status: customerComplaints.status,
        customerName: customers.name,
        customerCode: customers.code,
      })
      .from(customerComplaints)
      .leftJoin(customers, eq(customerComplaints.customerId, customers.id))
      .where(where)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(customerComplaints.createdAt))

    const [{ total }] = await db
      .select({ total: count() })
      .from(customerComplaints)
      .leftJoin(customers, eq(customerComplaints.customerId, customers.id))
      .where(where)

    const itemsOut = rows.map(({ customerName, customerCode, ...c }) => ({
      ...c,
      customer: customerRef(c.customerId, customerName, customerCode),
    }))
    return { items: itemsOut, total: Number(total), page, pageSize }
  },

  getComplaint: async (id: string) => {
    const [row] = await db
      .select({
        id: customerComplaints.id,
        complaintNo: customerComplaints.complaintNo,
        customerId: customerComplaints.customerId,
        soId: customerComplaints.soId,
        dispatchNoteId: customerComplaints.dispatchNoteId,
        complaintDate: customerComplaints.complaintDate,
        description: customerComplaints.description,
        severity: customerComplaints.severity,
        status: customerComplaints.status,
        rootCause: customerComplaints.rootCause,
        correctiveAction: customerComplaints.correctiveAction,
        closedAt: customerComplaints.closedAt,
        createdAt: customerComplaints.createdAt,
        customerName: customers.name,
        customerCode: customers.code,
      })
      .from(customerComplaints)
      .leftJoin(customers, eq(customerComplaints.customerId, customers.id))
      .where(eq(customerComplaints.id, id))
      .limit(1)
    if (!row) throw new AppError('Complaint not found', 404)
    const { customerName, customerCode, ...rest } = row
    return { ...rest, customer: customerRef(row.customerId, customerName, customerCode) }
  },

  createComplaint: async (data: CreateComplaint) => {
    await assertActiveCustomer(data.customerId)
    if (data.soId) {
      const [so] = await db.select({ customerId: salesOrders.customerId }).from(salesOrders).where(eq(salesOrders.id, data.soId)).limit(1)
      if (!so) throw new AppError('Sales order not found', 404)
      if (so.customerId !== data.customerId) throw new AppError('Sales order belongs to a different customer', 400)
    }
    const complaintNo = await generateNumber('COMPLAINT')
    const [complaint] = await db.insert(customerComplaints).values({
      ...data,
      complaintNo,
      complaintDate: data.complaintDate ?? new Date(),
    }).returning({ id: customerComplaints.id, complaintNo: customerComplaints.complaintNo, status: customerComplaints.status })
    return complaint
  },

  updateComplaint: async (id: string, data: UpdateComplaint) => {
    const [complaint] = await db.update(customerComplaints).set(nonEmpty(data)).where(eq(customerComplaints.id, id))
      .returning({ id: customerComplaints.id, complaintNo: customerComplaints.complaintNo, status: customerComplaints.status })
    if (!complaint) throw new AppError('Complaint not found', 404)
    return complaint
  },

  closeComplaint: async (id: string) => {
    const [complaint] = await db.update(customerComplaints)
      .set({ status: 'CLOSED', closedAt: new Date() })
      .where(eq(customerComplaints.id, id))
      .returning({ id: customerComplaints.id, complaintNo: customerComplaints.complaintNo, status: customerComplaints.status })
    if (!complaint) throw new AppError('Complaint not found', 404)
    return complaint
  },
}
