import { eq, and, count, desc, sql, sum } from 'drizzle-orm'
import { db } from '../config/database'
import {
  purchaseOrders, poItems, goodsReceipts, grItems, materialLots, stockLedger, vendors, materials,
} from '../db/schema'
import { generateNumber } from '../utils/numberSequence'
import { AppError } from '../middleware/errorHandler'
import { toDate } from '../utils/dateUtils'

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function getRunningBalance(materialId: string): Promise<number> {
  const [row] = await db
    .select({ balance: sum(stockLedger.qty) })
    .from(stockLedger)
    .where(eq(stockLedger.materialId, materialId))
  return Number(row?.balance ?? 0)
}

async function recalcPoTotal(poId: string) {
  const items = await db.select().from(poItems).where(eq(poItems.poId, poId))
  const subtotal = items.reduce((s, i) => s + Number(i.qty) * Number(i.unitPrice), 0)
  const tax = items.reduce((s, i) => s + Number(i.qty) * Number(i.unitPrice) * (Number(i.taxPct ?? 0) / 100), 0)
  await db.update(purchaseOrders).set({
    totalAmount: String(Math.round((subtotal + tax) * 100) / 100),
    taxAmount: String(Math.round(tax * 100) / 100),
  }).where(eq(purchaseOrders.id, poId))
}

export const procurementService = {
  // ─── PURCHASE ORDERS ──────────────────────────────────────────────────────

  async listPurchaseOrders(params: {
    page?: number; pageSize?: number; status?: string; vendorId?: string; poType?: string
  }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const conditions = []
    if (params.vendorId) conditions.push(eq(purchaseOrders.vendorId, params.vendorId))
    if (params.status) conditions.push(eq(purchaseOrders.status, params.status as typeof purchaseOrders.$inferSelect['status']))
    if (params.poType) conditions.push(eq(purchaseOrders.poType, params.poType as typeof purchaseOrders.$inferSelect['poType']))

    const poList = await db
      .select({
        id: purchaseOrders.id,
        poNo: purchaseOrders.poNo,
        vendorId: purchaseOrders.vendorId,
        poType: purchaseOrders.poType,
        status: purchaseOrders.status,
        poDate: purchaseOrders.poDate,
        expectedDelivery: purchaseOrders.expectedDelivery,
        totalAmount: purchaseOrders.totalAmount,
        taxAmount: purchaseOrders.taxAmount,
        notes: purchaseOrders.notes,
        createdBy: purchaseOrders.createdBy,
        createdAt: purchaseOrders.createdAt,
        vendorName: vendors.name,
        vendorCode: vendors.code,
        vendorPhone: vendors.phone,
      })
      .from(purchaseOrders)
      .leftJoin(vendors, eq(purchaseOrders.vendorId, vendors.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(purchaseOrders.createdAt))

    const enriched = poList.map(po => ({
      ...po,
      vendor: po.vendorName ? { name: po.vendorName, code: po.vendorCode, phone: po.vendorPhone } : null,
    }))

    const [{ total }] = await db
      .select({ total: count() })
      .from(purchaseOrders)
      .where(conditions.length ? and(...conditions) : undefined)

    return { items: enriched, total: Number(total), page, pageSize }
  },

  async getPurchaseOrder(id: string) {
    const [po] = await db
      .select({
        id: purchaseOrders.id,
        poNo: purchaseOrders.poNo,
        vendorId: purchaseOrders.vendorId,
        poType: purchaseOrders.poType,
        status: purchaseOrders.status,
        poDate: purchaseOrders.poDate,
        expectedDelivery: purchaseOrders.expectedDelivery,
        totalAmount: purchaseOrders.totalAmount,
        taxAmount: purchaseOrders.taxAmount,
        notes: purchaseOrders.notes,
        createdBy: purchaseOrders.createdBy,
        createdAt: purchaseOrders.createdAt,
        vendorName: vendors.name,
        vendorCode: vendors.code,
        vendorPhone: vendors.phone,
        vendorEmail: vendors.email,
        vendorGstNumber: vendors.gstNumber,
        vendorPaymentTerms: vendors.paymentTerms,
        vendorLeadTimeDays: vendors.leadTimeDays,
      })
      .from(purchaseOrders)
      .leftJoin(vendors, eq(purchaseOrders.vendorId, vendors.id))
      .where(eq(purchaseOrders.id, id))
      .limit(1)

    if (!po) throw new AppError('Purchase order not found', 404)

    const itemRows = await db
      .select({
        id: poItems.id,
        poId: poItems.poId,
        materialId: poItems.materialId,
        description: poItems.description,
        qty: poItems.qty,
        qtyReceived: poItems.qtyReceived,
        unitPrice: poItems.unitPrice,
        taxPct: poItems.taxPct,
        notes: poItems.notes,
        materialName: materials.name,
        materialCode: materials.code,
        materialUnit: materials.unit,
      })
      .from(poItems)
      .leftJoin(materials, eq(poItems.materialId, materials.id))
      .where(eq(poItems.poId, id))

    const enrichedItems = itemRows.map(i => ({
      ...i,
      material: i.materialName ? { name: i.materialName, code: i.materialCode, unit: i.materialUnit } : null,
      lineTotal: (Number(i.qty) * Number(i.unitPrice) * (1 + Number(i.taxPct ?? 0) / 100)),
    }))

    return {
      ...po,
      vendor: po.vendorName ? {
        name: po.vendorName, code: po.vendorCode, phone: po.vendorPhone,
        email: po.vendorEmail, gstNumber: po.vendorGstNumber,
        paymentTerms: po.vendorPaymentTerms, leadTimeDays: po.vendorLeadTimeDays,
      } : null,
      items: enrichedItems,
    }
  },

  async createPurchaseOrder(data: {
    vendorId: string
    poType: string
    expectedDelivery?: string | Date | null
    notes?: string
    items?: Array<{
      materialId?: string
      description?: string
      qty: string | number
      unitPrice: string | number
      taxPct?: string | number
      notes?: string
    }>
  }, createdBy: string) {
    const poNo = await generateNumber('PURCHASE_ORDER')
    const [po] = await db.insert(purchaseOrders).values({
      poNo,
      vendorId: data.vendorId,
      poType: data.poType as typeof purchaseOrders.$inferSelect['poType'],
      status: 'DRAFT',
      poDate: new Date(),
      expectedDelivery: toDate(data.expectedDelivery) ?? null,
      notes: data.notes ?? null,
      createdBy,
      totalAmount: '0',
      taxAmount: '0',
    }).returning()

    if (data.items?.length) {
      await db.insert(poItems).values(data.items.map(i => ({
        poId: po.id,
        materialId: i.materialId ?? null,
        description: i.description ?? null,
        qty: String(i.qty),
        unitPrice: String(i.unitPrice),
        taxPct: String(i.taxPct ?? 18),
        notes: i.notes ?? null,
      })))
      await recalcPoTotal(po.id)
    }

    return this.getPurchaseOrder(po.id)
  },

  async updatePurchaseOrder(id: string, data: {
    expectedDelivery?: string | Date | null
    notes?: string
    status?: string
  }) {
    const [po] = await db.update(purchaseOrders).set({
      ...(data.expectedDelivery !== undefined && { expectedDelivery: toDate(data.expectedDelivery) ?? null }),
      ...(data.notes !== undefined && { notes: data.notes }),
      ...(data.status !== undefined && { status: data.status as typeof purchaseOrders.$inferSelect['status'] }),
    }).where(eq(purchaseOrders.id, id)).returning()
    if (!po) throw new AppError('Purchase order not found', 404)
    return po
  },

  async addPoItem(poId: string, data: {
    materialId?: string
    description?: string
    qty: string | number
    unitPrice: string | number
    taxPct?: string | number
    notes?: string
  }) {
    const [po] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, poId)).limit(1)
    if (!po) throw new AppError('Purchase order not found', 404)
    if (po.status !== 'DRAFT') throw new AppError('Can only edit items on DRAFT purchase orders', 400)

    const [item] = await db.insert(poItems).values({
      poId,
      materialId: data.materialId ?? null,
      description: data.description ?? null,
      qty: String(data.qty),
      unitPrice: String(data.unitPrice),
      taxPct: String(data.taxPct ?? 18),
      notes: data.notes ?? null,
    }).returning()

    await recalcPoTotal(poId)
    return item
  },

  async removePoItem(poId: string, itemId: string) {
    const [po] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, poId)).limit(1)
    if (!po) throw new AppError('Purchase order not found', 404)
    if (po.status !== 'DRAFT') throw new AppError('Can only edit items on DRAFT purchase orders', 400)

    await db.delete(poItems).where(and(eq(poItems.id, itemId), eq(poItems.poId, poId)))
    await recalcPoTotal(poId)
  },

  async sendPurchaseOrder(id: string) {
    const [po] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)).limit(1)
    if (!po) throw new AppError('Purchase order not found', 404)
    if (po.status !== 'DRAFT') throw new AppError('Only DRAFT purchase orders can be sent', 400)

    const items = await db.select().from(poItems).where(eq(poItems.poId, id))
    if (!items.length) throw new AppError('Cannot send a purchase order with no line items', 400)

    const [updated] = await db.update(purchaseOrders).set({ status: 'SENT' }).where(eq(purchaseOrders.id, id)).returning()
    return updated
  },

  async cancelPurchaseOrder(id: string) {
    const [po] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)).limit(1)
    if (!po) throw new AppError('Purchase order not found', 404)
    if (po.status === 'RECEIVED' || po.status === 'CLOSED') {
      throw new AppError(`Cannot cancel a ${po.status} purchase order`, 400)
    }
    const [updated] = await db.update(purchaseOrders).set({ status: 'CANCELLED' }).where(eq(purchaseOrders.id, id)).returning()
    return updated
  },

  async closePurchaseOrder(id: string) {
    const [updated] = await db.update(purchaseOrders).set({ status: 'CLOSED' }).where(eq(purchaseOrders.id, id)).returning()
    if (!updated) throw new AppError('Purchase order not found', 404)
    return updated
  },

  async receivePurchaseOrder(poId: string, receiveData: {
    vehicleNo?: string
    challanNo?: string
    notes?: string
    items: Array<{
      poItemId: string
      qtyReceived: string
      qtyAccepted?: string
      qtyRejected?: string
      rejectionReason?: string
      supplierLotNo?: string
      expiryDate?: string
      storageLocation?: string
    }>
  }, createdBy: string) {
    const [po] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, poId)).limit(1)
    if (!po) throw new AppError('Purchase order not found', 404)
    if (po.status === 'CANCELLED' || po.status === 'CLOSED') {
      throw new AppError(`Cannot receive against a ${po.status} purchase order`, 400)
    }

    const grnNo = await generateNumber('GRN')
    const [grn] = await db
      .insert(goodsReceipts)
      .values({
        grnNo,
        poId,
        vendorId: po.vendorId,
        receivedDate: new Date(),
        vehicleNo: receiveData.vehicleNo ?? null,
        challanNo: receiveData.challanNo ?? null,
        notes: receiveData.notes ?? null,
        createdBy,
      })
      .returning()

    for (const item of receiveData.items) {
      const [poItem] = await db.select().from(poItems).where(eq(poItems.id, item.poItemId)).limit(1)
      if (!poItem) continue

      const qtyReceived = item.qtyReceived
      const qtyAccepted = item.qtyAccepted ?? item.qtyReceived
      const qtyRejected = item.qtyRejected ?? '0'

      let lotId: string | null = null
      if (poItem.materialId && Number(qtyAccepted) > 0) {
        const lotNo = await generateNumber('LOT')
        const runningBal = await getRunningBalance(poItem.materialId)
        const balanceAfter = runningBal + Number(qtyAccepted)

        // Fetch material unit so lot stores the correct unit
        const [mat] = await db.select({ unit: materials.unit }).from(materials).where(eq(materials.id, poItem.materialId)).limit(1)

        const [lot] = await db
          .insert(materialLots)
          .values({
            lotNo,
            materialId: poItem.materialId,
            grId: grn.id,
            qtyReceived,
            qtyAvailable: qtyAccepted,
            unit: mat?.unit ?? 'pcs',
            supplierLotNo: item.supplierLotNo ?? null,
            expiryDate: item.expiryDate ? toDate(item.expiryDate) : null,
            storageLocation: item.storageLocation ?? null,
            status: 'AVAILABLE',
          })
          .returning()
        lotId = lot.id

        await db.insert(stockLedger).values({
          materialId: poItem.materialId,
          lotId: lot.id,
          txnType: 'RECEIPT',
          qty: qtyAccepted,
          referenceId: grn.id,
          referenceType: 'GRN',
          txnDate: new Date(),
          balanceAfter: String(balanceAfter),
          createdBy,
        })
      }

      await db.insert(grItems).values({
        grId: grn.id,
        poItemId: item.poItemId,
        qtyReceived,
        qtyAccepted,
        qtyRejected,
        rejectionReason: item.rejectionReason ?? null,
        lotId,
      })

      await db
        .update(poItems)
        .set({ qtyReceived: sql`${poItems.qtyReceived} + ${qtyReceived}` })
        .where(eq(poItems.id, item.poItemId))
    }

    // Determine new PO status: PARTIAL if any item still short, RECEIVED if all done
    const allItems = await db.select().from(poItems).where(eq(poItems.poId, poId))
    const allReceived = allItems.every(i => Number(i.qtyReceived) >= Number(i.qty))
    const newStatus = allReceived ? 'RECEIVED' : 'PARTIAL'
    await db.update(purchaseOrders).set({ status: newStatus }).where(eq(purchaseOrders.id, poId))

    return { ...grn, status: newStatus }
  },

  // ─── GRNs ─────────────────────────────────────────────────────────────────

  async listGrns(params: { page?: number; pageSize?: number; vendorId?: string; poId?: string }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const conditions = []
    if (params.vendorId) conditions.push(eq(goodsReceipts.vendorId, params.vendorId))
    if (params.poId) conditions.push(eq(goodsReceipts.poId, params.poId))

    const grnList = await db
      .select({
        id: goodsReceipts.id,
        grnNo: goodsReceipts.grnNo,
        poId: goodsReceipts.poId,
        vendorId: goodsReceipts.vendorId,
        receivedDate: goodsReceipts.receivedDate,
        vehicleNo: goodsReceipts.vehicleNo,
        challanNo: goodsReceipts.challanNo,
        notes: goodsReceipts.notes,
        createdBy: goodsReceipts.createdBy,
        createdAt: goodsReceipts.createdAt,
        vendorName: vendors.name,
        vendorCode: vendors.code,
        poNo: purchaseOrders.poNo,
        poType: purchaseOrders.poType,
      })
      .from(goodsReceipts)
      .leftJoin(vendors, eq(goodsReceipts.vendorId, vendors.id))
      .leftJoin(purchaseOrders, eq(goodsReceipts.poId, purchaseOrders.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(goodsReceipts.createdAt))

    const [{ total }] = await db
      .select({ total: count() })
      .from(goodsReceipts)
      .where(conditions.length ? and(...conditions) : undefined)

    const enriched = grnList.map(g => ({
      ...g,
      vendor: g.vendorName ? { name: g.vendorName, code: g.vendorCode } : null,
      po: g.poNo ? { poNo: g.poNo, poType: g.poType } : null,
    }))

    return { items: enriched, total: Number(total), page, pageSize }
  },

  async getGrn(id: string) {
    const [grn] = await db
      .select({
        id: goodsReceipts.id,
        grnNo: goodsReceipts.grnNo,
        poId: goodsReceipts.poId,
        vendorId: goodsReceipts.vendorId,
        receivedDate: goodsReceipts.receivedDate,
        vehicleNo: goodsReceipts.vehicleNo,
        challanNo: goodsReceipts.challanNo,
        notes: goodsReceipts.notes,
        createdBy: goodsReceipts.createdBy,
        createdAt: goodsReceipts.createdAt,
        vendorName: vendors.name,
        vendorCode: vendors.code,
        vendorPhone: vendors.phone,
        poNo: purchaseOrders.poNo,
        poType: purchaseOrders.poType,
      })
      .from(goodsReceipts)
      .leftJoin(vendors, eq(goodsReceipts.vendorId, vendors.id))
      .leftJoin(purchaseOrders, eq(goodsReceipts.poId, purchaseOrders.id))
      .where(eq(goodsReceipts.id, id))
      .limit(1)

    if (!grn) throw new AppError('GRN not found', 404)

    const itemRows = await db
      .select({
        id: grItems.id,
        grId: grItems.grId,
        poItemId: grItems.poItemId,
        qtyReceived: grItems.qtyReceived,
        qtyAccepted: grItems.qtyAccepted,
        qtyRejected: grItems.qtyRejected,
        rejectionReason: grItems.rejectionReason,
        lotId: grItems.lotId,
        materialId: poItems.materialId,
        description: poItems.description,
        qty: poItems.qty,
        unitPrice: poItems.unitPrice,
        materialName: materials.name,
        materialCode: materials.code,
        materialUnit: materials.unit,
      })
      .from(grItems)
      .leftJoin(poItems, eq(grItems.poItemId, poItems.id))
      .leftJoin(materials, eq(poItems.materialId, materials.id))
      .where(eq(grItems.grId, id))

    return {
      ...grn,
      vendor: grn.vendorName ? { name: grn.vendorName, code: grn.vendorCode, phone: grn.vendorPhone } : null,
      po: grn.poNo ? { poNo: grn.poNo, poType: grn.poType } : null,
      items: itemRows.map(i => ({
        ...i,
        material: i.materialName ? { name: i.materialName, code: i.materialCode, unit: i.materialUnit } : null,
      })),
    }
  },

  async getVendorPoHistory(vendorId: string) {
    return db.select().from(purchaseOrders).where(eq(purchaseOrders.vendorId, vendorId)).orderBy(desc(purchaseOrders.poDate))
  },

  async getVendorPerformance(vendorId: string) {
    const [vendor] = await db.select().from(vendors).where(eq(vendors.id, vendorId)).limit(1)
    if (!vendor) throw new AppError('Vendor not found', 404)

    const [{ totalOrders }] = await db.select({ totalOrders: count() }).from(purchaseOrders).where(eq(purchaseOrders.vendorId, vendorId))
    const [{ receivedOrders }] = await db.select({ receivedOrders: count() }).from(purchaseOrders)
      .where(and(eq(purchaseOrders.vendorId, vendorId), eq(purchaseOrders.status, 'RECEIVED')))

    return {
      vendor: { id: vendor.id, name: vendor.name, code: vendor.code, rating: vendor.rating },
      totalOrders: Number(totalOrders),
      receivedOrders: Number(receivedOrders),
      deliveryReliabilityPct: Number(totalOrders) > 0
        ? Math.round((Number(receivedOrders) / Number(totalOrders)) * 100)
        : 0,
    }
  },
}
