import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, or, ilike, count, desc } from 'drizzle-orm'
import { db } from '@/config/database'
import { materialLots, stockLedger, materials, goodsReceipts } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success, paginated } from '@/utils/response'
import { assertWholeQty } from '@/utils/units'
import type { LotListQuery } from '../stores.validation'
import type { LotStatus } from '../stores.types'
import { lotColumns, lotResult } from '../stores.types'
import { round3, pageOf, whereOf, isExpired, availableBalance, statusAfterQtyChange } from '../stores.helpers'

// Visibility: stores responses carry quantities only — no unit cost / stock valuation is selected,
// so there is nothing to redact per role.

export const lotController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(materialLots, ['id', 'lotNo', 'materialId', 'qtyReceived', 'qtyAvailable', 'unit', 'supplierLotNo', 'expiryDate', 'storageLocation', 'status']), materialLots.id)
      const params = req.query as unknown as LotListQuery
      const { page, pageSize, offset } = pageOf(params)
      const s = params.search ? `%${params.search}%` : undefined
      const where = tq.whereWith(whereOf([
        params.materialId ? eq(materialLots.materialId, params.materialId) : undefined,
        params.status ? eq(materialLots.status, params.status) : undefined,
        s ? or(ilike(materialLots.lotNo, s), ilike(materials.name, s), ilike(materials.code, s)) : undefined,
      ]))

      const lots = await db
        .select({ ...lotColumns, material: { code: materials.code, name: materials.name } })
        .from(materialLots)
        .leftJoin(materials, eq(materialLots.materialId, materials.id))
        .leftJoin(goodsReceipts, eq(materialLots.grId, goodsReceipts.id))
        .where(where)
        .orderBy(...tq.orderBy(desc(materialLots.createdAt)))
        .limit(pageSize)
        .offset(offset)

      const [{ total }] = await db
        .select({ total: count() })
        .from(materialLots)
        .leftJoin(materials, eq(materialLots.materialId, materials.id))
        .where(where)

      const now = new Date()
      paginated(res, lots.map(l => ({ ...l, isExpired: isExpired(l.expiryDate, now) })), Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [lot] = await db
        .select({ ...lotColumns, material: { id: materials.id, code: materials.code, name: materials.name, unit: materials.unit } })
        .from(materialLots)
        .leftJoin(materials, eq(materialLots.materialId, materials.id))
        .leftJoin(goodsReceipts, eq(materialLots.grId, goodsReceipts.id))
        .where(eq(materialLots.id, id))
        .limit(1)
      if (!lot) throw new AppError('Lot not found', 404)
      success(res, { ...lot, isExpired: isExpired(lot.expiryDate) })
    } catch (err) { next(err) }
  },

  updateStatus: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const status: LotStatus = req.body.status
      const [updated] = await db
        .update(materialLots)
        .set({ status })
        .where(eq(materialLots.id, id))
        .returning(lotResult)
      if (!updated) throw new AppError('Lot not found', 404)
      success(res, updated, 'Lot status updated')
    } catch (err) { next(err) }
  },

  adjust: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const lotId = req.params.id
      const qty: number = req.body.qty
      const notes: string = req.body.notes
      const createdBy = req.user!.userId
      const result = await db.transaction(async (tx) => {
        const [lot] = await tx
          .select({ id: materialLots.id, materialId: materialLots.materialId, qtyAvailable: materialLots.qtyAvailable, unit: materialLots.unit })
          .from(materialLots)
          .where(eq(materialLots.id, lotId))
          .for('update')
          .limit(1)
        if (!lot) throw new AppError('Lot not found', 404)
        assertWholeQty(lot.unit, qty, 'Adjustment')

        const newQty = round3(Number(lot.qtyAvailable) + qty)
        if (newQty < 0) throw new AppError('Insufficient stock for adjustment', 400)

        await tx.update(materialLots).set({ qtyAvailable: String(newQty) }).where(eq(materialLots.id, lotId))
        await tx.update(materialLots).set({ status: statusAfterQtyChange }).where(eq(materialLots.id, lotId))

        await tx.insert(stockLedger).values({
          materialId: lot.materialId,
          lotId,
          txnType: 'ADJUSTMENT',
          qty: String(qty),
          referenceType: 'MANUAL',
          txnDate: new Date(),
          balanceAfter: await availableBalance(tx, lot.materialId),
          notes,
          createdBy,
        })

        return { lotId, adjustedBy: qty, newBalance: newQty }
      })
      success(res, result, 'Stock adjusted')
    } catch (err) { next(err) }
  },
}
