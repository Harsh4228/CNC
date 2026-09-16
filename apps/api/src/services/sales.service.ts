import { eq, and, count, desc, ilike } from 'drizzle-orm'
import { db } from '../config/database'
import {
  rfqs, rfqItems, quotations, quotationItems, salesOrders, soItems,
  customerComplaints, itemRoutings, routingOperations, itemBom, materials, items, customers
} from '../db/schema'
import { generateNumber } from '../utils/numberSequence'
import { AppError } from '../middleware/errorHandler'
import { toDate } from '../utils/dateUtils'

async function recalcQuotationTotal(quotationId: string) {
  const rows = await db
    .select({ totalPrice: quotationItems.totalPrice })
    .from(quotationItems)
    .where(eq(quotationItems.quotationId, quotationId))
  const total = rows.reduce((s, r) => s + Number(r.totalPrice ?? 0), 0)
  await db.update(quotations).set({ totalAmount: String(total.toFixed(2)) }).where(eq(quotations.id, quotationId))
}

export const salesService = {
  // RFQ
  async listRfqs(params: { page?: number; pageSize?: number; search?: string }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const rfqList = await db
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
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(rfqs.createdAt))

    const enriched = rfqList.map(r => ({
      ...r,
      customer: r.customerName ? { name: r.customerName, code: r.customerCode } : null,
    }))

    const [{ total }] = await db.select({ total: count() }).from(rfqs)
    return { items: enriched, total: Number(total), page, pageSize }
  },

  async getRfq(id: string) {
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
    const rfqItemRows = await db
      .select({
        id: rfqItems.id,
        rfqId: rfqItems.rfqId,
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
    const enrichedRfqItems = rfqItemRows.map(r => ({
      id: r.id, rfqId: r.rfqId, itemId: r.itemId, qty: r.qty, drawingNo: r.drawingNo, notes: r.notes,
      item: r.itemName ? { name: r.itemName, code: r.itemCode } : null,
    }))
    return {
      ...rfq,
      customer: rfq.customerName ? { name: rfq.customerName, code: rfq.customerCode } : null,
      items: enrichedRfqItems,
    }
  },

  async createRfq(data: Omit<typeof rfqs.$inferInsert, 'rfqNo'> & { rfqItems?: typeof rfqItems.$inferInsert[] }, createdBy: string) {
    // Validate customer exists and is active
    if (!data.customerId) throw new AppError('Customer is required', 400)
    const [customer] = await db.select({ id: customers.id, isActive: customers.isActive })
      .from(customers).where(eq(customers.id, data.customerId)).limit(1)
    if (!customer) throw new AppError('Customer not found', 404)
    if (!customer.isActive) throw new AppError('Customer is inactive', 400)

    const rfqNo = await generateNumber('RFQ')
    const [rfq] = await db.insert(rfqs).values({
      ...data,
      rfqNo,
      createdBy,
      receivedDate: toDate(data.receivedDate) ?? new Date(),
      requiredBy: toDate(data.requiredBy) ?? null,
    }).returning()

    if (data.rfqItems?.length) {
      await db.insert(rfqItems).values(data.rfqItems.map(i => ({ ...i, rfqId: rfq.id })))
    }
    return rfq
  },

  async updateRfq(id: string, data: Partial<typeof rfqs.$inferInsert>) {
    const [rfq] = await db.update(rfqs).set({
      ...data,
      ...(data.receivedDate !== undefined && { receivedDate: toDate(data.receivedDate) }),
      ...(data.requiredBy !== undefined && { requiredBy: toDate(data.requiredBy) ?? null }),
    }).where(eq(rfqs.id, id)).returning()
    if (!rfq) throw new AppError('RFQ not found', 404)
    return rfq
  },

  async addRfqItems(rfqId: string, items: typeof rfqItems.$inferInsert[]) {
    return db.insert(rfqItems).values(items.map(i => ({ ...i, rfqId }))).returning()
  },

  // QUOTATIONS
  async listQuotations(params: { page?: number; pageSize?: number }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const quotList = await db
      .select({
        id: quotations.id,
        quotNo: quotations.quotNo,
        rfqId: quotations.rfqId,
        customerId: quotations.customerId,
        validUntil: quotations.validUntil,
        status: quotations.status,
        totalAmount: quotations.totalAmount,
        notes: quotations.notes,
        createdAt: quotations.createdAt,
        customerName: customers.name,
        customerCode: customers.code,
      })
      .from(quotations)
      .leftJoin(customers, eq(quotations.customerId, customers.id))
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(quotations.createdAt))

    const enriched = quotList.map(q => ({
      ...q,
      customer: q.customerName ? { name: q.customerName, code: q.customerCode } : null,
    }))

    const [{ total }] = await db.select({ total: count() }).from(quotations)
    return { items: enriched, total: Number(total), page, pageSize }
  },

  async getQuotation(id: string) {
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
    const qItemRows = await db
      .select({
        id: quotationItems.id,
        quotationId: quotationItems.quotationId,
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
    const enrichedQItems = qItemRows.map(qi => ({
      id: qi.id, quotationId: qi.quotationId, itemId: qi.itemId, qty: qi.qty,
      materialCost: qi.materialCost, machineCost: qi.machineCost, toolingCost: qi.toolingCost,
      overheadPct: qi.overheadPct, marginPct: qi.marginPct, unitPrice: qi.unitPrice, totalPrice: qi.totalPrice,
      item: qi.itemName ? { name: qi.itemName, code: qi.itemCode } : null,
    }))
    return {
      ...quot,
      customer: quot.customerName ? { name: quot.customerName, code: quot.customerCode } : null,
      items: enrichedQItems,
    }
  },

  async createQuotation(data: typeof quotations.$inferInsert, createdBy: string) {
    // Validate customer exists
    if (!data.customerId) throw new AppError('Customer is required', 400)
    const [customer] = await db.select({ id: customers.id, isActive: customers.isActive })
      .from(customers).where(eq(customers.id, data.customerId)).limit(1)
    if (!customer) throw new AppError('Customer not found', 404)
    if (!customer.isActive) throw new AppError('Customer is inactive', 400)

    const quotNo = await generateNumber('QUOTATION')
    const [quot] = await db.insert(quotations).values({
      ...data,
      quotNo,
      createdBy,
      validUntil: toDate(data.validUntil) ?? null,
    }).returning()
    return quot
  },

  async updateQuotation(id: string, data: Partial<typeof quotations.$inferInsert>) {
    const [quot] = await db.update(quotations).set({
      ...data,
      ...(data.validUntil !== undefined && { validUntil: toDate(data.validUntil) ?? null }),
    }).where(eq(quotations.id, id)).returning()
    if (!quot) throw new AppError('Quotation not found', 404)
    return quot
  },

  async createQuotationFromRfq(rfqId: string, createdBy: string) {
    const [rfq] = await db.select().from(rfqs).where(eq(rfqs.id, rfqId)).limit(1)
    if (!rfq) throw new AppError('RFQ not found', 404)

    const rfqItemList = await db.select().from(rfqItems).where(eq(rfqItems.rfqId, rfqId))

    const quotNo = await generateNumber('QUOTATION')
    const [quot] = await db
      .insert(quotations)
      .values({ quotNo, rfqId, customerId: rfq.customerId, createdBy, status: 'DRAFT' })
      .returning()

    // Auto cost calculation for each item
    for (const rfqItem of rfqItemList) {
      const [item] = await db.select().from(items).where(eq(items.id, rfqItem.itemId)).limit(1)

      let materialCost = 0
      let machineCost = 0
      let toolingCost = 0

      // Material cost from BOM
      const bomItems = await db.select().from(itemBom).where(eq(itemBom.itemId, rfqItem.itemId))
      for (const bom of bomItems) {
        const [mat] = await db.select().from(materials).where(eq(materials.id, bom.materialId)).limit(1)
        if (mat?.unitCost) {
          materialCost += Number(bom.quantityPerPiece) * Number(mat.unitCost)
        }
      }

      // Machine/operation cost from routing
      const [routing] = await db
        .select()
        .from(itemRoutings)
        .where(and(eq(itemRoutings.itemId, rfqItem.itemId), eq(itemRoutings.isActive, true)))
        .limit(1)

      if (routing) {
        const ops = await db.select().from(routingOperations).where(eq(routingOperations.routingId, routing.id))
        for (const op of ops) {
          // Assume machine rate of 150/hr for now (configurable via system_configs)
          const machineRatePerMin = 150 / 60
          machineCost += (Number(op.cycleTimeMin) ?? 0) * machineRatePerMin
          machineCost += (Number(op.setupTimeMin) ?? 0) * machineRatePerMin / 10 // amortize setup over 10 pcs
          toolingCost += 5 // placeholder tooling per piece
        }
      }

      const overheadPct = 15
      const marginPct = 20
      const baseCost = materialCost + machineCost + toolingCost
      const withOverhead = baseCost * (1 + overheadPct / 100)
      const unitPrice = withOverhead * (1 + marginPct / 100)

      await db.insert(quotationItems).values({
        quotationId: quot.id,
        itemId: rfqItem.itemId,
        qty: rfqItem.qty,
        materialCost: String(materialCost.toFixed(4)),
        machineCost: String(machineCost.toFixed(4)),
        toolingCost: String(toolingCost.toFixed(4)),
        overheadPct: String(overheadPct),
        marginPct: String(marginPct),
        unitPrice: String(unitPrice.toFixed(4)),
        totalPrice: String((unitPrice * Number(rfqItem.qty)).toFixed(2)),
      })
    }

    // Update RFQ status
    await db.update(rfqs).set({ status: 'QUOTED' }).where(eq(rfqs.id, rfqId))

    return quot
  },

  async sendQuotation(id: string) {
    const [quot] = await db.update(quotations).set({ status: 'SENT' }).where(eq(quotations.id, id)).returning()
    return quot
  },

  async acceptQuotation(id: string, createdBy: string) {
    const [quot] = await db.select().from(quotations).where(eq(quotations.id, id)).limit(1)
    if (!quot) throw new AppError('Quotation not found', 404)

    await db.update(quotations).set({ status: 'ACCEPTED' }).where(eq(quotations.id, id))

    // Create Sales Order
    const soNo = await generateNumber('SALES_ORDER')
    const [so] = await db
      .insert(salesOrders)
      .values({
        soNo,
        customerId: quot.customerId,
        quotationId: id,
        soDate: new Date(),
        status: 'OPEN',
        createdBy,
      })
      .returning()

    // Copy quotation items to SO items
    const qItems = await db.select().from(quotationItems).where(eq(quotationItems.quotationId, id))
    if (qItems.length > 0) {
      await db.insert(soItems).values(
        qItems.map(qi => ({
          soId: so.id,
          itemId: qi.itemId,
          qty: qi.qty,
          unitPrice: qi.unitPrice ?? '0',
        }))
      )
    }

    return so
  },

  // SALES ORDERS
  async listSalesOrders(params: { page?: number; pageSize?: number; customerId?: string }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const conditions = []
    if (params.customerId) conditions.push(eq(salesOrders.customerId, params.customerId))

    const soList = await db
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
        customerCode: customers.code,
      })
      .from(salesOrders)
      .leftJoin(customers, eq(salesOrders.customerId, customers.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(salesOrders.createdAt))

    const enriched = soList.map(s => ({
      ...s,
      customer: s.customerName ? { id: s.customerId, name: s.customerName, code: s.customerCode } : null,
    }))

    const [{ total }] = await db
      .select({ total: count() })
      .from(salesOrders)
      .where(conditions.length ? and(...conditions) : undefined)

    return { items: enriched, total: Number(total), page, pageSize }
  },

  async getSalesOrder(id: string) {
    // Fetch sales order with customer
    const [soRow] = await db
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
        createdBy: salesOrders.createdBy,
        createdAt: salesOrders.createdAt,
        // customer fields
        customerName: customers.name,
        customerGstNumber: customers.gstNumber,
      })
      .from(salesOrders)
      .leftJoin(customers, eq(salesOrders.customerId, customers.id))
      .where(eq(salesOrders.id, id))
      .limit(1)

    if (!soRow) throw new AppError('Sales order not found', 404)

    // Fetch SO items with joined item master data
    const itemRows = await db
      .select({
        id: soItems.id,
        soId: soItems.soId,
        itemId: soItems.itemId,
        qty: soItems.qty,
        qtyDispatched: soItems.qtyDispatched,
        unitPrice: soItems.unitPrice,
        drawingRev: soItems.drawingRev,
        deliveryDate: soItems.deliveryDate,
        // item master fields
        itemName: items.name,
        itemCode: items.code,
        itemDrawingNo: items.drawingNo,
      })
      .from(soItems)
      .leftJoin(items, eq(soItems.itemId, items.id))
      .where(eq(soItems.soId, id))

    const enrichedItems = itemRows.map(row => ({
      id: row.id,
      soId: row.soId,
      itemId: row.itemId,
      qty: row.qty,
      qtyDispatched: row.qtyDispatched,
      unitPrice: row.unitPrice,
      drawingRev: row.drawingRev,
      deliveryDate: row.deliveryDate,
      item: row.itemName
        ? { name: row.itemName, code: row.itemCode, drawingNumber: row.itemDrawingNo }
        : null,
    }))

    // Compute total amount: sum of qty * unitPrice across all items
    const totalAmount = enrichedItems
      .reduce((sum, item) => sum + Number(item.qty ?? 0) * Number(item.unitPrice ?? 0), 0)
      .toFixed(2)

    return {
      id: soRow.id,
      soNo: soRow.soNo,
      customerId: soRow.customerId,
      quotationId: soRow.quotationId,
      customerPoNo: soRow.customerPoNo,
      soDate: soRow.soDate,
      deliveryDate: soRow.deliveryDate,
      status: soRow.status,
      notes: soRow.notes,
      createdBy: soRow.createdBy,
      createdAt: soRow.createdAt,
      totalAmount,
      customer: soRow.customerId
        ? { id: soRow.customerId, name: soRow.customerName, gstNumber: soRow.customerGstNumber }
        : null,
      items: enrichedItems,
    }
  },

  async createSalesOrder(data: typeof salesOrders.$inferInsert & { items?: typeof soItems.$inferInsert[] }, createdBy: string) {
    // Validate customer exists and is active
    if (!data.customerId) throw new AppError('Customer is required', 400)
    const [customer] = await db.select({ id: customers.id, isActive: customers.isActive })
      .from(customers).where(eq(customers.id, data.customerId)).limit(1)
    if (!customer) throw new AppError('Customer not found', 404)
    if (!customer.isActive) throw new AppError('Customer is inactive', 400)

    // Validate quotation if provided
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
      soDate: toDate(soData.soDate) ?? new Date(),
      deliveryDate: toDate(soData.deliveryDate) ?? null,
    }).returning()

    if (lineItems?.length) {
      await db.insert(soItems).values(lineItems.map(i => ({ ...i, soId: so.id })))
    }
    return so
  },

  async updateSalesOrder(id: string, data: Partial<typeof salesOrders.$inferInsert>) {
    const [so] = await db.update(salesOrders).set({
      ...data,
      ...(data.soDate !== undefined && { soDate: toDate(data.soDate) ?? new Date() }),
      ...(data.deliveryDate !== undefined && { deliveryDate: toDate(data.deliveryDate) ?? null }),
    }).where(eq(salesOrders.id, id)).returning()
    if (!so) throw new AppError('Sales order not found', 404)
    return so
  },

  async cancelSalesOrder(id: string) {
    const [so] = await db.select({ status: salesOrders.status }).from(salesOrders).where(eq(salesOrders.id, id)).limit(1)
    if (!so) throw new AppError('Sales order not found', 404)
    if (['CANCELLED', 'CLOSED', 'INVOICED'].includes(so.status!)) throw new AppError(`Cannot cancel a ${so.status} sales order`, 400)
    const [updated] = await db.update(salesOrders).set({ status: 'CANCELLED' }).where(eq(salesOrders.id, id)).returning()
    return updated
  },

  async closeSalesOrder(id: string) {
    const [so] = await db.select({ status: salesOrders.status }).from(salesOrders).where(eq(salesOrders.id, id)).limit(1)
    if (!so) throw new AppError('Sales order not found', 404)
    const [updated] = await db.update(salesOrders).set({ status: 'CLOSED' }).where(eq(salesOrders.id, id)).returning()
    return updated
  },

  async addSoItem(soId: string, data: { itemId: string; qty: string | number; unitPrice: string | number; drawingRev?: string; deliveryDate?: Date | string }) {
    const [so] = await db.select({ status: salesOrders.status }).from(salesOrders).where(eq(salesOrders.id, soId)).limit(1)
    if (!so) throw new AppError('Sales order not found', 404)
    if (so.status !== 'OPEN') throw new AppError('Can only add items to an OPEN sales order', 400)
    const deliveryDate = data.deliveryDate
      ? (data.deliveryDate instanceof Date ? data.deliveryDate : new Date(data.deliveryDate))
      : undefined
    const [item] = await db.insert(soItems).values({
      soId,
      itemId: data.itemId,
      qty: String(data.qty),
      unitPrice: String(data.unitPrice),
      drawingRev: data.drawingRev,
      deliveryDate,
    }).returning()
    return item
  },

  async removeSoItem(soId: string, soItemId: string) {
    const [so] = await db.select({ status: salesOrders.status }).from(salesOrders).where(eq(salesOrders.id, soId)).limit(1)
    if (!so) throw new AppError('Sales order not found', 404)
    if (so.status !== 'OPEN') throw new AppError('Can only remove items from an OPEN sales order', 400)
    const [deleted] = await db.delete(soItems).where(and(eq(soItems.id, soItemId), eq(soItems.soId, soId))).returning()
    if (!deleted) throw new AppError('SO item not found', 404)
    return deleted
  },

  // RFQ item removal
  async removeRfqItem(rfqId: string, rfqItemId: string) {
    const [deleted] = await db.delete(rfqItems).where(and(eq(rfqItems.id, rfqItemId), eq(rfqItems.rfqId, rfqId))).returning()
    if (!deleted) throw new AppError('RFQ item not found', 404)
    return deleted
  },

  // Quotation reject
  async rejectQuotation(id: string) {
    const [quot] = await db.select().from(quotations).where(eq(quotations.id, id)).limit(1)
    if (!quot) throw new AppError('Quotation not found', 404)
    if (!['DRAFT', 'SENT'].includes(quot.status!)) throw new AppError(`Cannot reject a ${quot.status} quotation`, 400)
    await db.update(quotations).set({ status: 'REJECTED' }).where(eq(quotations.id, id))
    if (quot.rfqId) {
      await db.update(rfqs).set({ status: 'OPEN' }).where(eq(rfqs.id, quot.rfqId))
    }
    return { ...quot, status: 'REJECTED' as const }
  },

  // Quotation item upsert (add or update) + recalc total
  async upsertQuotationItem(quotationId: string, data: {
    id?: string; itemId: string; qty: string | number;
    materialCost?: string | number; machineCost?: string | number;
    toolingCost?: string | number; overheadPct?: string | number;
    marginPct?: string | number; unitPrice?: string | number;
  }) {
    const materialCost = Number(data.materialCost ?? 0)
    const machineCost = Number(data.machineCost ?? 0)
    const toolingCost = Number(data.toolingCost ?? 0)
    const overheadPct = Number(data.overheadPct ?? 15)
    const marginPct = Number(data.marginPct ?? 20)
    const qty = Number(data.qty ?? 1)
    const baseCost = materialCost + machineCost + toolingCost
    const withOverhead = baseCost * (1 + overheadPct / 100)
    const unitPrice = data.unitPrice != null && String(data.unitPrice) !== ''
      ? Number(data.unitPrice)
      : withOverhead * (1 + marginPct / 100)
    const totalPrice = unitPrice * qty

    const values = {
      quotationId,
      itemId: data.itemId,
      qty: String(qty),
      materialCost: String(materialCost.toFixed(4)),
      machineCost: String(machineCost.toFixed(4)),
      toolingCost: String(toolingCost.toFixed(4)),
      overheadPct: String(overheadPct),
      marginPct: String(marginPct),
      unitPrice: String(unitPrice.toFixed(4)),
      totalPrice: String(totalPrice.toFixed(2)),
    }

    let result
    if (data.id) {
      const [updated] = await db.update(quotationItems).set(values).where(eq(quotationItems.id, data.id)).returning()
      result = updated
    } else {
      const [inserted] = await db.insert(quotationItems).values(values).returning()
      result = inserted
    }
    await recalcQuotationTotal(quotationId)
    return result
  },

  // Quotation item removal + recalc total
  async removeQuotationItem(quotationId: string, quotItemId: string) {
    const [deleted] = await db.delete(quotationItems)
      .where(and(eq(quotationItems.id, quotItemId), eq(quotationItems.quotationId, quotationId)))
      .returning()
    if (!deleted) throw new AppError('Quotation item not found', 404)
    await recalcQuotationTotal(quotationId)
    return deleted
  },

  // COMPLAINTS
  async listComplaints(params: { page?: number; pageSize?: number }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize
    const complaints = await db.select().from(customerComplaints).limit(pageSize).offset(offset).orderBy(desc(customerComplaints.createdAt))
    const [{ total }] = await db.select({ total: count() }).from(customerComplaints)
    return { items: complaints, total: Number(total), page, pageSize }
  },

  async createComplaint(data: typeof customerComplaints.$inferInsert) {
    const complaintNo = await generateNumber('COMPLAINT')
    const [complaint] = await db.insert(customerComplaints).values({
      ...data,
      complaintNo,
      complaintDate: toDate(data.complaintDate) ?? new Date(),
      closedAt: toDate(data.closedAt) ?? null,
    }).returning()
    return complaint
  },

  async getComplaint(id: string) {
    const [complaint] = await db.select().from(customerComplaints).where(eq(customerComplaints.id, id)).limit(1)
    if (!complaint) throw new AppError('Complaint not found', 404)
    return complaint
  },

  async updateComplaint(id: string, data: Partial<typeof customerComplaints.$inferInsert>) {
    const [complaint] = await db.update(customerComplaints).set({
      ...data,
      ...(data.complaintDate !== undefined && { complaintDate: toDate(data.complaintDate) ?? new Date() }),
      ...(data.closedAt !== undefined && { closedAt: toDate(data.closedAt) ?? null }),
    }).where(eq(customerComplaints.id, id)).returning()
    if (!complaint) throw new AppError('Complaint not found', 404)
    return complaint
  },

  async closeComplaint(id: string) {
    const [complaint] = await db.update(customerComplaints)
      .set({ status: 'CLOSED', closedAt: new Date() })
      .where(eq(customerComplaints.id, id))
      .returning()
    if (!complaint) throw new AppError('Complaint not found', 404)
    return complaint
  },
}
