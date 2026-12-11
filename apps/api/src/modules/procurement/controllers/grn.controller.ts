import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, sql, sum, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  purchaseOrders, poItems, goodsReceipts, grItems, materialLots, stockLedger, vendors, materials,
  items, itemReceipts, itemReceiptLines, itemLots,
} from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { assertWholeQty } from '@/utils/units'
import { recordItemMovement } from '@/modules/stores/itemStockLedger'
import { AppError } from '@/middleware/errorHandler'
import { success, paginated } from '@/utils/response'
import type { ReceivePoInput, ReceiveDirectInput, GrnListQuery } from '../procurement.validation'
import { pageOf, whereOf, type Tx } from '../procurement.helpers'
import { companyDetails } from '@/modules/sales/controllers/quotation.controller'
import { isInterState } from './debitNote.controller'
import { closeLinesShort, excessOf, linesForReceipt, mayAcceptExcess, overReceiptTolerance, pendingOf, raisePoForExcess, refreshPoStatus } from '../poChanges'

/** The part of a GRN lot number before its count: PI + challan 4521 → "LPI4521-" (spaces and odd characters dropped) */
export const grnLotBase = (vendorPrefix: string, challan: string) => {
  const clean = (x: string) => x.trim().replace(/\s+/g, '').replace(/[^A-Za-z0-9/._-]/g, '')
  return `L${clean(vendorPrefix).slice(0, 10) || 'V'}${clean(challan).slice(0, 25) || '0'}-`
}

/** A lot's quantity as written in its number: 100, 12.5 */
export const lotQtyText = (qty: number | string) => String(Math.round(Number(qty) * 1000) / 1000)

/** The full lot number: LPI4521-001-100 (count with zeros, then the accepted quantity) */
export const grnLotNo = (base: string, count: number, qty: number | string) => `${base}${String(count).padStart(3, '0')}-${lotQtyText(qty)}`

/** The base of a vendor's challan: "L<vendor prefix><challan>-" (the vendor's prefix, else its code) */
const grnLotBaseOf = async (exec: Tx | typeof db, vendorId: string, challanOrGrn: string) => {
  const [v] = await exec.select({ prefix: vendors.prefix, code: vendors.code }).from(vendors).where(eq(vendors.id, vendorId)).limit(1)
  return grnLotBase(v?.prefix || v?.code || '', challanOrGrn)
}

/** The highest count already made after a base, over both stores (material and item lots) */
const grnLotLast = async (exec: Tx | typeof db, base: string) => {
  const like = `${base.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
  // After the base: "<count>-<qty>" (count of 3+ digits, then one more part) — "1-001-100" of another challan is not ours
  const rows = await exec.execute<{ last: number | null }>(sql`
    select max(case when x.s ~ '^[0-9]{3,}-[^-]+$' then split_part(x.s, '-', 1)::int end) as last from (
      select substring(lot_no from ${base.length + 1}::int) as s from material_lots where lot_no like ${like}
      union all
      select substring(lot_no from ${base.length + 1}::int) as s from item_lots where lot_no like ${like}
    ) as x`)
  return Number(rows[0]?.last ?? 0)
}

/** The lot numbers a receipt on this challan will get, one per accepted quantity (form preview, nothing is used up) */
export const grnLotPreview = async (vendorId: string, challan: string, qtys: number[]) => {
  const base = await grnLotBaseOf(db, vendorId, challan)
  const last = await grnLotLast(db, base)
  return { lots: qtys.map((q, i) => grnLotNo(base, last + i + 1, q)) }
}

/**
 * Lot numbers of one GRN: L<vendor prefix><challan no>-001-<qty>, -002-<qty> … counting the accepted lines of that
 * vendor's challan (a challan split over two GRNs keeps counting; material and bought-item lots share the count).
 */
export const grnLotNumbers = async (tx: Tx, vendorId: string, challan: string) => {
  const base = await grnLotBaseOf(tx, vendorId, challan)
  // Two receipts of the same challan at once wait for each other: never the same number
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${base}))`)
  let n = await grnLotLast(tx, base)
  return (qty: number | string) => grnLotNo(base, ++n, qty)
}

/**
 * Items on a GRN go into Item Stock exactly as Item Inward does: one item receipt per GRN and owner (the GRN number as
 * its challan reference, so a challan split over several GRNs never clashes) and one lot per accepted line.
 * Owner follows the item: an in-house item is ours (bought); a job-work item is the customer's material (the item's
 * customer, else the sender) — never in our stock value, and it goes back on a challan.
 */
const itemStockForGrn = (tx: Tx, g: { bought?: boolean; grnNo: string; vendorId: string; vehicleNo?: string | null; challanNo?: string | null; note: string; userId: string; nextLotNo: (qty: number) => string }) => {
  const receipts = new Map<string, { id: string; receiptNo: string }>()
  const receiptFor = async (customerId: string | null) => {
    const key = customerId ?? 'OWN'
    const have = receipts.get(key)
    if (have) return have
    const [r] = await tx.insert(itemReceipts).values({
      receiptNo: await generateNumber('ITEM_RECEIPT', tx),
      source: customerId ? 'CUSTOMER' : 'VENDOR', vendorId: customerId ? null : g.vendorId, customerId,
      challanNo: g.grnNo, challanDate: new Date(), vehicleNo: g.vehicleNo ?? null, notes: g.note, createdBy: g.userId,
    }).returning({ id: itemReceipts.id, receiptNo: itemReceipts.receiptNo })
    receipts.set(key, r)
    return r
  }
  return async (l: { itemId: string; qtyReceived: number; qtyAccepted: number; qtyRejected: number; rejectionReason?: string | null; storageLocation?: string | null; supplierLotNo?: string | null }) => {
    const [it] = await tx.select({ itemType: items.itemType, customerId: items.customerId }).from(items).where(eq(items.id, l.itemId)).limit(1)
    // Bought on our PO: ours, even for a job-work part (we buy the casting for the customer's drawing and charge it).
    // Without a PO a job-work part is the customer's own material (they sent it; we only machine it).
    const customerId = !g.bought && it?.itemType === 'JOB_WORK' ? it.customerId ?? g.vendorId : null
    const ownerType = customerId ? 'CUSTOMER' as const : 'OWN' as const
    const receipt = await receiptFor(customerId)
    let lotId: string | null = null
    if (l.qtyAccepted > 0) {
      const [lot] = await tx.insert(itemLots).values({
        lotNo: g.nextLotNo(l.qtyAccepted), itemId: l.itemId, ownerType, customerId,
        receiptId: receipt.id, qtyReceived: String(l.qtyAccepted), qtyAvailable: String(l.qtyAccepted),
        storageLocation: l.storageLocation ?? null, supplierLotNo: l.supplierLotNo ?? null, status: 'AVAILABLE',
      }).returning({ id: itemLots.id })
      lotId = lot.id
      await recordItemMovement(tx, {
        itemId: l.itemId, lotId: lot.id, ownerType, customerId,
        txnType: 'RECEIPT', qty: l.qtyAccepted, referenceType: 'ITEM_RECEIPT', referenceId: receipt.id, referenceNo: receipt.receiptNo,
        challanNo: g.challanNo ?? g.grnNo,
        notes: `${g.note}${l.qtyRejected > 0 ? ` · ${l.qtyRejected} rejected: ${l.rejectionReason}` : ''}`,
        userId: g.userId,
      })
    }
    await tx.insert(itemReceiptLines).values({
      receiptId: receipt.id, itemId: l.itemId, qtyReceived: String(l.qtyReceived), qtyAccepted: String(l.qtyAccepted),
      qtyRejected: String(l.qtyRejected), rejectionReason: l.rejectionReason ?? null, lotId,
    })
    return lotId
  }
}

const getRunningBalance = async (tx: Tx, materialId: string) => {
  const [row] = await tx
    .select({ balance: sum(stockLedger.qty) })
    .from(stockLedger)
    .where(eq(stockLedger.materialId, materialId))
  return Number(row?.balance ?? 0)
}

/** Accepted stock of one receipt line: one lot plus its RECEIPT ledger entry. Returns the lot id. */
const bookLot = async (tx: Tx, grnId: string, createdBy: string, nextLotNo: (qty: number) => string, l: {
  materialId: string; unit: string; qtyReceived: number; qtyAccepted: number
  supplierLotNo?: string | null; expiryDate?: Date | null; storageLocation?: string | null
  bars?: number; barLengthMm?: number
}) => {
  if (l.bars && !/^(kg|kgs)$/i.test(l.unit.trim())) throw new AppError('Bars can only be received for a material kept in kg', 400)
  const lotNo = nextLotNo(l.qtyAccepted)
  const balanceAfter = (await getRunningBalance(tx, l.materialId)) + l.qtyAccepted
  const [lot] = await tx
    .insert(materialLots)
    .values({
      lotNo,
      materialId: l.materialId,
      grId: grnId,
      qtyReceived: String(l.qtyReceived),
      qtyAvailable: String(l.qtyAccepted),
      unit: l.unit,
      supplierLotNo: l.supplierLotNo,
      expiryDate: l.expiryDate,
      storageLocation: l.storageLocation,
      status: 'AVAILABLE',
      ...(l.bars && l.barLengthMm ? { barLengthMm: String(l.barLengthMm), barsReceived: l.bars, barsAvailable: l.bars } : {}),
    })
    .returning({ id: materialLots.id })
  await tx.insert(stockLedger).values({
    materialId: l.materialId,
    lotId: lot.id,
    txnType: 'RECEIPT',
    qty: String(l.qtyAccepted),
    referenceId: grnId,
    referenceType: 'GRN',
    txnDate: new Date(),
    balanceAfter: String(balanceAfter),
    createdBy,
  })
  return lot.id
}

/** Midnight of that day / of the day after (the "to" date includes the whole day) */
const dayStart = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
const dayAfter = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1))
/** A receipt with a line for this customer's item and / or whose part code, item, material, drawing or lot matches */
const linesMatch = (customerId?: string, part?: string) => {
  const like = part ? `%${part.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null
  return sql`exists (select 1 from gr_items gi
    left join po_items pi on pi.id = gi.po_item_id
    left join items i on i.id = gi.item_id
    left join materials m on m.id = coalesce(gi.material_id, pi.material_id)
    where gi.gr_id = ${goodsReceipts.id}
    ${customerId ? sql`and i.customer_id = ${customerId}` : sql``}
    ${like ? sql`and (i.customer_part_no ilike ${like} or i.code ilike ${like} or i.name ilike ${like} or i.drawing_no ilike ${like}
      or m.code ilike ${like} or m.name ilike ${like} or pi.description ilike ${like}
      or (select lot_no from material_lots where id = gi.lot_id) ilike ${like}
      or (select lot_no from item_lots where id = gi.lot_id) ilike ${like})` : sql``})`
}

export const grnController = {
  /**
   * POST /receive-direct — books a GRN on the vendor's challan with no PO. Same stock effect as a PO receipt
   * (one lot + ledger entry per accepted line); there is no PO line to update and no price on the receipt.
   */
  receiveDirect: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as ReceiveDirectInput
      const createdBy = req.user!.userId

      const [vendor] = await db.select({ id: vendors.id, isActive: vendors.isActive }).from(vendors).where(eq(vendors.id, data.vendorId)).limit(1)
      if (!vendor) throw new AppError('Vendor not found', 404)
      if (!vendor.isActive) throw new AppError('Vendor is inactive', 400)

      const matIds = data.items.map(i => i.materialId).filter((x): x is string => !!x)
      const itemIds = data.items.map(i => i.itemId).filter((x): x is string => !!x)
      const mats = matIds.length ? await db
        .select({ id: materials.id, unit: materials.unit, isActive: materials.isActive, name: materials.name })
        .from(materials)
        .where(inArray(materials.id, matIds)) : []
      const its = itemIds.length ? await db
        .select({ id: items.id, isActive: items.isActive, code: items.code })
        .from(items).where(inArray(items.id, itemIds)) : []
      const matById = new Map(mats.map(m => [m.id, m]))
      for (const l of data.items) {
        if (l.itemId) {
          const it = its.find(x => x.id === l.itemId)
          if (!it) throw new AppError('Item not found', 404)
          if (!it.isActive) throw new AppError(`${it.code} is inactive`, 400)
          assertWholeQty('pcs', l.qtyReceived, 'Received quantity')
          assertWholeQty('pcs', l.qtyAccepted, 'Accepted quantity')
          assertWholeQty('pcs', l.qtyRejected, 'Rejected quantity')
          continue
        }
        const m = matById.get(l.materialId!)
        if (!m) throw new AppError('Material not found', 404)
        if (!m.isActive) throw new AppError(`${m.name} is inactive`, 400)
        assertWholeQty(m.unit, l.qtyReceived, 'Received quantity')
        assertWholeQty(m.unit, l.qtyAccepted, 'Accepted quantity')
        assertWholeQty(m.unit, l.qtyRejected, 'Rejected quantity')
      }

      // Friendly message before the unique index (vendor + challan, case-insensitive) would answer with a bare 409
      const [dup] = await db
        .select({ grnNo: goodsReceipts.grnNo })
        .from(goodsReceipts)
        .where(and(
          eq(goodsReceipts.source, 'DIRECT'),
          eq(goodsReceipts.vendorId, data.vendorId),
          sql`lower(${goodsReceipts.challanNo}) = lower(${data.challanNo})`,
        ))
        .limit(1)
      if (dup) throw new AppError(`Challan ${data.challanNo} is already booked from this vendor as ${dup.grnNo}`, 409)

      const grnNo = await generateNumber('GRN')
      const result = await db.transaction(async (tx) => {
        const [grn] = await tx
          .insert(goodsReceipts)
          .values({
            grnNo,
            source: 'DIRECT',
            poId: null,
            vendorId: data.vendorId,
            receivedDate: new Date(),
            vehicleNo: data.vehicleNo,
            transportName: data.transportName, transporter: data.transporter, loadingName: data.loadingName, arrivalTime: data.arrivalTime,
            challanNo: data.challanNo,
            challanDate: data.challanDate,
            notes: data.notes,
            createdBy,
          })
          .returning({ id: goodsReceipts.id, grnNo: goodsReceipts.grnNo })

        const nextLotNo = await grnLotNumbers(tx, data.vendorId, data.challanNo)
        const toItemStock = itemStockForGrn(tx, {
          grnNo: grn.grnNo, vendorId: data.vendorId, vehicleNo: data.vehicleNo, challanNo: data.challanNo,
          note: `${grn.grnNo} without PO · vendor challan ${data.challanNo}`, userId: createdBy, nextLotNo,
        })
        for (const l of data.items) {
          if (l.itemId) {
            const lotId = await toItemStock({ ...l, itemId: l.itemId })
            await tx.insert(grItems).values({
              grId: grn.id, poItemId: null, materialId: null, itemId: l.itemId, unit: 'pcs',
              qtyReceived: String(l.qtyReceived), qtyAccepted: String(l.qtyAccepted), qtyRejected: String(l.qtyRejected),
              rejectionReason: l.rejectionReason, lotId,
            })
            continue
          }
          const unit = matById.get(l.materialId!)!.unit
          const lotId = l.qtyAccepted > 0
            ? await bookLot(tx, grn.id, createdBy, nextLotNo, { ...l, materialId: l.materialId!, unit })
            : null
          await tx.insert(grItems).values({
            grId: grn.id,
            poItemId: null,
            materialId: l.materialId,
            unit,
            qtyReceived: String(l.qtyReceived),
            qtyAccepted: String(l.qtyAccepted),
            qtyRejected: String(l.qtyRejected),
            rejectionReason: l.rejectionReason,
            lotId,
          })
        }
        return grn
      })
      success(res, result, 'GRN created', 201)
    } catch (err) { next(err) }
  },

  /** POST /purchase-orders/:id/receive — books a GRN against the PO (lots + stock ledger in one transaction). */
  receive: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const poId = req.params.id
      const receiveData = req.body as ReceivePoInput
      const createdBy = req.user!.userId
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
        .select({
          id: poItems.id, poId: poItems.poId, materialId: poItems.materialId, materialUnit: materials.unit,
          itemId: poItems.itemId, itemUnit: items.unit, itemCode: items.code,
        })
        .from(poItems)
        .leftJoin(materials, eq(poItems.materialId, materials.id))
        .leftJoin(items, eq(poItems.itemId, items.id))
        .where(inArray(poItems.id, lines.map(l => l.poItemId)))
      const poLineById = new Map(poLines.map(l => [l.id, l]))
      const foreign = lines.find(l => poLineById.get(l.poItemId)?.poId !== poId)
      if (foreign) throw new AppError('Receipt line does not belong to this purchase order', 400)
      for (const l of lines) {
        const line = poLineById.get(l.poItemId)
        const unit = line?.materialUnit ?? (line?.itemId ? line.itemUnit ?? 'pcs' : undefined)
        assertWholeQty(unit, l.qtyReceived, 'Received quantity')
        assertWholeQty(unit, l.qtyAccepted, 'Accepted quantity')
        assertWholeQty(unit, l.qtyRejected, 'Rejected quantity')
      }

      const grnNo = await generateNumber('GRN')
      const [poRef] = await db.select({ poNo: purchaseOrders.poNo }).from(purchaseOrders).where(eq(purchaseOrders.id, poId)).limit(1)

      const result = await db.transaction(async (tx) => {
        // More than is pending on a line: within the company's tolerance it is fine; above it only with approval
        const tolerance = await overReceiptTolerance(tx)
        const locked = await linesForReceipt(tx, poId, lines.map(l => l.poItemId))
        const excessById = new Map<string, number>()
        const over: string[] = []
        for (const l of lines) {
          const pl = locked.find(x => x.id === l.poItemId)
          if (!pl) continue
          const pending = pendingOf(pl)
          const e = excessOf(l.qtyReceived, pending, Number(pl.qty), tolerance)
          excessById.set(l.poItemId, e.excess)
          if (e.overTolerance) over.push(`${poLineById.get(l.poItemId)?.itemCode ?? 'a line'}: ${l.qtyReceived} received, ${pending} pending${e.allowed ? ` (+${e.allowed} allowed)` : ''}`)
        }
        // ACCEPT (or the older acceptExcess flag) keeps the PO and records the extra; AMEND raises the PO to what came
        const excessMode = receiveData.excess ?? (receiveData.acceptExcess ? 'ACCEPT' : undefined)
        const approver = mayAcceptExcess(req.user?.role)
        if (over.length && !(excessMode && approver)) {
          throw new AppError(
            `More than ordered — ${over.join('; ')}. Receive only the pending quantity, or ${excessMode ? 'ask someone who approves purchases to accept the extra or increase the PO' : 'choose "Increase the PO" or "Keep as extra" (needs purchase approval)'}.`,
            422,
          )
        }
        if (receiveData.closeRest && !approver) throw new AppError('Closing the rest of a PO needs purchase approval — ask someone who approves purchases', 403)

        const [grn] = await tx
          .insert(goodsReceipts)
          .values({
            grnNo,
            poId,
            vendorId: po.vendorId,
            receivedDate: new Date(),
            vehicleNo: receiveData.vehicleNo,
            transportName: receiveData.transportName, transporter: receiveData.transporter, loadingName: receiveData.loadingName, arrivalTime: receiveData.arrivalTime,
            challanNo: receiveData.challanNo,
            challanDate: receiveData.challanDate ?? null,
            notes: receiveData.notes,
            createdBy,
          })
          .returning({ id: goodsReceipts.id, grnNo: goodsReceipts.grnNo })

        // AMEND: the PO line is raised by the extra (an amendment with this receipt as the reason), so nothing is extra
        const amend = excessMode === 'AMEND' ? [...excessById].filter(([, e]) => e > 0) : []
        if (amend.length) await raisePoForExcess(tx, poId, amend, grn.grnNo, createdBy)
        if (amend.length) for (const [id] of amend) excessById.set(id, 0)

        const nextLotNo = await grnLotNumbers(tx, po.vendorId, receiveData.challanNo)
        const toItemStock = itemStockForGrn(tx, {
          bought: true, grnNo: grn.grnNo, vendorId: po.vendorId, vehicleNo: receiveData.vehicleNo, challanNo: receiveData.challanNo, nextLotNo,
          note: `${grn.grnNo} against ${poRef?.poNo ?? 'PO'}${receiveData.challanNo ? ` · vendor challan ${receiveData.challanNo}` : ''}`, userId: createdBy,
        })

        for (const item of lines) {
          const poLine = poLineById.get(item.poItemId)!
          const qtyReceived = String(item.qtyReceived)
          const qtyAccepted = String(item.qtyAccepted)

          let lotId: string | null = null
          if (poLine.materialId && item.qtyAccepted > 0) {
            lotId = await bookLot(tx, grn.id, createdBy, nextLotNo, { ...item, materialId: poLine.materialId, unit: poLine.materialUnit ?? 'pcs' })
          } else if (poLine.itemId) {
            lotId = await toItemStock({ ...item, itemId: poLine.itemId })
          }

          await tx.insert(grItems).values({
            grId: grn.id,
            poItemId: item.poItemId,
            materialId: poLine.materialId,
            itemId: poLine.itemId,
            unit: poLine.materialUnit ?? (poLine.itemId ? poLine.itemUnit ?? 'pcs' : null),
            qtyReceived,
            qtyAccepted,
            qtyRejected: String(item.qtyRejected),
            rejectionReason: item.rejectionReason,
            qtyExcess: String(excessById.get(item.poItemId) ?? 0),
            lotId,
          })

          await tx
            .update(poItems)
            .set({ qtyReceived: sql`${poItems.qtyReceived} + ${qtyReceived}` })
            .where(eq(poItems.id, item.poItemId))
        }

        // Less came and the rest will not come: those lines are closed short with the reason
        let closedShort = 0
        if (receiveData.closeRest) closedShort = await closeLinesShort(tx, poId, receiveData.closeRest.poItemIds, receiveData.closeRest.reason)

        // PARTIAL while anything is pending, RECEIVED (or CLOSED when lines were closed short) when nothing is
        const status = await refreshPoStatus(tx, poId)

        return { ...grn, status, amended: amend.length > 0, closedShort }
      })
      success(res, result, 'GRN created', 201)
    } catch (err) { next(err) }
  },

  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(goodsReceipts, ['id', 'grnNo', 'source', 'poId', 'receivedDate', 'vehicleNo', 'challanNo', 'challanDate', 'notes', 'createdAt']), goodsReceipts.id)
      const params = req.query as unknown as GrnListQuery
      const { page, pageSize, offset } = pageOf(params)
      const where = tq.whereWith(whereOf([
        params.vendorId ? eq(goodsReceipts.vendorId, params.vendorId) : undefined,
        params.poId ? eq(goodsReceipts.poId, params.poId) : undefined,
        params.source ? eq(goodsReceipts.source, params.source) : undefined,
        params.from ? sql`${goodsReceipts.receivedDate} >= ${dayStart(params.from).toISOString()}` : undefined,
        params.to ? sql`${goodsReceipts.receivedDate} < ${dayAfter(params.to).toISOString()}` : undefined,
        params.customerId || params.part ? linesMatch(params.customerId, params.part) : undefined,
      ]))

      const grnList = await db
        .select({
          id: goodsReceipts.id,
          grnNo: goodsReceipts.grnNo,
          source: goodsReceipts.source,
          poId: goodsReceipts.poId,
          receivedDate: goodsReceipts.receivedDate,
          vehicleNo: goodsReceipts.vehicleNo,
          challanNo: goodsReceipts.challanNo,
          challanDate: goodsReceipts.challanDate,
          notes: goodsReceipts.notes,
          createdAt: goodsReceipts.createdAt,
          vendorName: vendors.name,
          vendorCode: vendors.code,
          poNo: purchaseOrders.poNo,
          poType: purchaseOrders.poType,
          // What came, for the list: customer part code (else our code) of each line
          parts: sql<string | null>`(select string_agg(distinct coalesce(nullif(trim(i.customer_part_no), ''), i.code, m.code), ', ')
            from gr_items gi left join po_items pi on pi.id = gi.po_item_id
            left join items i on i.id = gi.item_id
            left join materials m on m.id = coalesce(gi.material_id, pi.material_id)
            where gi.gr_id = ${goodsReceipts.id})`,
          totalQty: sql<string | null>`(select sum(gi.qty_received) from gr_items gi where gi.gr_id = ${goodsReceipts.id})`,
        })
        .from(goodsReceipts)
        .leftJoin(vendors, eq(goodsReceipts.vendorId, vendors.id))
        .leftJoin(purchaseOrders, eq(goodsReceipts.poId, purchaseOrders.id))
        .where(where)
        .orderBy(...tq.orderBy(desc(goodsReceipts.createdAt)))
        .limit(pageSize)
        .offset(offset)

      const [{ total }] = await db.select({ total: count() }).from(goodsReceipts).where(where)

      const items = grnList.map(({ vendorName, vendorCode, poNo, poType, ...g }) => ({
        ...g,
        vendor: vendorName ? { name: vendorName, code: vendorCode } : null,
        po: poNo ? { poNo, poType } : null,
      }))
      paginated(res, items, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [grn] = await db
        .select({
          id: goodsReceipts.id,
          grnNo: goodsReceipts.grnNo,
          source: goodsReceipts.source,
          poId: goodsReceipts.poId,
          receivedDate: goodsReceipts.receivedDate,
          vehicleNo: goodsReceipts.vehicleNo,
          challanNo: goodsReceipts.challanNo,
          challanDate: goodsReceipts.challanDate,
          notes: goodsReceipts.notes,
          createdAt: goodsReceipts.createdAt,
          vendorName: vendors.name,
          vendorCode: vendors.code,
          vendorGstNumber: vendors.gstNumber,
          vendorAddress: sql<string | null>`nullif(concat_ws(' · ', ${vendors.address}, nullif(concat_ws(', ', ${vendors.city}, ${vendors.state}), ''), ${vendors.pincode}), '')`,
          vendorPhone: vendors.phone,
          transportName: goodsReceipts.transportName, transporter: goodsReceipts.transporter,
          loadingName: goodsReceipts.loadingName, arrivalTime: goodsReceipts.arrivalTime,
          poNo: purchaseOrders.poNo,
          poType: purchaseOrders.poType,
          poDate: purchaseOrders.poDate,
        })
        .from(goodsReceipts)
        .leftJoin(vendors, eq(goodsReceipts.vendorId, vendors.id))
        .leftJoin(purchaseOrders, eq(goodsReceipts.poId, purchaseOrders.id))
        .where(eq(goodsReceipts.id, id))
        .limit(1)
      if (!grn) throw new AppError('GRN not found', 404)

      // The PO's rate and GST on a PO line (the printed receipt values what was accepted); the lot it made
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
          materialName: sql<string | null>`coalesce(${materials.name}, ${items.name})`,
          materialCode: sql<string | null>`coalesce(${materials.code}, ${items.code})`,
          materialUnit: sql<string | null>`coalesce(${materials.unit}, ${items.unit})`,
          itemId: grItems.itemId,
          drawingNo: items.drawingNo,
          // The customer's own part code of a bought item (printed first on the receipt line)
          customerPartNo: items.customerPartNo,
          // What it is made of: the item's material spec, or the raw material's own name
          materialSpec: sql<string | null>`coalesce(${items.materialSpec}, ${materials.name})`,
          hsnCode: items.hsnCode,
          unitPrice: poItems.unitPrice,
          taxPct: poItems.taxPct,
          lotNo: sql<string | null>`coalesce((select lot_no from material_lots where id = ${grItems.lotId}), (select lot_no from item_lots where id = ${grItems.lotId}))`,
        })
        .from(grItems)
        .leftJoin(poItems, eq(grItems.poItemId, poItems.id))
        // A direct line names its material itself; a PO line gets it through the PO; an item line names its item
        .leftJoin(materials, eq(materials.id, sql`coalesce(${grItems.materialId}, ${poItems.materialId})`))
        .leftJoin(items, eq(items.id, grItems.itemId))
        .where(eq(grItems.grId, id))

      const { vendorName, vendorCode, vendorGstNumber, vendorAddress, vendorPhone, poNo, poType, poDate, ...header } = grn
      // Our company for the printed receipt; across states the PO's GST is IGST, else CGST + SGST
      const company = await companyDetails()
      success(res, {
        ...header,
        company,
        interState: isInterState(company.gstNumber, vendorGstNumber ?? null),
        vendor: vendorName ? { name: vendorName, code: vendorCode, gstNumber: vendorGstNumber, address: vendorAddress, phone: vendorPhone } : null,
        po: poNo ? { poNo, poType, poDate } : null,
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
      })
    } catch (err) { next(err) }
  },
}
