// Trial batch → setting approval: sending the first N pieces of a task creates the Setting Approval Report (F-QA-11)
// for it, filled from the routing step (tooling, linked drawing dimensions) with one observation column per trial
// piece; when quality approves the report the task's first-off gate opens (APPROVED) and every piece can be made.
// A rejected report sends the task back (REJECTED) with the reason.
//
// Called from the production task controller (send) and from the setting approval controller (decide).
import { and, eq, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  lotTasks, settingApprovals, settingMachineParams, settingProductParams, jobCards, workOrders, items, productionLots,
  firstPieceApprovals, pieceOperations, productionPieces,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { generateNumber } from '@/utils/numberSequence'
import { settingApprovalPrefill } from '@/modules/quality/settingApprovalPrefill'
import type { Db } from '@/modules/engineering/drawingLinks'
import { employeeOfUser, taskPieces, taskTrial, announce, recomputeWorkOrder } from './taskEngine'
import type { Task } from './taskEngine'

/** Observation columns on the report: one per trial piece, never fewer than the report form shows */
const MIN_OBS = 8

const padObservations = (n: number) => Array<number | null>(Math.max(MIN_OBS, n)).fill(null)

/**
 * The operator sends the trial pieces for setting approval. Creates the report (or refuses when the trial is not
 * ready), points the task at it and puts the task's first-off at REQUESTED.
 */
export const sendTrialForApproval = async (tx: Db, task: Task, operatorId: string | null) => {
  const rows = await taskPieces(tx, task)
  const trial = taskTrial(task, rows)
  if (trial.status === 'NOT_REQUIRED') throw new AppError(`${task.taskNo} has no trial batch — pieces can be made straight away`, 409)
  if (trial.status === 'APPROVED') throw new AppError(`The setting of ${task.taskNo} is already approved`, 409)
  if (trial.status === 'WAITING') throw new AppError(`The trial of ${task.taskNo} is already sent — waiting for the approval`, 409)
  if (!trial.canSend) {
    throw new AppError(`Make all ${trial.qty} first piece${trial.qty === 1 ? '' : 's'} first (${trial.made} of ${trial.qty} made), then send ${trial.qty === 1 ? 'it' : 'them'}`, 409)
  }

  // The report, filled from the routing step of this operation
  const [jc] = await tx.select({ routingOperationId: jobCards.routingOperationId, operationId: jobCards.operationId, jcNo: jobCards.jcNo })
    .from(jobCards).where(eq(jobCards.id, task.jobCardId)).limit(1)
  const [wo] = await tx.select({ itemId: workOrders.itemId, woNo: workOrders.woNo }).from(workOrders).where(eq(workOrders.id, task.woId)).limit(1)
  const [lot] = await tx.select({ lotNo: productionLots.lotNo }).from(productionLots).where(eq(productionLots.id, task.lotId)).limit(1)
  const [item] = wo ? await tx.select({ code: items.code, name: items.name, customerPartNo: items.customerPartNo, materialSpec: items.materialSpec })
    .from(items).where(eq(items.id, wo.itemId)).limit(1) : []

  let machineParams: { seqNo: number; tooling: string; rpm: string; feed: string; coolantRatio: string; checkPressure: string; remarks: string }[] = []
  let productParams: { seqNo: number; productCharacteristic: string; productSpecification: string; toleranceUpperMm: number | null; toleranceLowerMm: number | null; instrument: string; observations: (number | null)[] }[] = []
  if (jc?.routingOperationId) {
    // Prefill needs the step; a step without dimensions still gives a report to fill by hand
    try {
      const pre = await settingApprovalPrefill({ routingOperationId: jc.routingOperationId, jobCardId: task.jobCardId })
      machineParams = pre.machineParams
      productParams = pre.productParams
    } catch { /* report is created empty: the inspector fills it by hand */ }
  }

  const approvalNo = await generateNumber('SA', tx)
  const [sa] = await tx.insert(settingApprovals).values({
    approvalNo, jobCardId: task.jobCardId, itemId: wo?.itemId ?? null, routingOperationId: jc?.routingOperationId ?? null,
    itemCode: item?.code ?? null, itemName: item?.name ?? null, partNo: item?.customerPartNo ?? null, material: item?.materialSpec ?? null,
    lotNo: lot?.lotNo ?? null, machineId: task.machineId, operationId: jc?.operationId ?? null, operatorId,
    remarks: `First ${trial.qty} piece${trial.qty === 1 ? '' : 's'} of ${task.taskNo} (${wo?.woNo ?? ''}) — trial batch`,
    taskId: task.id, trialPieceIds: trial.pieceIds,
  }).returning({ id: settingApprovals.id })
  if (machineParams.length) await tx.insert(settingMachineParams).values(machineParams.map(p => ({ ...p, settingApprovalId: sa.id })))
  if (productParams.length) {
    await tx.insert(settingProductParams).values(productParams.map(p => ({
      settingApprovalId: sa.id, seqNo: p.seqNo, productCharacteristic: p.productCharacteristic, productSpecification: p.productSpecification,
      toleranceUpperMm: p.toleranceUpperMm == null ? null : String(p.toleranceUpperMm),
      toleranceLowerMm: p.toleranceLowerMm == null ? null : String(p.toleranceLowerMm),
      instrument: p.instrument, observations: p.observations.length >= trial.qty ? p.observations : padObservations(trial.qty),
    })))
  }

  const now = new Date()
  await tx.update(lotTasks).set({
    firstOffStatus: 'REQUESTED', firstOffPieceId: trial.pieceIds[0] ?? null, firstOffRequestedAt: now,
    firstOffBy: null, firstOffAt: null, firstOffNote: null, settingApprovalId: sa.id, updatedAt: now,
  }).where(eq(lotTasks.id, task.id))
  await recomputeWorkOrder(tx, task.woId)
  return { settingApprovalId: sa.id, approvalNo, trialPieceIds: trial.pieceIds, qty: trial.qty }
}

/**
 * A setting approval linked to a task was decided: quality approved → the task's gate opens; rejected → the task goes
 * back to REJECTED with the reason. Does nothing for a report that is not linked to a task, and ignores a decision that
 * is no longer the task's current report (an older, superseded one).
 */
export const applySettingDecision = async (
  tx: Db, settingApprovalId: string, decision: { approved: true } | { approved: false; reason: string | null }, userId: string | null,
) => {
  const [sa] = await tx.select({ id: settingApprovals.id, taskId: settingApprovals.taskId, approvalNo: settingApprovals.approvalNo })
    .from(settingApprovals).where(eq(settingApprovals.id, settingApprovalId)).limit(1)
  if (!sa?.taskId) return null
  const [task] = await tx.select().from(lotTasks).where(eq(lotTasks.id, sa.taskId)).for('update')
  if (!task || task.settingApprovalId !== sa.id) return null            // an older report of the task
  if (task.firstOffStatus !== 'REQUESTED') return null                   // already decided another way (override)
  const now = new Date()
  const status = decision.approved ? 'APPROVED' : 'REJECTED'
  await tx.update(lotTasks).set({
    firstOffStatus: status, firstOffBy: userId, firstOffAt: now,
    firstOffNote: decision.approved ? `Setting approval ${sa.approvalNo}` : decision.reason ?? `Setting approval ${sa.approvalNo} rejected`, updatedAt: now,
  }).where(eq(lotTasks.id, task.id))
  await tx.insert(firstPieceApprovals).values({
    jobCardId: task.jobCardId, approvedBy: await employeeOfUser(tx, userId), approvedAt: now,
    status, rejectionReason: decision.approved ? null : decision.reason ?? null,
  })
  if (!decision.approved) {
    // The trial pieces of a rejected setting are not good enough: back to rework, so they have to be made again before
    // the task can be sent a second time (otherwise the same pieces could be sent again with nothing changed)
    const [report] = await tx.select({ trialPieceIds: settingApprovals.trialPieceIds }).from(settingApprovals).where(eq(settingApprovals.id, sa.id)).limit(1)
    const pieceIds = report?.trialPieceIds ?? []
    if (pieceIds.length) {
      const back = await tx.update(pieceOperations)
        .set({ status: 'REWORK', completedAt: now, notes: `Setting approval ${sa.approvalNo} rejected` })
        .where(and(eq(pieceOperations.taskId, task.id), inArray(pieceOperations.pieceId, pieceIds), eq(pieceOperations.status, 'IN_PROCESS')))
        .returning({ pieceId: pieceOperations.pieceId })
      if (back.length) await tx.update(productionPieces).set({ status: 'REWORK' }).where(inArray(productionPieces.id, back.map(b => b.pieceId)))
    }
    await recomputeWorkOrder(tx, task.woId)
  }
  return { taskId: task.id, woId: task.woId, machineId: task.machineId, status, taskNo: task.taskNo }
}

/** Announces the change to the screens (after the transaction has committed). */
export const announceTaskDecision = (r: { taskId: string; woId: string; machineId: string | null; status: string } | null) => {
  if (!r) return
  announce('first-off-decided', { taskId: r.taskId, woId: r.woId, machineId: r.machineId, status: r.status })
  announce('task-updated', { taskId: r.taskId, woId: r.woId, machineId: r.machineId })
}
