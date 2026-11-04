import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, count, desc } from 'drizzle-orm'
import { db } from '@/config/database'
import { materialLots, stockLedger, materialIssues, materials, jobCards, workOrders } from '@/db/schema'
import { assertWholeQty } from '@/utils/units'
import { AppError } from '@/middleware/errorHandler'
import { success, paginated } from '@/utils/response'
import type { IssueListQuery, IssueMaterialInput, ReturnMaterialInput } from '../stores.validation'
import { round3, pageOf, whereOf, availableBalance, statusAfterQtyChange } from '../stores.helpers'
import { issueStock } from '../issueStock'
import { assignPiecesToJobCard } from '../stockBooking'

// Material issuance and returns. Visibility: quantities only — nothing to redact per role.

export const issueController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(materialIssues, ['id', 'issueNo', 'jobCardId', 'materialId', 'qtyIssued', 'issuedAt']), materialIssues.id)
      const params = req.query as unknown as IssueListQuery
      const { page, pageSize, offset } = pageOf(params)
      const where = tq.whereWith(whereOf([
        params.jobCardId ? eq(materialIssues.jobCardId, params.jobCardId) : undefined,
        params.woId ? eq(materialIssues.woId, params.woId) : undefined,
      ]))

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
          woNo: workOrders.woNo,
        })
        .from(materialIssues)
        .leftJoin(materials, eq(materialIssues.materialId, materials.id))
        .leftJoin(materialLots, eq(materialIssues.materialLotId, materialLots.id))
        .leftJoin(jobCards, eq(materialIssues.jobCardId, jobCards.id))
        .leftJoin(workOrders, eq(materialIssues.woId, workOrders.id))
        .where(where)
        .orderBy(...tq.orderBy(desc(materialIssues.issuedAt)))
        .limit(pageSize)
        .offset(offset)

      const [{ total }] = await db.select({ total: count() }).from(materialIssues).where(where)
      paginated(res, issues, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data: IssueMaterialInput & { issuedBy: string } = { ...req.body, issuedBy: req.user!.userId }
      if (data.jobCardId) {
        // Verify job card exists and is in an issuable state
        const [jc] = await db.select({ id: jobCards.id, status: jobCards.status }).from(jobCards).where(eq(jobCards.id, data.jobCardId)).limit(1)
        if (!jc) throw new AppError('Job card not found', 404)
        if (jc.status === 'COMPLETED') throw new AppError(`Cannot issue material to a ${jc.status} job card`, 400)
      } else {
        const [wo] = await db.select({ woNo: workOrders.woNo, status: workOrders.status }).from(workOrders).where(eq(workOrders.id, data.woId!)).limit(1)
        if (!wo) throw new AppError('Work order not found', 404)
        if (['CLOSED', 'CANCELLED', 'COMPLETED'].includes(wo.status)) throw new AppError(`${wo.woNo} is ${wo.status}: material cannot be issued to it`, 400)
      }

      const issue = await db.transaction((tx) => issueStock(tx, {
        jobCardId: data.jobCardId, woId: data.woId, materialId: data.materialId, materialLotId: data.materialLotId, qty: data.qtyIssued, issuedBy: data.issuedBy,
      }))

      // Auto-generate pieces for this lot and assign qty to the job card (non-fatal)
      try {
        if (data.jobCardId) await assignPiecesToJobCard(issue.materialLotId, data.jobCardId, Math.floor(data.qtyIssued))
      } catch (err) {
        // best-effort — pieces will be generated on-demand when operator logs
        console.error(`[Stores] Could not assign pieces for issue ${issue.issueNo}:`, err)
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
