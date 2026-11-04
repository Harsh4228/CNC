// Take material out of stock for a job: one lot (the chosen one, or the oldest AVAILABLE lot that covers the
// quantity — FIFO), the lot balance goes down, a ledger ISSUE row and a material_issues row are written.
// Used by the direct issue (Stores → Issuance) and by issuing a shop-floor material request.
import { eq, and, asc, gte } from 'drizzle-orm'
import { materialLots, stockLedger, materialIssues } from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { assertWholeQty } from '@/utils/units'
import { AppError } from '@/middleware/errorHandler'
import type { Tx } from './stores.types'
import { round3, availableBalance } from './stores.helpers'

export interface IssueStockInput {
  /** One of the two: the job card, or the work order (bar issued before its job cards exist) */
  jobCardId?: string | null
  woId?: string | null
  materialId: string
  materialLotId?: string | null
  qty: number
  issuedBy: string
}

export async function issueStock(tx: Tx, data: IssueStockInput) {
  const lotWhere = data.materialLotId
    ? eq(materialLots.id, data.materialLotId)
    : and(
      eq(materialLots.materialId, data.materialId),
      eq(materialLots.status, 'AVAILABLE'),
      gte(materialLots.qtyAvailable, String(data.qty)),
    )
  const [lot] = await tx
    .select({ id: materialLots.id, lotNo: materialLots.lotNo, materialId: materialLots.materialId, status: materialLots.status, qtyAvailable: materialLots.qtyAvailable, unit: materialLots.unit })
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
  assertWholeQty(lot.unit, data.qty, 'Issue quantity')
  if (Number(lot.qtyAvailable) < data.qty) {
    throw new AppError(`Insufficient stock in lot ${lot.lotNo} (available: ${Number(lot.qtyAvailable)})`, 400)
  }

  const issueNo = await generateNumber('MATERIAL_ISSUE', tx)
  const [created] = await tx.insert(materialIssues).values({
    issueNo,
    jobCardId: data.jobCardId ?? null,
    woId: data.woId ?? null,
    materialLotId: lot.id,
    materialId: data.materialId,
    qtyIssued: String(data.qty),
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

  const newLotQty = round3(Number(lot.qtyAvailable) - data.qty)
  await tx
    .update(materialLots)
    .set({ qtyAvailable: String(newLotQty), status: newLotQty === 0 ? 'DEPLETED' : 'AVAILABLE' })
    .where(eq(materialLots.id, lot.id))

  await tx.insert(stockLedger).values({
    materialId: data.materialId,
    lotId: lot.id,
    txnType: 'ISSUE',
    qty: String(-data.qty),
    referenceId: data.jobCardId ?? data.woId,
    referenceType: data.jobCardId ? 'JOB_CARD' : 'WORK_ORDER',
    txnDate: new Date(),
    balanceAfter: await availableBalance(tx, data.materialId),
    createdBy: data.issuedBy,
  })

  return { ...created, lotNo: lot.lotNo }
}
