import { eq, and, count, desc, ilike, or, inArray, sql, SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  rfqs, rfqItems, quotations, quotationItems, salesOrders, soItems,
  customerComplaints, itemRoutings, routingOperations, itemBom, materials, items, customers
} from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import type {
  CreateRfq, UpdateRfq, RfqItemInput, CreateQuotation, UpdateQuotation, QuotationCostInput,
  CreateQuotationItem, UpdateQuotationItem, CreateSalesOrder, UpdateSalesOrder, SoItemInput,
  CreateComplaint, UpdateComplaint, ListParams,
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

/**
 * Single source of truth for quotation line pricing:
 * unitPrice = (material + machine + tooling) × (1 + overhead%) × (1 + margin%), unless overridden.
 */
export const computeQuotationLine = (i: QuotationCostInput) => {
  const qty = num(i.qty ?? 1)
  const materialCost = num(i.materialCost)
  const machineCost = num(i.machineCost)
  const toolingCost = num(i.toolingCost)
  const overheadPct = i.overheadPct ?? DEFAULT_OVERHEAD_PCT
  const marginPct = i.marginPct ?? DEFAULT_MARGIN_PCT
  const baseCost = materialCost + machineCost + toolingCost
  const overheadAmount = baseCost * (overheadPct / 100)
  const costWithOverhead = baseCost + overheadAmount
  const calculatedUnitPrice = costWithOverhead * (1 + marginPct / 100)
  const unitPrice = round(i.unitPrice ?? calculatedUnitPrice, 4)
  return {
    qty,
    materialCost: round(materialCost, 4),
    machineCost: round(machineCost, 4),
    toolingCost: round(toolingCost, 4),
    overheadPct,
    marginPct,
    baseCost: round(baseCost, 4),
    overheadAmount: round(overheadAmount, 4),
    calculatedUnitPrice: round(calculatedUnitPrice, 4),
    unitPrice,
    marginAmount: round(unitPrice - costWithOverhead, 4),
    isOverride: i.unitPrice !== undefined,
    totalPrice: round(unitPrice * qty, 2),
  }
}

const quotationLineValues = (quotationId: string, itemId: string, line: ReturnType<typeof computeQuotationLine>) => ({
  quotationId,
  itemId,
  qty: String(line.qty),
  materialCost: String(line.materialCost),
  machineCost: String(line.machineCost),
  toolingCost: String(line.toolingCost),
  overheadPct: String(line.overheadPct),
  marginPct: String(line.marginPct),
  unitPrice: String(line.unitPrice),
  totalPrice: line.totalPrice.toFixed(2),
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

const recalcQuotationTotal = async (quotationId: string) => {
  const [{ total }] = await db
    .select({ total: sql<string>`coalesce(sum(${quotationItems.totalPrice}), 0)` })
    .from(quotationItems)
    .where(eq(quotationItems.quotationId, quotationId))
  await db.update(quotations).set({ totalAmount: num(total).toFixed(2) }).where(eq(quotations.id, quotationId))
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

// Estimation constants used by createQuotationFromRfq (placeholder until machine cost-heads feed this).
const MACHINE_RATE_PER_MIN = 150 / 60
const SETUP_AMORTISE_PCS = 10
const TOOLING_PER_OP = 5

const estimateItemCost = async (itemId: string) => {
  let materialCost = 0
  let machineCost = 0
  let toolingCost = 0

  const bomRows = await db
    .select({ quantityPerPiece: itemBom.quantityPerPiece, unitCost: materials.unitCost })
    .from(itemBom)
    .leftJoin(materials, eq(itemBom.materialId, materials.id))
    .where(eq(itemBom.itemId, itemId))
  bomRows.forEach(b => { materialCost += num(b.quantityPerPiece) * num(b.unitCost) })

  const [routing] = await db
    .select({ id: itemRoutings.id })
    .from(itemRoutings)
    .where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, true)))
    .limit(1)

  if (routing) {
    const ops = await db
      .select({ cycleTimeMin: routingOperations.cycleTimeMin, setupTimeMin: routingOperations.setupTimeMin })
      .from(routingOperations)
      .where(eq(routingOperations.routingId, routing.id))
    ops.forEach(op => {
      machineCost += num(op.cycleTimeMin) * MACHINE_RATE_PER_MIN
      machineCost += (num(op.setupTimeMin) * MACHINE_RATE_PER_MIN) / SETUP_AMORTISE_PCS
      toolingCost += TOOLING_PER_OP
    })
  }
  return { materialCost, machineCost, toolingCost }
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
      .returning({ id: rfqItems.id, itemId: rfqItems.itemId, qty: rfqItems.qty, drawingNo: rfqItems.drawingNo, notes: rfqItems.notes })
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
      params.status ? eq(quotations.status, params.status as QuotationStatus) : undefined,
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
        totalAmount: quotations.totalAmount,
        discountPct: quotations.discountPct,
        taxPct: quotations.taxPct,
        notes: quotations.notes,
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
        materialCost: quotationItems.materialCost,
        machineCost: quotationItems.machineCost,
        toolingCost: quotationItems.toolingCost,
        overheadPct: quotationItems.overheadPct,
        marginPct: quotationItems.marginPct,
        unitPrice: quotationItems.unitPrice,
        totalPrice: quotationItems.totalPrice,
        itemName: items.name,
        itemCode: items.code,
      })
      .from(quotationItems)
      .leftJoin(items, eq(quotationItems.itemId, items.id))
      .where(eq(quotationItems.quotationId, id))

    const subtotal = itemRows.reduce((s, r) => s + num(r.totalPrice), 0)
    const { customerName, customerCode, ...rest } = quot
    return {
      ...rest,
      customer: customerRef(quot.customerId, customerName, customerCode),
      items: itemRows.map(({ itemName, itemCode, ...r }) => ({ ...r, item: itemRef(itemName, itemCode) })),
      summary: quotationSummary(subtotal, num(quot.discountPct), quot.taxPct == null ? DEFAULT_TAX_PCT : num(quot.taxPct)),
    }
  },

  createQuotation: async (data: CreateQuotation, createdBy: string) => {
    await assertActiveCustomer(data.customerId)
    const { discountPct, taxPct, ...rest } = data
    const quotNo = await generateNumber('QUOTATION')
    const [quot] = await db.insert(quotations).values({
      ...rest,
      quotNo,
      createdBy,
      ...(discountPct !== undefined && { discountPct: String(discountPct) }),
      ...(taxPct !== undefined && { taxPct: String(taxPct) }),
    }).returning({ id: quotations.id, quotNo: quotations.quotNo, status: quotations.status })
    return quot
  },

  updateQuotation: async (id: string, data: UpdateQuotation) => {
    const { discountPct, taxPct, ...rest } = data
    const [quot] = await db.update(quotations).set(nonEmpty({
      ...rest,
      ...(discountPct !== undefined && { discountPct: String(discountPct) }),
      ...(taxPct !== undefined && { taxPct: String(taxPct) }),
    })).where(eq(quotations.id, id))
      .returning({ id: quotations.id, quotNo: quotations.quotNo, status: quotations.status })
    if (!quot) throw new AppError('Quotation not found', 404)
    return quot
  },

  createQuotationFromRfq: async (rfqId: string, createdBy: string) => {
    const [rfq] = await db.select({ id: rfqs.id, customerId: rfqs.customerId, status: rfqs.status })
      .from(rfqs).where(eq(rfqs.id, rfqId)).limit(1)
    if (!rfq) throw new AppError('RFQ not found', 404)
    if (rfq.status !== 'OPEN') throw new AppError(`Cannot quote a ${rfq.status} RFQ`, 400)

    const rfqItemList = await db.select({ itemId: rfqItems.itemId, qty: rfqItems.qty })
      .from(rfqItems).where(eq(rfqItems.rfqId, rfqId))
    if (!rfqItemList.length) throw new AppError('RFQ has no items to quote', 400)

    const quotNo = await generateNumber('QUOTATION')
    const [quot] = await db
      .insert(quotations)
      .values({ quotNo, rfqId, customerId: rfq.customerId, createdBy, status: 'DRAFT' })
      .returning({ id: quotations.id, quotNo: quotations.quotNo, status: quotations.status })

    for (const rfqItem of rfqItemList) {
      const costs = await estimateItemCost(rfqItem.itemId)
      const line = computeQuotationLine({ qty: num(rfqItem.qty), ...costs })
      await db.insert(quotationItems).values(quotationLineValues(quot.id, rfqItem.itemId, line))
    }

    await recalcQuotationTotal(quot.id)
    await db.update(rfqs).set({ status: 'QUOTED' }).where(eq(rfqs.id, rfqId))
    return quot
  },

  sendQuotation: async (id: string) => {
    const [quot] = await db.select({ status: quotations.status }).from(quotations).where(eq(quotations.id, id)).limit(1)
    if (!quot) throw new AppError('Quotation not found', 404)
    if (quot.status !== 'DRAFT') throw new AppError(`Cannot send a ${quot.status} quotation`, 400)
    const [updated] = await db.update(quotations).set({ status: 'SENT' }).where(eq(quotations.id, id))
      .returning({ id: quotations.id, quotNo: quotations.quotNo, status: quotations.status })
    return updated
  },

  acceptQuotation: async (id: string, createdBy: string) => {
    const [quot] = await db.select({ id: quotations.id, customerId: quotations.customerId, status: quotations.status })
      .from(quotations).where(eq(quotations.id, id)).limit(1)
    if (!quot) throw new AppError('Quotation not found', 404)
    if (!['DRAFT', 'SENT'].includes(quot.status)) throw new AppError(`Cannot accept a ${quot.status} quotation`, 400)

    await db.update(quotations).set({ status: 'ACCEPTED' }).where(eq(quotations.id, id))

    const soNo = await generateNumber('SALES_ORDER')
    const [so] = await db
      .insert(salesOrders)
      .values({ soNo, customerId: quot.customerId, quotationId: id, soDate: new Date(), status: 'OPEN', createdBy })
      .returning({ id: salesOrders.id, soNo: salesOrders.soNo, status: salesOrders.status })

    const qItems = await db.select({ itemId: quotationItems.itemId, qty: quotationItems.qty, unitPrice: quotationItems.unitPrice })
      .from(quotationItems).where(eq(quotationItems.quotationId, id))
    if (qItems.length) {
      await db.insert(soItems).values(qItems.map(qi => ({ soId: so.id, itemId: qi.itemId, qty: qi.qty, unitPrice: qi.unitPrice ?? '0' })))
    }
    return so
  },

  rejectQuotation: async (id: string) => {
    const [quot] = await db.select({ id: quotations.id, quotNo: quotations.quotNo, rfqId: quotations.rfqId, status: quotations.status })
      .from(quotations).where(eq(quotations.id, id)).limit(1)
    if (!quot) throw new AppError('Quotation not found', 404)
    if (!['DRAFT', 'SENT'].includes(quot.status)) throw new AppError(`Cannot reject a ${quot.status} quotation`, 400)
    await db.update(quotations).set({ status: 'REJECTED' }).where(eq(quotations.id, id))
    if (quot.rfqId) await db.update(rfqs).set({ status: 'OPEN' }).where(eq(rfqs.id, quot.rfqId))
    return { id: quot.id, quotNo: quot.quotNo, status: 'REJECTED' as const }
  },

  /** Live pricing preview for the line-item form — nothing is saved. */
  calculateQuotationItem: (data: QuotationCostInput) => computeQuotationLine(data),

  addQuotationItem: async (quotationId: string, data: CreateQuotationItem) => {
    await assertDraftQuotation(quotationId)
    const { itemId, ...costs } = data
    const line = computeQuotationLine(costs)
    const [inserted] = await db.insert(quotationItems).values(quotationLineValues(quotationId, itemId, line))
      .returning({ id: quotationItems.id })
    await recalcQuotationTotal(quotationId)
    return { id: inserted.id, itemId, ...line }
  },

  updateQuotationItem: async (quotationId: string, quotItemId: string, data: UpdateQuotationItem) => {
    await assertDraftQuotation(quotationId)
    const [existing] = await db
      .select({
        itemId: quotationItems.itemId,
        qty: quotationItems.qty,
        materialCost: quotationItems.materialCost,
        machineCost: quotationItems.machineCost,
        toolingCost: quotationItems.toolingCost,
        overheadPct: quotationItems.overheadPct,
        marginPct: quotationItems.marginPct,
      })
      .from(quotationItems)
      .where(and(eq(quotationItems.id, quotItemId), eq(quotationItems.quotationId, quotationId)))
      .limit(1)
    if (!existing) throw new AppError('Quotation item not found', 404)

    const itemId = data.itemId ?? existing.itemId
    // Merge the patch over the stored inputs, then recompute price/total on the server.
    const line = computeQuotationLine({
      qty: data.qty ?? num(existing.qty),
      materialCost: data.materialCost ?? num(existing.materialCost),
      machineCost: data.machineCost ?? num(existing.machineCost),
      toolingCost: data.toolingCost ?? num(existing.toolingCost),
      overheadPct: data.overheadPct ?? num(existing.overheadPct),
      marginPct: data.marginPct ?? num(existing.marginPct),
      unitPrice: data.unitPrice,
    })
    await db.update(quotationItems).set(quotationLineValues(quotationId, itemId, line)).where(eq(quotationItems.id, quotItemId))
    await recalcQuotationTotal(quotationId)
    return { id: quotItemId, itemId, ...line }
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
