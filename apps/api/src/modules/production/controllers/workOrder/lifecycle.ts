// Batches: release, cancel, hold, job cards, time analysis.
import { versionsForSteps } from '@/modules/engineering/ncProgramVersions'
import { releasedInstructionsForSteps } from '@/modules/engineering/workInstructions'
import { controlDocRequired, controlDocMessage, stepsWithoutControlDoc } from '@/modules/engineering/controlDocuments'
import { Request, Response, NextFunction } from 'express'
import { eq, and, asc, notInArray, isNull, sql } from 'drizzle-orm'
import { returnBatchStockTx } from '@/modules/stores/batchStock'
import { db } from '@/config/database'
import { workOrders, jobCards, itemRoutings, routingOperations, operations, productionLots, productionPieces, lotTasks, jobTimeLogs, materialIssues } from '@/db/schema'
import { generateNumber, nextBatchNumber, partCodeOf } from '@/utils/numberSequence'
import { generateJobCardQR } from '@/utils/qrcode'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { canSeeCosts } from '@/utils/visibility'
import { emitToRoom } from '@/sockets'
import { assertItemsReleased } from '@/modules/master/itemRelease'
import { issuedQtyForWo } from '@/modules/stores/itemStockLedger'
import { workOrderMaterial } from '@/modules/stores/workOrderMaterial'
import { syncSalesOrderStatus } from '@/modules/sales/salesOrderStatus'
import { closeOpenDowntime } from '@/modules/shopfloor/shopfloorOps'
import { workOrderTimeAnalysis } from '@/modules/shopfloor/pieceTracking'
import { TERMINAL_TASK } from '../../taskRules'
import { MAX_LOT_PIECES, announce, lockWorkOrder, closeTaskActivity, refreshMachine, recomputeWorkOrder, createLotTasks, type TaskOp } from '../../taskEngine'
import { jcProgress, where } from '../../production.helpers'
import { CLOSED_WO, renumberBatch, stepKind } from './shared'
import { readHandlers } from './reads'
import { editHandlers } from './edit'

/** Cancel inside a transaction: open tasks cancelled (timers, downtime end, machines freed), batch CANCELLED */
export const cancelWorkOrderTx = async (tx: Parameters<Parameters<typeof db.transaction>[0]>[0], woId: string, reason?: string | null) => {
    const wo = await lockWorkOrder(tx, woId)
    if (CLOSED_WO.includes(wo.status)) throw new AppError(`Cannot cancel a batch in ${wo.status} status`, 400)
    const now = new Date()
    const cancelled = await tx.update(lotTasks).set({ status: 'CANCELLED', updatedAt: now })
      .where(and(eq(lotTasks.woId, woId), notInArray(lotTasks.status, TERMINAL_TASK)))
      .returning({ id: lotTasks.id, jobCardId: lotTasks.jobCardId, machineId: lotTasks.machineId })
    for (const t of cancelled) {
      await closeTaskActivity(tx, t.id, 'STOP', now)
      if (t.machineId) await closeOpenDowntime(t.jobCardId, tx, t.machineId)
    }
    const [row] = await tx.update(workOrders)
      .set({ status: 'CANCELLED', notes: reason ? `${wo.notes ?? ''}\nCancelled: ${reason}`.trim() : wo.notes })
      .where(eq(workOrders.id, woId))
      .returning({ id: workOrders.id, woNo: workOrders.woNo, status: workOrders.status })
    for (const m of new Set(cancelled.map(t => t.machineId))) await refreshMachine(tx, m)
    if (cancelled.length) await recomputeWorkOrder(tx, woId)
    return { ...row, cancelledTasks: cancelled.length }
}

/**
 * Cancel a batch (Production → Cancel, or the Batches page): refused while pieces are in finished goods / dispatched or
 * out at a vendor on an open job-work challan; otherwise the work order is cancelled and every piece it took goes
 * back to the lot it came from.
 */
export const cancelBatchTx = async (tx: Parameters<Parameters<typeof db.transaction>[0]>[0], woId: string, reason: string | null | undefined, userId: string | null) => {
  const [wo] = await tx.select({ id: workOrders.id, woNo: workOrders.woNo, status: workOrders.status }).from(workOrders).where(eq(workOrders.id, woId)).limit(1)
  if (!wo) throw new AppError('Batch not found', 404)
  const [fg] = await tx.execute(sql`select coalesce(sum(qty), 0)::float as q from finished_goods where wo_id = ${woId}`) as unknown as { q: number }[]
  if (Number(fg?.q ?? 0) > 0) throw new AppError(`${wo.woNo}: ${Number(fg.q)} pieces are already in finished goods / dispatched — dispatch or return them; the batch cannot be cancelled`, 409)
  const [jw] = await tx.execute(sql`select count(*)::int as n from job_work_challans where wo_id = ${woId} and status = 'OPEN'`) as unknown as { n: number }[]
  if (Number(jw?.n ?? 0) > 0) throw new AppError(`${wo.woNo}: pieces are out at a vendor on an open job-work challan — receive them back first`, 409)
  const row = wo.status === 'CANCELLED' ? { id: wo.id, woNo: wo.woNo, status: wo.status, cancelledTasks: 0 } : await cancelWorkOrderTx(tx, woId, reason)
  const returned = await returnBatchStockTx(tx, wo, `Batch ${wo.woNo} cancelled, back to the lot${reason ? `: ${reason}` : ''}`, userId)
  return { ...row, returned }
}

const lifecycleHandlers = {
  /**
   * Release (PLANNED → RELEASED): the operations (job cards) of the active approved routing, 1 lot = the whole
   * quantity with its pieces, and per operation 1 task holding every piece. One transaction, batch locked.
   */
  release: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const woId = req.params.id
      const userId: string | null = req.user?.userId ?? null
      // Company rule: every machining step needs a released NC program or work instruction (engineering/controlDocuments)
      const needsControlDoc = await controlDocRequired()
      const result = await db.transaction(async (tx) => {
        const wo = await lockWorkOrder(tx, woId)
        if (wo.status !== 'PLANNED') throw new AppError(`Batch ${wo.woNo} is ${wo.status} — only a PLANNED batch can be released`, 400)
        await assertItemsReleased([wo.itemId], 'release the batch')
        // What it is made from must be issued before it can start: the bar of an item that starts from bar,
        // otherwise the incoming item (from the vendor or the customer)
        const bar = await workOrderMaterial(tx, wo.id)
        if (bar.startFrom === 'BAR') {
          if (!bar.material || bar.needed === null) {
            throw new AppError(`${bar.itemCode} starts from bar: set its raw material and input weight first (Item → Details)`, 422)
          }
          if (bar.issued + 1e-9 < bar.needed) {
            throw new AppError(`Issue the bar to ${wo.woNo} before releasing it: ${bar.issued} of ${bar.needed} ${bar.material.unit} of ${bar.material.code} issued (Batch → Issued vs made)`, 422)
          }
        } else {
          const issued = await issuedQtyForWo(tx, wo.id)
          if (issued + 1e-9 < Number(wo.qty)) {
            throw new AppError(`Issue the item to ${wo.woNo} before releasing it: ${issued} of ${Number(wo.qty)} issued (Stores → Item Stock → Issue)`, 422)
          }
        }

        const qty = Number(wo.qty)
        if (!Number.isInteger(qty) || qty < 1) throw new AppError('The batch quantity must be a whole number of pieces to release it', 422)
        if (qty > MAX_LOT_PIECES) throw new AppError(`A batch released in one lot holds at most ${MAX_LOT_PIECES} pieces — split it into several batches`, 422)

        // ── Step 1: resolve job cards ─────────────────────────────────────────
        // If manager already created job cards at WO-creation time, reuse them.
        // Otherwise fall back to pulling from the item's approved routing (classic path).
        const existingJcs = await tx
          .select({
            id: jobCards.id, jcNo: jobCards.jcNo, sequence: jobCards.sequence, status: jobCards.status,
            isExternal: jobCards.isExternal, vendorId: jobCards.vendorId,
            routingOperationId: jobCards.routingOperationId, ncProgramVersionId: jobCards.ncProgramVersionId,
            workInstructionVersionId: jobCards.workInstructionVersionId, workType: jobCards.workType,
            operationType: operations.operationType,
            firstOffQty: routingOperations.firstOffQty,
            settingApprovalRequired: routingOperations.settingApprovalRequired,
          })
          .from(jobCards)
          .leftJoin(operations, eq(jobCards.operationId, operations.id))
          .leftJoin(routingOperations, eq(jobCards.routingOperationId, routingOperations.id))
          .where(eq(jobCards.woId, wo.id))
          .orderBy(asc(jobCards.sequence))

        const createdJobCards: { id: string; jcNo: string; sequence: number; status: string }[] = []
        const ops: TaskOp[] = []

        if (existingJcs.length > 0) {
          // Manager already defined the operations at creation — use them as-is. The NC version each routing step
          // runs is fixed now, at release (a draft sent for prove-out before the released one), as on the classic path.
          const stepIds = existingJcs.flatMap(j => (j.routingOperationId ? [j.routingOperationId] : []))
          const stepPrograms = await versionsForSteps(tx, stepIds)
          const stepInstructions = await releasedInstructionsForSteps(tx, stepIds)
          if (needsControlDoc) {
            const missing = stepsWithoutControlDoc(existingJcs.map(j => ({ id: j.routingOperationId, sequence: j.sequence, kind: j.workType ?? 'MACHINE' })), stepPrograms, stepInstructions)
            if (missing.length) throw new AppError(controlDocMessage(wo.woNo, missing), 422)
          }
          for (const jc of existingJcs) {
            const program = jc.routingOperationId ? stepPrograms.get(jc.routingOperationId) : undefined
            const instruction = jc.routingOperationId ? stepInstructions.get(jc.routingOperationId) : undefined
            if ((program && !jc.ncProgramVersionId) || (instruction && !jc.workInstructionVersionId)) {
              await tx.update(jobCards).set({
                ...(program && !jc.ncProgramVersionId ? { ncProgramVersionId: program.versionId } : {}),
                ...(instruction && !jc.workInstructionVersionId ? { workInstructionVersionId: instruction } : {}),
              }).where(eq(jobCards.id, jc.id))
            }
          }
          for (const jc of existingJcs) {
            createdJobCards.push({ id: jc.id, jcNo: jc.jcNo, sequence: jc.sequence, status: jc.status })
            ops.push({
              jobCardId: jc.id, sequence: jc.sequence,
              isExternal: jc.isExternal, vendorId: jc.vendorId,
              operationType: jc.operationType,
              firstOffQty: jc.firstOffQty, settingApprovalRequired: jc.settingApprovalRequired,
            })
          }
        } else {
          // Classic path: pull from the item's approved routing
          const [routing] = await tx
            .select({ id: itemRoutings.id, approvedAt: itemRoutings.approvedAt, needsReview: itemRoutings.needsReview })
            .from(itemRoutings)
            .where(and(eq(itemRoutings.itemId, wo.itemId), eq(itemRoutings.isActive, true)))
            .limit(1)
          if (!routing) throw new AppError('No active routing found for item — either add operations when creating the batch, or set up a routing in Engineering', 404)
          if (!routing.approvedAt) throw new AppError('The routing of this item is not approved yet', 422)
          if (routing.needsReview) throw new AppError('The routing must be reviewed first (the drawing changed)', 422)

          const steps = await tx
            .select({
              id: routingOperations.id, operationId: routingOperations.operationId, sequence: routingOperations.sequence,
              isExternal: routingOperations.isExternal, workType: routingOperations.workType, vendorId: routingOperations.vendorId, operationType: operations.operationType,
              firstOffQty: routingOperations.firstOffQty, settingApprovalRequired: routingOperations.settingApprovalRequired,
            })
            .from(routingOperations)
            .leftJoin(operations, eq(routingOperations.operationId, operations.id))
            .where(eq(routingOperations.routingId, routing.id))
            .orderBy(asc(routingOperations.sequence))
          if (!steps.length) throw new AppError('Active routing has no operations', 400)

          // The NC version each step runs (a draft sent for prove-out before the released one), kept on the job card
          const stepPrograms = await versionsForSteps(tx, steps.map(s => s.id))
          const stepInstructions = await releasedInstructionsForSteps(tx, steps.map(s => s.id))
          if (needsControlDoc) {
            const missing = stepsWithoutControlDoc(steps.map(s => ({ id: s.id, sequence: s.sequence, kind: stepKind(s) })), stepPrograms, stepInstructions)
            if (missing.length) throw new AppError(controlDocMessage(wo.woNo, missing), 422)
          }

          for (const step of steps) {
            const jcNo = await generateNumber('JOB_CARD', tx)
            const qrCode = await generateJobCardQR(jcNo)
            const ncProgramVersionId = stepPrograms.get(step.id)?.versionId ?? null
            const [jc] = await tx.insert(jobCards).values({
              jcNo, woId: wo.id, operationId: step.operationId, routingOperationId: step.id, sequence: step.sequence,
              plannedQty: wo.qty, status: 'PENDING', workType: stepKind(step), isExternal: stepKind(step) === 'OUTSIDE', vendorId: step.vendorId ?? null, qrCode,
              ncProgramVersionId, workInstructionVersionId: stepInstructions.get(step.id) ?? null,
            }).returning({ id: jobCards.id, jcNo: jobCards.jcNo, sequence: jobCards.sequence, status: jobCards.status })
            createdJobCards.push(jc)
            ops.push({ jobCardId: jc.id, sequence: step.sequence, workType: stepKind(step), isExternal: stepKind(step) === 'OUTSIDE', vendorId: step.vendorId ?? null, operationType: step.operationType, firstOffQty: step.firstOffQty, settingApprovalRequired: step.settingApprovalRequired })
          }
        }

        // 1 lot = the whole batch, pieces 1…qty, numbered with the batch no. A batch planned before batch numbers has none:
        // it gets one now, as its own number too, so batch, pieces and tasks never carry two different numbers
        const lotNo = wo.lotNo ?? await nextBatchNumber(tx, await partCodeOf(tx, wo.itemId), qty)
        if (wo.woNo !== lotNo || wo.lotNo !== lotNo) await renumberBatch(tx, wo.id, lotNo)
        // The bar's lot goes with the pieces: its heat number traces them (several lots: the first one issued)
        const [barLot] = await tx.select({ id: materialIssues.materialLotId }).from(materialIssues)
          .where(eq(materialIssues.woId, wo.id)).orderBy(asc(materialIssues.issuedAt)).limit(1)
        const [lot] = await tx.insert(productionLots).values({ lotNo, woId: wo.id, qty, materialLotId: barLot?.id ?? null, createdBy: userId })
          .returning({ id: productionLots.id, lotNo: productionLots.lotNo, qty: productionLots.qty })
        const pieceRows = Array.from({ length: qty }, (_, i) => ({
          lotId: lot.id, pieceNo: i + 1, serialNo: `${lotNo}-${String(i + 1).padStart(3, '0')}`,
        }))
        const pieceIds: string[] = []
        for (let i = 0; i < pieceRows.length; i += 500) {
          const inserted = await tx.insert(productionPieces).values(pieceRows.slice(i, i + 500)).returning({ id: productionPieces.id })
          pieceIds.push(...inserted.map(p => p.id))
        }

        const tasks = await createLotTasks(tx, wo.id, lot.id, pieceIds, ops)
        await tx.update(workOrders).set({ status: 'RELEASED' }).where(eq(workOrders.id, wo.id))
        const [woSo] = await tx.select({ soId: workOrders.soId }).from(workOrders).where(eq(workOrders.id, wo.id)).limit(1)
        await syncSalesOrderStatus(tx, woSo?.soId)

        return {
          workOrder: { id: wo.id, woNo: lotNo, status: 'RELEASED' as const },
          jobCards: createdJobCards,
          lot,
          tasks,
        }
      })
      emitToRoom('production', 'work-order-released', { woId, jcCount: result.jobCards.length })
      announce('tasks-changed', { woId })
      success(res, result, 'Batch released with its tasks')
    } catch (err) { next(err) }
  },

  /** Cancel: the open tasks are cancelled (running timers and downtime end, machines freed). */
  cancel: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const woId = req.params.id
      const reason: string | null | undefined = req.body.reason
      const updated = await db.transaction((tx) => cancelBatchTx(tx, woId, reason, req.user?.userId ?? null))
      emitToRoom('dashboard', 'wo-cancelled', { workOrderId: woId })
      announce('work-order-changed', { woId, status: 'CANCELLED' })
      success(res, updated, 'Batch cancelled')
    } catch (err) { next(err) }
  },

  hold: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const woId = req.params.id
      const updated = await db.transaction(async (tx) => {
        const wo = await lockWorkOrder(tx, woId)
        if (CLOSED_WO.includes(wo.status)) throw new AppError(`Cannot hold a batch in ${wo.status} status`, 400)
        if (wo.status === 'ON_HOLD') throw new AppError(`Batch ${wo.woNo} is already on hold`, 400)
        const [row] = await tx.update(workOrders).set({ status: 'ON_HOLD' }).where(eq(workOrders.id, woId))
          .returning({ id: workOrders.id, woNo: workOrders.woNo, status: workOrders.status })
        // Running timers stop with the hold (no time is booked while it lasts); task statuses stay as they are
        const timed = await tx.selectDistinct({ taskId: jobTimeLogs.taskId, machineId: lotTasks.machineId }).from(jobTimeLogs)
          .innerJoin(lotTasks, eq(jobTimeLogs.taskId, lotTasks.id))
          .where(and(eq(lotTasks.woId, woId), isNull(jobTimeLogs.endedAt)))
        const now = new Date()
        for (const t of timed) if (t.taskId) await closeTaskActivity(tx, t.taskId, 'HOLD', now)
        return { row, timed }
      })
      for (const t of updated.timed) {
        announce('task-activity', { taskId: t.taskId, woId, machineId: t.machineId, activity: null, pieceId: null, clientId: null })
      }
      announce('work-order-changed', { woId, status: updated.row.status })
      success(res, updated.row, 'Batch put on hold')
    } catch (err) { next(err) }
  },

  jobCards: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const woId = req.params.id
      const rows = await db
        .select({
          id: jobCards.id,
          jcNo: jobCards.jcNo,
          sequence: jobCards.sequence,
          status: jobCards.status,
          machineId: jobCards.machineId,
          operatorId: jobCards.operatorId,
          plannedQty: jobCards.plannedQty,
          goodQty: jobCards.goodQty,
          rejectQty: jobCards.rejectQty,
          startedAt: jobCards.startedAt,
          completedAt: jobCards.completedAt,
        })
        .from(jobCards)
        .where(eq(jobCards.woId, woId))
        .orderBy(asc(jobCards.sequence))
      success(res, rows.map(jc => ({ ...jc, ...jcProgress(jc) })))
    } catch (err) { next(err) }
  },

  // Actual time per operation vs plan (costs only for roles that may see them)
  timeAnalysis: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const analysis = await workOrderTimeAnalysis(req.params.id)
      if (!canSeeCosts(req.user?.role)) {
        analysis.operations = analysis.operations.map((o) => {
          const { ratePerHour: _r, actualCost: _a, actualCostPerPiece: _ap, plannedCostPerPiece: _pp, ...rest } = o as Record<string, unknown>
          return rest as typeof o
        })
      }
      success(res, analysis)
    } catch (err) { next(err) }
  },
}

/** Every handler of the routes, one object as before the split */
export const workOrderController = { ...readHandlers, ...editHandlers, ...lifecycleHandlers }
