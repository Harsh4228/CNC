import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, asc, gte } from 'drizzle-orm'
import { db } from '@/config/database'
import { materialLots, stockLedger, materialIssues, materials, jobCards } from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { assertWholeQty } from '@/utils/units'
import { AppError } from '@/middleware/errorHandler'
import { success, paginated } from '@/utils/response'
import type { IssueListQuery, IssueMaterialInput, ReturnMaterialInput } from '../stores.validation'
import { round3, pageOf, whereOf, availableBalance, statusAfterQtyChange } from '../stores.helpers'
import { assignPiecesToJobCard } from '../stockBooking'

// Material issuance and returns. Visibility: quantities only — nothing to redact per role.

export const issueController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const params = req.query as unknown as IssueListQuery
      const { page, pageSize, offset } = pageOf(params)
      const where = whereOf([params.jobCardId ? eq(materialIssues.jobCardId, params.jobCardId) : undefined])

      const issues = await db
        .select({
          id: materialIssues.id,
          issueNo: materialIssues.issueNo,
          jobCardId: materialIssues.jobCardId,
          materialId: materialIssues.materialId,
          qtyIssued: materialIssues.qtyIssued,
          issuedAt: materialIssues.issuedAt,
          material: { name: materials.name, code: materials.code, unit: materials.unit },
          lotNo: materialLots.lotNo,
          jcNo: jobCards.jcNo,
        })
        .from(materialIssues)
        .leftJoin(materials, eq(materialIssues.materialId, materials.id))
        .leftJoin(materialLots, eq(materialIssues.materialLotId, materialLots.id))
        .leftJoin(jobCards, eq(materialIssues.jobCardId, jobCards.id))
        .where(where)
        .orderBy(desc(materialIssues.issuedAt))
        .limit(pageSize)
        .offset(offset)

      const [{ total }] = await db.select({ total: count() }).from(materialIssues).where(where)
      paginated(res, issues, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data: IssueMaterialInput & { issuedBy: string } = { ...req.body, issuedBy: req.user!.userId }
      // Verify job card exists and is in an issuable state
      const [jc] = await db.select({ id: jobCards.id, status: jobCards.status }).from(jobCards).where(eq(jobCards.id, data.jobCardId)).limit(1)
      if (!jc) throw new AppError('Job card not found', 404)
      if (jc.status === 'COMPLETED') throw new AppError(`Cannot issue material to a ${jc.status} job card`, 400)

      const issueNo = await generateNumber('MATERIAL_ISSUE')

      const issue = await db.transaction(async (tx) => {
        // No lot chosen → oldest AVAILABLE lot of this material that can cover the quantity (FIFO)
        const lotWhere = data.materialLotId
          ? eq(materialLots.id, data.materialLotId)
          : and(
            eq(materialLots.materialId, data.materialId),
            eq(materialLots.status, 'AVAILABLE'),
            gte(materialLots.qtyAvailable, String(data.qtyIssued)),
          )
        const [lot] = await tx
          .select({ id: materialLots.id, materialId: materialLots.materialId, status: materialLots.status, qtyAvailable: materialLots.qtyAvailable, unit: materialLots.unit })
          .from(materialLots)
          .where(lotWhere)
          .orderBy(asc(materialLots.createdAt))
          .for('update')
          .limit(1)
        if (!lot) {
          throw new AppError(data.materialLotId ? 'Material lot not found' : 'No available lot has enough stock for this quantity', data.materialLotId ? 404 : 400)
        }
        if (lot.materialId !== data.materialId) throw new AppError('Selected lot does not belong to this material', 400)
        if (lot.status !== 'AVAILABLE') throw new AppError('Lot is not available for issuance', 400)
        assertWholeQty(lot.unit, data.qtyIssued, 'Issue quantity')
        if (Number(lot.qtyAvailable) < data.qtyIssued) {
          throw new AppError(`Insufficient stock in lot (available: ${Number(lot.qtyAvailable)})`, 400)
        }

        const [created] = await tx.insert(materialIssues).values({
          issueNo,
          jobCardId: data.jobCardId,
          materialLotId: lot.id,
          materialId: data.materialId,
          qtyIssued: String(data.qtyIssued),
          issuedBy: data.issuedBy,
        }).returning({
          id: materialIssues.id,
          issueNo: materialIssues.issueNo,
          jobCardId: materialIssues.jobCardId,
          materialLotId: materialIssues.materialLotId,
          materialId: materialIssues.materialId,
          qtyIssued: materialIssues.qtyIssued,
          issuedAt: materialIssues.issuedAt,
        })

        const newLotQty = round3(Number(lot.qtyAvailable) - data.qtyIssued)
        await tx
          .update(materialLots)
          .set({ qtyAvailable: String(newLotQty), status: newLotQty === 0 ? 'DEPLETED' : 'AVAILABLE' })
          .where(eq(materialLots.id, lot.id))

        await tx.insert(stockLedger).values({
          materialId: data.materialId,
          lotId: lot.id,
          txnType: 'ISSUE',
          qty: String(-data.qtyIssued),
          referenceId: data.jobCardId,
          referenceType: 'JOB_CARD',
          txnDate: new Date(),
          balanceAfter: await availableBalance(tx, data.materialId),
          createdBy: data.issuedBy,
        })

        return created
      })

      // Auto-generate pieces for this lot and assign qty to the job card (non-fatal)
      try {
        await assignPiecesToJobCard(issue.materialLotId, data.jobCardId, Math.floor(data.qtyIssued))
      } catch {
        // best-effort — pieces will be generated on-demand when operator logs
      }

      success(res, issue, 'Material issued', 201)
    } catch (err) { next(err) }
  },

  returnMaterial: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data: ReturnMaterialInput & { returnedBy: string } = { ...req.body, returnedBy: req.user!.userId }
      const result = await db.transaction(async (tx) => {
        const [lot] = await tx
          .select({ id: materialLots.id, materialId: materialLots.materialId, qtyAvailable: materialLots.qtyAvailable, unit: materialLots.unit })
          .from(materialLots)
          .where(eq(materialLots.id, data.materialLotId))
          .for('update')
          .limit(1)
        if (!lot) throw new AppError('Material lot not found', 404)
        if (lot.materialId !== data.materialId) throw new AppError('Selected lot does not belong to this material', 400)
        assertWholeQty(lot.unit, data.qtyReturned, 'Return quantity')

        const newLotQty = round3(Number(lot.qtyAvailable) + data.qtyReturned)
        await tx.update(materialLots).set({ qtyAvailable: String(newLotQty) }).where(eq(materialLots.id, lot.id))
        // A depleted lot becomes available again; quarantined / rejected lots keep their status
        await tx.update(materialLots).set({ status: statusAfterQtyChange }).where(eq(materialLots.id, lot.id))

        await tx.insert(stockLedger).values({
          materialId: data.materialId,
          lotId: lot.id,
          txnType: 'RETURN',
          qty: String(data.qtyReturned),
          referenceId: data.jobCardId ?? null,
          referenceType: data.jobCardId ? 'JOB_CARD' : 'MANUAL',
          txnDate: new Date(),
          balanceAfter: await availableBalance(tx, data.materialId),
          notes: data.notes,
          createdBy: data.returnedBy,
        })

        return { success: true, newBalance: newLotQty }
      })
      success(res, result, 'Material returned to stock')
    } catch (err) { next(err) }
  },

  listByJobCard: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const jobCardId = req.params.jobCardId
      success(res, await db
        .select({
          id: materialIssues.id,
          issueNo: materialIssues.issueNo,
          jobCardId: materialIssues.jobCardId,
          materialLotId: materialIssues.materialLotId,
          materialId: materialIssues.materialId,
          qtyIssued: materialIssues.qtyIssued,
          issuedAt: materialIssues.issuedAt,
          material: { name: materials.name, code: materials.code, unit: materials.unit },
          lotNo: materialLots.lotNo,
        })
        .from(materialIssues)
        .leftJoin(materials, eq(materialIssues.materialId, materials.id))
        .leftJoin(materialLots, eq(materialIssues.materialLotId, materialLots.id))
        .where(eq(materialIssues.jobCardId, jobCardId))
        .orderBy(desc(materialIssues.issuedAt)))
    } catch (err) { next(err) }
  },
}
