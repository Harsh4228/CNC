import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { purchaseOrders, poItems, vendors, materials, items } from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import { success, paginated } from '@/utils/response'
import { companyDetails } from '@/modules/sales/controllers/quotation.controller'
import { isInterState } from './debitNote.controller'
import { amendmentsOf, pendingOf } from '../poChanges'
import type { PoListQuery, PoItemInput, CreatePoInput, UpdatePoInput } from '../procurement.validation'
import {
  round2, round3, pageOf, whereOf, lineAmounts, recalcPoTotal, getPoHeader, statusResult, toItemRow, assertPoLinesWhole,
} from '../procurement.helpers'

// Visibility decision: every procurement route is limited (procurement.routes.ts) to
// ADMIN, MANAGER, STORE_KEEPER and FINANCE. STORE_KEEPER raises POs and books GRNs, so PO unit
// prices, line totals and PO totals are kept for them; no margin / valuation data is exposed here.
// That is why no redact() cost rule is applied (costing.view would strip prices from STORE_KEEPER).

/** Full PO view (header, vendor, lines with pending qty and amounts, receipt summary). */
const findPurchaseOrder = async (id: string) => {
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
      amendmentNo: purchaseOrders.amendmentNo,
      closeReason: purchaseOrders.closeReason,
      vendorName: vendors.name,
      vendorCode: vendors.code,
      vendorPhone: vendors.phone,
      vendorEmail: vendors.email,
      vendorGstNumber: vendors.gstNumber,
      vendorPaymentTerms: vendors.paymentTerms,
      vendorAddress: vendors.address, vendorCity: vendors.city, vendorState: vendors.state, vendorPincode: vendors.pincode,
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
      itemId: poItems.itemId,
      description: poItems.description,
      qty: poItems.qty,
      qtyReceived: poItems.qtyReceived,
      qtyShortClosed: poItems.qtyShortClosed,
      shortCloseReason: poItems.shortCloseReason,
      unitPrice: poItems.unitPrice,
      taxPct: poItems.taxPct,
      notes: poItems.notes,
      materialName: materials.name,
      materialCode: materials.code,
      materialUnit: materials.unit,
      materialShape: materials.shape,
      materialBarLengthMm: materials.barLengthMm,
      itemName: items.name,
      itemCode: items.code,
      itemUnit: items.unit,
    })
    .from(poItems)
    .leftJoin(materials, eq(poItems.materialId, materials.id))
    .leftJoin(items, eq(poItems.itemId, items.id))
    .where(eq(poItems.poId, id))

  const lines = itemRows.map(({ materialName, materialCode, materialUnit, materialShape, materialBarLengthMm, itemName, itemCode, itemUnit, ...i }) => ({
    ...i,
    material: materialName ? { name: materialName, code: materialCode, unit: materialUnit, shape: materialShape, barLengthMm: materialBarLengthMm } : null,
    item: itemName ? { name: itemName, code: itemCode, unit: itemUnit ?? 'pcs' } : null,
    // Ordered − received − closed short (the rest the vendor will not send)
    pendingQty: pendingOf(i),
    ...lineAmounts(Number(i.qty), Number(i.unitPrice), Number(i.taxPct ?? 0)),
  }))

  const totalQty = lines.reduce((s, i) => s + Number(i.qty), 0)
  const totalReceived = lines.reduce((s, i) => s + Number(i.qtyReceived), 0)
  const {
    vendorName, vendorCode, vendorPhone, vendorEmail, vendorGstNumber, vendorPaymentTerms,
    vendorAddress, vendorCity, vendorState, vendorPincode, ...header
  } = po

  return {
    ...header,
    subtotal: round2(Number(po.totalAmount ?? 0) - Number(po.taxAmount ?? 0)),
    vendor: vendorName ? {
      name: vendorName, code: vendorCode, phone: vendorPhone,
      email: vendorEmail, gstNumber: vendorGstNumber, paymentTerms: vendorPaymentTerms,
      address: [vendorAddress, [vendorCity, vendorState].filter(Boolean).join(', '), vendorPincode].filter(Boolean).join(' · ') || null,
    } : null,
    items: lines,
    summary: {
      itemCount: lines.length,
      totalQty: round3(totalQty),
      totalReceived: round3(totalReceived),
      receiptPct: totalQty > 0 ? Math.round((totalReceived / totalQty) * 100) : 0,
    },
  }
}

export const purchaseOrderController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(purchaseOrders, ['id', 'poNo', 'vendorId', 'poType', 'status', 'poDate', 'expectedDelivery', 'totalAmount']), purchaseOrders.id)
      const params = req.query as unknown as PoListQuery
      const { page, pageSize, offset } = pageOf(params)
      const where = tq.whereWith(whereOf([
        params.vendorId ? eq(purchaseOrders.vendorId, params.vendorId) : undefined,
        params.status ? eq(purchaseOrders.status, params.status) : undefined,
        params.poType ? eq(purchaseOrders.poType, params.poType) : undefined,
      ]))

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
        .orderBy(...tq.orderBy(desc(purchaseOrders.createdAt)))
        .limit(pageSize)
        .offset(offset)

      const [{ total }] = await db.select({ total: count() }).from(purchaseOrders).where(where)

      const items = poList.map(({ vendorName, vendorCode, ...po }) => ({
        ...po,
        vendor: vendorName ? { name: vendorName, code: vendorCode } : null,
      }))
      paginated(res, items, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      // Our company's details for the printed / downloaded PO; across states the tax is IGST, else CGST + SGST
      const [po, company, amendments] = await Promise.all([findPurchaseOrder(req.params.id), companyDetails(), amendmentsOf(req.params.id)])
      success(res, { ...po, company, amendments, interState: isInterState(company.gstNumber, po.vendor?.gstNumber ?? null) })
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CreatePoInput
      const createdBy = req.user!.userId
      await assertPoLinesWhole(data.items ?? [])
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
      success(res, await findPurchaseOrder(poId), 'Purchase order created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const data = req.body as UpdatePoInput
      const po = await getPoHeader(id)
      if (po.status === 'CANCELLED' || po.status === 'CLOSED') {
        throw new AppError(`Cannot edit a ${po.status} purchase order`, 400)
      }
      if (Object.keys(data).length) {
        await db.update(purchaseOrders).set(data).where(eq(purchaseOrders.id, id))
      }
      success(res, await findPurchaseOrder(id), 'Purchase order updated')
    } catch (err) { next(err) }
  },

  addItem: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const poId = req.params.id
      const data = req.body as PoItemInput
      const po = await getPoHeader(poId)
      if (po.status !== 'DRAFT') throw new AppError('Can only edit items on DRAFT purchase orders', 400)
      await assertPoLinesWhole([data])

      const result = await db.transaction(async (tx) => {
        const [item] = await tx.insert(poItems).values(toItemRow(poId, data)).returning({
          id: poItems.id,
          materialId: poItems.materialId,
          itemId: poItems.itemId,
          description: poItems.description,
          qty: poItems.qty,
          unitPrice: poItems.unitPrice,
          taxPct: poItems.taxPct,
        })
        await recalcPoTotal(tx, poId)
        return { ...item, ...lineAmounts(Number(item.qty), Number(item.unitPrice), Number(item.taxPct ?? 0)) }
      })
      success(res, result, 'Item added', 201)
    } catch (err) { next(err) }
  },

  removeItem: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const poId = req.params.id
      const itemId = req.params.itemId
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
      success(res, null, 'Item removed')
    } catch (err) { next(err) }
  },

  send: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const po = await getPoHeader(id)
      if (po.status !== 'DRAFT') throw new AppError('Only DRAFT purchase orders can be sent', 400)

      const [{ lines }] = await db.select({ lines: count() }).from(poItems).where(eq(poItems.poId, id))
      if (!Number(lines)) throw new AppError('Cannot send a purchase order with no line items', 400)

      const [updated] = await db.update(purchaseOrders).set({ status: 'SENT' }).where(eq(purchaseOrders.id, id)).returning(statusResult)
      success(res, updated, 'Purchase order sent to vendor')
    } catch (err) { next(err) }
  },

  cancel: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const po = await getPoHeader(id)
      if (po.status === 'RECEIVED' || po.status === 'CLOSED' || po.status === 'CANCELLED') {
        throw new AppError(`Cannot cancel a ${po.status} purchase order`, 400)
      }
      // Goods already came on it: it is closed short (the rest will not come), never cancelled
      const [got] = await db.select({ n: count() }).from(poItems).where(and(eq(poItems.poId, id), sql`${poItems.qtyReceived} > 0`))
      if (Number(got?.n) > 0) throw new AppError('Goods were already received on this PO — use Close (rest will not come) instead of Cancel', 400)
      const [updated] = await db.update(purchaseOrders).set({ status: 'CANCELLED' }).where(eq(purchaseOrders.id, id)).returning(statusResult)
      success(res, updated, 'Purchase order cancelled')
    } catch (err) { next(err) }
  },

}
