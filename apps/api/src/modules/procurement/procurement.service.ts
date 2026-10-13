import { eq, and, count, desc, sql, sum, inArray } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  purchaseOrders, poItems, goodsReceipts, grItems, materialLots, stockLedger, vendors, materials,
} from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import type {
  PoListQuery, PoItemInput, CreatePoInput, UpdatePoInput, ReceivePoInput, GrnListQuery,
} from './procurement.validators'

// ─── Helpers ──────────────────────────────────────────────────────────────────

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

const round2 = (n: number) => Math.round(n * 100) / 100
const round3 = (n: number) => Math.round(n * 1000) / 1000
const pageOf = (q: { page?: number; pageSize?: number }) => {
  const page = q.page ?? 1
  const pageSize = q.pageSize ?? 20
  return { page, pageSize, offset: (page - 1) * pageSize }
}
const whereOf = (conditions: (SQL | undefined)[]) => {
  const c = conditions.filter((x): x is SQL => !!x)
  return c.length ? and(...c) : undefined
}

/** Line amounts: subtotal = qty × price, tax = subtotal × tax%, total = subtotal + tax. */
const lineAmounts = (qty: number, price: number, taxPct: number) => {
  const lineSubtotal = qty * price
  const lineTax = lineSubtotal * (taxPct / 100)
  return { lineSubtotal: round2(lineSubtotal), lineTax: round2(lineTax), lineTotal: round2(lineSubtotal + lineTax) }
}

const getRunningBalance = async (tx: Tx, materialId: string) => {
  const [row] = await tx
    .select({ balance: sum(stockLedger.qty) })
    .from(stockLedger)
    .where(eq(stockLedger.materialId, materialId))
  return Number(row?.balance ?? 0)
}

/** PO totals are always recomputed server-side from the stored lines — never taken from the client. */
const recalcPoTotal = async (tx: Tx | typeof db, poId: string) => {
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

const getPoHeader = async (id: string) => {
  const [po] = await db
    .select({ id: purchaseOrders.id, status: purchaseOrders.status, poNo: purchaseOrders.poNo })
    .from(purchaseOrders)
    .where(eq(purchaseOrders.id, id))
    .limit(1)
  if (!po) throw new AppError('Purchase order not found', 404)
  return po
}

const statusResult = { id: purchaseOrders.id, poNo: purchaseOrders.poNo, status: purchaseOrders.status }

const toItemRow = (poId: string, i: PoItemInput) => ({
  poId,
  materialId: i.materialId,
  description: i.description,
  qty: i.qty,
  unitPrice: i.unitPrice,
  taxPct: i.taxPct,
  notes: i.notes,
})

export const procurementService = {
  // ─── PURCHASE ORDERS ──────────────────────────────────────────────────────

  listPurchaseOrders: async (params: PoListQuery) => {
    const { page, pageSize, offset } = pageOf(params)
    const where = whereOf([
      params.vendorId ? eq(purchaseOrders.vendorId, params.vendorId) : undefined,
      params.status ? eq(purchaseOrders.status, params.status) : undefined,
      params.poType ? eq(purchaseOrders.poType, params.poType) : undefined,
    ])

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
        vendorName: vendors.name,
        vendorCode: vendors.code,
      })
      .from(purchaseOrders)
      .leftJoin(vendors, eq(purchaseOrders.vendorId, vendors.id))
      .where(where)
      .orderBy(desc(purchaseOrders.createdAt))
      .limit(pageSize)
      .offset(offset)

    const [{ total }] = await db.select({ total: count() }).from(purchaseOrders).where(where)

    const items = poList.map(({ vendorName, vendorCode, ...po }) => ({
      ...po,
      vendor: vendorName ? { name: vendorName, code: vendorCode } : null,
    }))
    return { items, total: Number(total), page, pageSize }
  },

  getPurchaseOrder: async (id: string) => {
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
        vendorName: vendors.name,
        vendorCode: vendors.code,
        vendorPhone: vendors.phone,
        vendorEmail: vendors.email,
        vendorGstNumber: vendors.gstNumber,
        vendorPaymentTerms: vendors.paymentTerms,
      })
      .from(purchaseOrders)
      .leftJoin(vendors, eq(purchaseOrders.vendorId, vendors.id))
      .where(eq(purchaseOrders.id, id))
      .limit(1)
    if (!po) throw new AppError('Purchase order not found', 404)

    const itemRows = await db
      .select({
        id: poItems.id,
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

    const items = itemRows.map(({ materialName, materialCode, materialUnit, ...i }) => ({
      ...i,
      material: materialName ? { name: materialName, code: materialCode, unit: materialUnit } : null,
      pendingQty: round3(Math.max(Number(i.qty) - Number(i.qtyReceived), 0)),
      ...lineAmounts(Number(i.qty), Number(i.unitPrice), Number(i.taxPct ?? 0)),
    }))

    const totalQty = items.reduce((s, i) => s + Number(i.qty), 0)
    const totalReceived = items.reduce((s, i) => s + Number(i.qtyReceived), 0)
    const {
      vendorName, vendorCode, vendorPhone, vendorEmail, vendorGstNumber, vendorPaymentTerms, ...header
    } = po

    return {
      ...header,
      subtotal: round2(Number(po.totalAmount ?? 0) - Number(po.taxAmount ?? 0)),
      vendor: vendorName ? {
        name: vendorName, code: vendorCode, phone: vendorPhone,
        email: vendorEmail, gstNumber: vendorGstNumber, paymentTerms: vendorPaymentTerms,
      } : null,
      items,
      summary: {
        itemCount: items.length,
        totalQty: round3(totalQty),
        totalReceived: round3(totalReceived),
        receiptPct: totalQty > 0 ? Math.round((totalReceived / totalQty) * 100) : 0,
      },
    }
  },

  createPurchaseOrder: async (data: CreatePoInput, createdBy: string) => {
    const poNo = await generateNumber('PURCHASE_ORDER')
    const poId = await db.transaction(async (tx) => {
      const [po] = await tx.insert(purchaseOrders).values({
        poNo,
        vendorId: data.vendorId,
        poType: data.poType,
        status: 'DRAFT',
        poDate: new Date(),
        expectedDelivery: data.expectedDelivery,
        notes: data.notes,
        createdBy,
        totalAmount: '0',
        taxAmount: '0',
      }).returning({ id: purchaseOrders.id })

      if (data.items?.length) {
        await tx.insert(poItems).values(data.items.map(i => toItemRow(po.id, i)))
        await recalcPoTotal(tx, po.id)
      }
      return po.id
    })
    return procurementService.getPurchaseOrder(poId)
  },

  updatePurchaseOrder: async (id: string, data: UpdatePoInput) => {
    const po = await getPoHeader(id)
    if (po.status === 'CANCELLED' || po.status === 'CLOSED') {
      throw new AppError(`Cannot edit a ${po.status} purchase order`, 400)
    }
    if (Object.keys(data).length) {
      await db.update(purchaseOrders).set(data).where(eq(purchaseOrders.id, id))
    }
    return procurementService.getPurchaseOrder(id)
  },

  addPoItem: async (poId: string, data: PoItemInput) => {
    const po = await getPoHeader(poId)
    if (po.status !== 'DRAFT') throw new AppError('Can only edit items on DRAFT purchase orders', 400)

    return db.transaction(async (tx) => {
      const [item] = await tx.insert(poItems).values(toItemRow(poId, data)).returning({
        id: poItems.id,
        materialId: poItems.materialId,
        description: poItems.description,
        qty: poItems.qty,
        unitPrice: poItems.unitPrice,
        taxPct: poItems.taxPct,
      })
      await recalcPoTotal(tx, poId)
      return { ...item, ...lineAmounts(Number(item.qty), Number(item.unitPrice), Number(item.taxPct ?? 0)) }
    })
  },

  removePoItem: async (poId: string, itemId: string) => {
    const po = await getPoHeader(poId)
    if (po.status !== 'DRAFT') throw new AppError('Can only edit items on DRAFT purchase orders', 400)

    await db.transaction(async (tx) => {
      const [removed] = await tx
        .delete(poItems)
        .where(and(eq(poItems.id, itemId), eq(poItems.poId, poId)))
        .returning({ id: poItems.id })
      if (!removed) throw new AppError('Line item not found on this purchase order', 404)
      await recalcPoTotal(tx, poId)
    })
  },

  sendPurchaseOrder: async (id: string) => {
    const po = await getPoHeader(id)
    if (po.status !== 'DRAFT') throw new AppError('Only DRAFT purchase orders can be sent', 400)

    const [{ lines }] = await db.select({ lines: count() }).from(poItems).where(eq(poItems.poId, id))
    if (!Number(lines)) throw new AppError('Cannot send a purchase order with no line items', 400)

    const [updated] = await db.update(purchaseOrders).set({ status: 'SENT' }).where(eq(purchaseOrders.id, id)).returning(statusResult)
    return updated
  },

  cancelPurchaseOrder: async (id: string) => {
    const po = await getPoHeader(id)
    if (po.status === 'RECEIVED' || po.status === 'CLOSED' || po.status === 'CANCELLED') {
      throw new AppError(`Cannot cancel a ${po.status} purchase order`, 400)
    }
    const [updated] = await db.update(purchaseOrders).set({ status: 'CANCELLED' }).where(eq(purchaseOrders.id, id)).returning(statusResult)
    return updated
  },

  closePurchaseOrder: async (id: string) => {
    const po = await getPoHeader(id)
    if (po.status === 'CANCELLED' || po.status === 'CLOSED') {
      throw new AppError(`Cannot close a ${po.status} purchase order`, 400)
    }
    const [updated] = await db.update(purchaseOrders).set({ status: 'CLOSED' }).where(eq(purchaseOrders.id, id)).returning(statusResult)
    return updated
  },

  receivePurchaseOrder: async (poId: string, receiveData: ReceivePoInput, createdBy: string) => {
    const [po] = await db
      .select({ id: purchaseOrders.id, status: purchaseOrders.status, vendorId: purchaseOrders.vendorId })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, poId))
      .limit(1)
    if (!po) throw new AppError('Purchase order not found', 404)
    if (po.status === 'DRAFT') throw new AppError('Send the purchase order before receiving against it', 400)
    if (po.status === 'CANCELLED' || po.status === 'CLOSED') {
      throw new AppError(`Cannot receive against a ${po.status} purchase order`, 400)
    }

    const lines = receiveData.items.filter(i => i.qtyReceived > 0)
    const poLines = await db
      .select({ id: poItems.id, poId: poItems.poId, materialId: poItems.materialId, materialUnit: materials.unit })
      .from(poItems)
      .leftJoin(materials, eq(poItems.materialId, materials.id))
      .where(inArray(poItems.id, lines.map(l => l.poItemId)))
    const poLineById = new Map(poLines.map(l => [l.id, l]))
    const foreign = lines.find(l => poLineById.get(l.poItemId)?.poId !== poId)
    if (foreign) throw new AppError('Receipt line does not belong to this purchase order', 400)

    const grnNo = await generateNumber('GRN')

    return db.transaction(async (tx) => {
      const [grn] = await tx
        .insert(goodsReceipts)
        .values({
          grnNo,
          poId,
          vendorId: po.vendorId,
          receivedDate: new Date(),
          vehicleNo: receiveData.vehicleNo,
          challanNo: receiveData.challanNo,
          notes: receiveData.notes,
          createdBy,
        })
        .returning({ id: goodsReceipts.id, grnNo: goodsReceipts.grnNo })

      for (const item of lines) {
        const poLine = poLineById.get(item.poItemId)!
        const qtyReceived = String(item.qtyReceived)
        const qtyAccepted = String(item.qtyAccepted)

        let lotId: string | null = null
        if (poLine.materialId && item.qtyAccepted > 0) {
          const lotNo = await generateNumber('LOT', tx)
          const balanceAfter = (await getRunningBalance(tx, poLine.materialId)) + item.qtyAccepted

          const [lot] = await tx
            .insert(materialLots)
            .values({
              lotNo,
              materialId: poLine.materialId,
              grId: grn.id,
              qtyReceived,
              qtyAvailable: qtyAccepted,
              unit: poLine.materialUnit ?? 'pcs',
              supplierLotNo: item.supplierLotNo,
              expiryDate: item.expiryDate,
              storageLocation: item.storageLocation,
              status: 'AVAILABLE',
            })
            .returning({ id: materialLots.id })
          lotId = lot.id

          await tx.insert(stockLedger).values({
            materialId: poLine.materialId,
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

        await tx.insert(grItems).values({
          grId: grn.id,
          poItemId: item.poItemId,
          qtyReceived,
          qtyAccepted,
          qtyRejected: String(item.qtyRejected),
          rejectionReason: item.rejectionReason,
          lotId,
        })

        await tx
          .update(poItems)
          .set({ qtyReceived: sql`${poItems.qtyReceived} + ${qtyReceived}` })
          .where(eq(poItems.id, item.poItemId))
      }

      // PARTIAL if any line is still short, RECEIVED when every line is complete
      const [{ shortLines }] = await tx
        .select({ shortLines: count() })
        .from(poItems)
        .where(and(eq(poItems.poId, poId), sql`${poItems.qtyReceived} < ${poItems.qty}`))
      const status = Number(shortLines) === 0 ? 'RECEIVED' as const : 'PARTIAL' as const
      await tx.update(purchaseOrders).set({ status }).where(eq(purchaseOrders.id, poId))

      return { ...grn, status }
    })
  },

  // ─── GRNs ─────────────────────────────────────────────────────────────────

  listGrns: async (params: GrnListQuery) => {
    const { page, pageSize, offset } = pageOf(params)
    const where = whereOf([
      params.vendorId ? eq(goodsReceipts.vendorId, params.vendorId) : undefined,
      params.poId ? eq(goodsReceipts.poId, params.poId) : undefined,
    ])

    const grnList = await db
      .select({
        id: goodsReceipts.id,
        grnNo: goodsReceipts.grnNo,
        poId: goodsReceipts.poId,
        receivedDate: goodsReceipts.receivedDate,
        vehicleNo: goodsReceipts.vehicleNo,
        challanNo: goodsReceipts.challanNo,
        notes: goodsReceipts.notes,
        createdAt: goodsReceipts.createdAt,
        vendorName: vendors.name,
        vendorCode: vendors.code,
        poNo: purchaseOrders.poNo,
        poType: purchaseOrders.poType,
      })
      .from(goodsReceipts)
      .leftJoin(vendors, eq(goodsReceipts.vendorId, vendors.id))
      .leftJoin(purchaseOrders, eq(goodsReceipts.poId, purchaseOrders.id))
      .where(where)
      .orderBy(desc(goodsReceipts.createdAt))
      .limit(pageSize)
      .offset(offset)

    const [{ total }] = await db.select({ total: count() }).from(goodsReceipts).where(where)

    const items = grnList.map(({ vendorName, vendorCode, poNo, poType, ...g }) => ({
      ...g,
      vendor: vendorName ? { name: vendorName, code: vendorCode } : null,
      po: poNo ? { poNo, poType } : null,
    }))
    return { items, total: Number(total), page, pageSize }
  },

  getGrn: async (id: string) => {
    const [grn] = await db
      .select({
        id: goodsReceipts.id,
        grnNo: goodsReceipts.grnNo,
        poId: goodsReceipts.poId,
        receivedDate: goodsReceipts.receivedDate,
        vehicleNo: goodsReceipts.vehicleNo,
        challanNo: goodsReceipts.challanNo,
        notes: goodsReceipts.notes,
        createdAt: goodsReceipts.createdAt,
        vendorName: vendors.name,
        vendorCode: vendors.code,
        poNo: purchaseOrders.poNo,
        poType: purchaseOrders.poType,
      })
      .from(goodsReceipts)
      .leftJoin(vendors, eq(goodsReceipts.vendorId, vendors.id))
      .leftJoin(purchaseOrders, eq(goodsReceipts.poId, purchaseOrders.id))
      .where(eq(goodsReceipts.id, id))
      .limit(1)
    if (!grn) throw new AppError('GRN not found', 404)

    // Unit price is not needed on the GRN view, so it is not selected
    const itemRows = await db
      .select({
        id: grItems.id,
        poItemId: grItems.poItemId,
        qtyReceived: grItems.qtyReceived,
        qtyAccepted: grItems.qtyAccepted,
        qtyRejected: grItems.qtyRejected,
        rejectionReason: grItems.rejectionReason,
        lotId: grItems.lotId,
        description: poItems.description,
        materialName: materials.name,
        materialCode: materials.code,
        materialUnit: materials.unit,
      })
      .from(grItems)
      .leftJoin(poItems, eq(grItems.poItemId, poItems.id))
      .leftJoin(materials, eq(poItems.materialId, materials.id))
      .where(eq(grItems.grId, id))

    const { vendorName, vendorCode, poNo, poType, ...header } = grn
    return {
      ...header,
      vendor: vendorName ? { name: vendorName, code: vendorCode } : null,
      po: poNo ? { poNo, poType } : null,
      items: itemRows.map(({ materialName, materialCode, materialUnit, ...i }) => {
        const received = Number(i.qtyReceived)
        const accepted = Number(i.qtyAccepted ?? i.qtyReceived)
        return {
          ...i,
          qtyAccepted: i.qtyAccepted ?? i.qtyReceived,
          qtyRejected: i.qtyRejected ?? '0',
          acceptPct: received > 0 ? Math.round((accepted / received) * 100) : 0,
          material: materialName ? { name: materialName, code: materialCode, unit: materialUnit } : null,
        }
      }),
    }
  },

  // ─── VENDOR ANALYTICS ─────────────────────────────────────────────────────

  getVendorPoHistory: (vendorId: string) =>
    db
      .select({
        id: purchaseOrders.id,
        poNo: purchaseOrders.poNo,
        poType: purchaseOrders.poType,
        status: purchaseOrders.status,
        poDate: purchaseOrders.poDate,
        expectedDelivery: purchaseOrders.expectedDelivery,
        totalAmount: purchaseOrders.totalAmount,
      })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.vendorId, vendorId))
      .orderBy(desc(purchaseOrders.poDate)),

  getVendorPerformance: async (vendorId: string) => {
    const [vendor] = await db
      .select({ id: vendors.id, name: vendors.name, code: vendors.code, rating: vendors.rating })
      .from(vendors)
      .where(eq(vendors.id, vendorId))
      .limit(1)
    if (!vendor) throw new AppError('Vendor not found', 404)

    const [agg] = await db
      .select({
        totalOrders: count(),
        receivedOrders: sql<number>`count(*) filter (where ${purchaseOrders.status} = 'RECEIVED')::int`,
      })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.vendorId, vendorId))

    const totalOrders = Number(agg?.totalOrders ?? 0)
    const receivedOrders = Number(agg?.receivedOrders ?? 0)
    return {
      vendor,
      totalOrders,
      receivedOrders,
      deliveryReliabilityPct: totalOrders > 0 ? Math.round((receivedOrders / totalOrders) * 100) : 0,
    }
  },
}
