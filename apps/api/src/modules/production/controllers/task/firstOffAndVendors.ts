// First-off decisions (QC / supervisor) and outsourcing (send to / receive from a vendor).
import { proveFromFirstOff } from '@/modules/engineering/ncProgramVersions'
import { eq, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { jobCards, vendors, productionPieces, pieceOperations, lotTasks, firstPieceApprovals, ncr, jobWorkChallans } from '@/db/schema'
import { success } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import { generateNumber } from '@/utils/numberSequence'
import { writeAudit } from '@/services/auditLog'
import { STARTABLE, OPEN_STATES, BUSY_STATES, FIRST_OFF_CLEARED, type FirstOffStatus } from '../../taskRules'
import { announce, lockTask, refOf, lastJobCardId, taskPieces, pickPieces, recomputeWorkOrder, serialList, employeeOfUser, splitOff, refreshMachine } from '../../taskEngine'
import * as views from '../../tasks.queries'
import { createChallanOnSend, bookReceiptOnChallans } from '../../jobWork'
import type { SendTaskBody, ReceiveTaskBody } from '../../tasks.validation'
import { type ReceiveInput, type SendInput, bodyOf, handle, userIdOf } from './shared'

export const qcHandlers = {
  // ── First-off (QC / supervisor) ─────────────────────────────────────────
  firstOffRequests: handle(async (_req, res) => success(res, await views.firstOffRequests())),
  /** QC: approve / reject the requested first-off (REJECTED: the operator corrects and requests again). */
  decideFirstOff: handle(async (req, res) => {
    const { approved, note } = bodyOf<{ approved: boolean; note?: string | null }>(req)
    const taskId = req.params.id
    const userId = userIdOf(req)
    if (!approved && !note) throw new AppError('Say what is wrong (note) so the operator can correct the setup', 422)
    const result = await db.transaction(async (tx) => {
      const { task } = await lockTask(tx, taskId, 'changed')
      if (task.firstOffStatus !== 'REQUESTED') {
        throw new AppError(`No first-off request is waiting on ${task.taskNo} (it is ${task.firstOffStatus.replace('_', ' ').toLowerCase()})`, 409)
      }
      // A trial batch is decided on its setting approval report (measurements, inspector, then quality) — not here
      if (task.trialQty > 0 && task.settingApprovalId) {
        throw new AppError(`${task.taskNo} is decided on its setting approval report — open the report to approve or reject it`, 409)
      }
      const now = new Date()
      const status: FirstOffStatus = approved ? 'APPROVED' : 'REJECTED'
      await tx.update(lotTasks).set({ firstOffStatus: status, firstOffBy: userId, firstOffAt: now, firstOffNote: note ?? null, updatedAt: now })
        .where(eq(lotTasks.id, task.id))
      const [fpa] = await tx.insert(firstPieceApprovals).values({
        jobCardId: task.jobCardId, approvedBy: await employeeOfUser(tx, userId), approvedAt: now,
        status: approved ? 'APPROVED' : 'REJECTED', rejectionReason: approved ? null : note ?? null,
      }).returning({ id: firstPieceApprovals.id })
      // The run of an NC program sent for prove-out: this approval proves the program
      if (approved) await proveFromFirstOff(tx, task.id, userId)
      return { id: task.id, taskNo: task.taskNo, firstOffStatus: status, firstPieceApprovalId: fpa.id, woId: task.woId, machineId: task.machineId }
    })
    announce('first-off-decided', { taskId, woId: result.woId, machineId: result.machineId, status: result.firstOffStatus })
    const { woId: _w, machineId: _m, ...rest } = result
    success(res, rest, approved ? 'First-off approved' : 'First-off rejected')
  }),
  /** Supervisor / admin: clear the first-off without QC; the reason goes to the task notes and the audit log. */
  overrideFirstOff: handle(async (req, res) => {
    const taskId = req.params.id
    const userId = userIdOf(req)
    const reason = bodyOf<{ reason: string }>(req).reason
    const result = await db.transaction(async (tx) => {
      const { task } = await lockTask(tx, taskId, 'changed')
      if (FIRST_OFF_CLEARED.includes(task.firstOffStatus)) {
        throw new AppError(`The first-off of ${task.taskNo} is already cleared (${task.firstOffStatus.replace('_', ' ').toLowerCase()})`, 409)
      }
      const now = new Date()
      await tx.update(lotTasks).set({
        firstOffStatus: 'OVERRIDDEN', firstOffBy: userId, firstOffAt: now, firstOffNote: reason,
        notes: `${task.notes ?? ''}\nFirst-off overridden: ${reason}`.trim(), updatedAt: now,
      }).where(eq(lotTasks.id, task.id))
      await writeAudit(tx, {
        userId, action: 'FIRST_OFF_OVERRIDE', entityType: 'lot_task', entityId: task.id,
        oldValues: { taskNo: task.taskNo, firstOffStatus: task.firstOffStatus }, newValues: { firstOffStatus: 'OVERRIDDEN', reason },
      })
      return { id: task.id, taskNo: task.taskNo, firstOffStatus: 'OVERRIDDEN' as FirstOffStatus, woId: task.woId, machineId: task.machineId }
    })
    announce('first-off-decided', { taskId, woId: result.woId, machineId: result.machineId, status: result.firstOffStatus })
    const { woId: _w, machineId: _m, ...rest } = result
    success(res, rest, 'First-off overridden')
  }),

  // ── Outsourcing ─────────────────────────────────────────────────────────
  /**
   * Ready pieces (default: all of them) to the vendor → AT_VENDOR; the task is in progress. An in-house step can be
   * sent out too (a running batch whose setup is done outside this time): the chosen pieces become an outsourced task
   * of the same operation — the whole task when it has not started and every piece goes, else a split-off — and
   * the rest stays in-house. The routing is not changed.
   */
  send: handle(async (req, res) => {
    const input: SendInput = bodyOf<SendTaskBody>(req)
    const result = await db.transaction(async (tx) => {
      let { task, op } = await lockTask(tx, req.params.id, 'sent')
      const vendorId = input.vendorId ?? task.vendorId
      if (!vendorId) throw new AppError('Pick the vendor', 422)
      const [vendor] = await tx.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.id, vendorId)).limit(1)
      if (!vendor) throw new AppError('Vendor not found', 404)

      let outsourcedFrom: string | null = null
      if (!task.isExternal) {
        const all = await taskPieces(tx, task)
        const going = input.pieceIds?.length
          ? pickPieces(task, all, input.pieceIds, STARTABLE, 'sent').todo
          : all.filter(r => STARTABLE.includes(r.state))
        if (!going.length) throw new AppError(`No piece of ${task.taskNo} is ready to send (pieces must be OK at the previous operation)`, 422)
        const carried = all.filter(r => r.state !== 'REJECTED_EARLIER')
        const now = new Date()
        const outside = { isExternal: true, vendorId, machineId: null, operatorId: null, firstOffStatus: 'NOT_REQUIRED' as const, trialQty: 0, status: 'OPEN' as const, updatedAt: now }
        let outsideTaskId = task.id
        if (!task.startedAt && going.length === carried.length) {
          // Nothing done here yet and every piece goes: this task itself becomes the outside one
          await tx.update(lotTasks).set({ ...outside, notes: `${task.notes ?? ''}
Done outside at ${vendor.name} this time (in-house step)`.trim() }).where(eq(lotTasks.id, task.id))
          await refreshMachine(tx, task.machineId)
        } else {
          // Some pieces go out, the rest stays on the in-house task
          const created = await splitOff(tx, task, going, { userId: userIdOf(req), note: `Sent outside from ${task.taskNo} (in-house step done at ${vendor.name})` })
          await tx.update(lotTasks).set(outside).where(eq(lotTasks.id, created.id))
          outsideTaskId = created.id
          outsourcedFrom = task.taskNo
        }
        input.pieceIds = going.map(p => p.pieceId)
        ;({ task, op } = await lockTask(tx, outsideTaskId, 'sent'))
      }

      const rows = await taskPieces(tx, task, input.pieceIds?.length ? input.pieceIds : undefined)
      const chosen = input.pieceIds?.length
        ? pickPieces(task, rows, input.pieceIds, STARTABLE, 'sent', ['AT_VENDOR']).todo
        : rows.filter(r => STARTABLE.includes(r.state))
      if (!chosen.length) throw new AppError(`No piece of ${task.taskNo} is ready to send (pieces must be OK at the previous operation)`, 422)

      const now = new Date()
      // No date given: back in the step's usual vendor days
      const expectedReturn = input.expectedReturn
        ?? task.expectedReturn
        ?? (op.vendorDays ? new Date(now.getTime() + op.vendorDays * 86_400_000) : null)
      await tx.update(pieceOperations).set({ status: 'AT_VENDOR', startedAt: now, completedAt: null })
        .where(inArray(pieceOperations.id, chosen.map(p => p.opId)))
      // The GST delivery challan of this send (numbered when none was typed)
      const challanNo = await createChallanOnSend(tx, {
        taskId: task.id, woId: task.woId, jobCardId: task.jobCardId, vendorId, process: op.operationName ?? null,
        qty: chosen.length, challanNo: input.challanNo, expectedReturn, userId: userIdOf(req), at: now,
      })
      // Everything the challan and its e-way bill need, as typed on the send screen
      await tx.update(jobWorkChallans).set({
        ...(input.vehicleNo ? { vehicleNo: input.vehicleNo } : {}),
        ...(input.process ? { process: input.process } : {}),
        ...(input.valuePerPiece !== undefined ? { valuePerPiece: input.valuePerPiece.toFixed(2) } : {}),
        transporter: input.transporter ?? null, transporterId: input.transporterId ?? null, lrNo: input.lrNo ?? null,
        distanceKm: input.distanceKm ?? null, notes: input.notes ?? null,
        transportName: input.transportName ?? null, loadingName: input.loadingName ?? null, loadingTime: input.loadingTime ?? null,
      }).where(eq(jobWorkChallans.challanNo, challanNo))
      await tx.update(lotTasks).set({
        status: 'IN_PROGRESS', startedAt: task.startedAt ?? now, vendorId, challanNo, sentAt: now,
        sentQty: task.sentQty + chosen.length, expectedReturn, updatedAt: now,
      }).where(eq(lotTasks.id, task.id))
      // The operation's subcontracting fields, as before
      await tx.update(jobCards).set({ vendorId, sendDate: now, expectedReturn: expectedReturn ?? undefined }).where(eq(jobCards.id, task.jobCardId))
      await recomputeWorkOrder(tx, task.woId)
      const [ch] = await tx.select({ id: jobWorkChallans.id }).from(jobWorkChallans).where(eq(jobWorkChallans.challanNo, challanNo)).limit(1)
      return { id: task.id, taskNo: task.taskNo, sent: chosen.length, vendor, challanNo, challanId: ch?.id ?? null, woId: task.woId, outsourcedFrom }
    })
    announce('task-updated', { taskId: result.id, woId: result.woId })
    const { woId: _w, ...rest } = result
    success(res, rest, 'Sent to vendor')
  }),
  /** Pieces back from the vendor: OK / rejected like a piece result. The task is DONE once nothing is left to do. */
  receive: handle(async (req, res) => {
    const taskId = req.params.id
    const userId = userIdOf(req)
    const input: ReceiveInput = bodyOf<ReceiveTaskBody>(req)
    const okIds = [...new Set(input.okPieceIds)]
    const rejIds = [...new Set(input.rejectedPieceIds)]
    if (okIds.some(id => rejIds.includes(id))) throw new AppError('A piece cannot be both OK and rejected', 422)
    if (!okIds.length && !rejIds.length) throw new AppError('Choose the pieces received', 422)
    if (rejIds.length && !input.reason) throw new AppError('Give the reject reason', 422)
    const result = await db.transaction(async (tx) => {
      const { task, op } = await lockTask(tx, taskId, 'received')
      if (!task.isExternal) throw new AppError(`${task.taskNo} is an in-house step — nothing to receive`, 400)
      const rows = await taskPieces(tx, task, [...okIds, ...rejIds])
      const ok = pickPieces(task, rows.filter(r => okIds.includes(r.pieceId)), okIds, ['AT_VENDOR'], 'received', ['OK']).todo
      const rej = pickPieces(task, rows.filter(r => rejIds.includes(r.pieceId)), rejIds, ['AT_VENDOR'], 'received', ['REJECTED']).todo
      const now = new Date()
      const isLast = (await lastJobCardId(tx, task.woId)) === task.jobCardId
      if (ok.length) {
        await tx.update(pieceOperations).set({ status: 'OK', completedAt: now }).where(inArray(pieceOperations.id, ok.map(p => p.opId)))
        await tx.update(productionPieces).set({ status: isLast ? 'OK' : 'IN_PROCESS' }).where(inArray(productionPieces.id, ok.map(p => p.pieceId)))
      }
      let ncrNo: string | null = null
      if (rej.length) {
        await tx.update(pieceOperations).set({ status: 'REJECTED', completedAt: now, rejectReason: input.reason ?? null })
          .where(inArray(pieceOperations.id, rej.map(p => p.opId)))
        await tx.update(productionPieces).set({ status: 'REJECTED', rejectReason: input.reason ?? null })
          .where(inArray(productionPieces.id, rej.map(p => p.pieceId)))
        ncrNo = await generateNumber('NCR', tx)
        await tx.insert(ncr).values({
          ncrNo, jobCardId: task.jobCardId, qty: String(rej.length), createdBy: userId,
          description: `Rejected on receipt from the vendor (${refOf(op, task)}${task.challanNo ? `, challan ${task.challanNo}` : ''}). Reason: ${input.reason}. ${serialList(rej)}`,
        })
      }
      await tx.update(lotTasks).set({ receivedAt: now, updatedAt: now }).where(eq(lotTasks.id, task.id))
      // The pieces come off the job-work challans they went out on (ITC-04)
      await bookReceiptOnChallans(tx, { taskId: task.id, ok: ok.length, rejected: rej.length, at: now, userId })
      // Nothing left at the vendor or to send: the outsourced task is done
      const left = (await taskPieces(tx, task)).filter(r => [...OPEN_STATES, ...BUSY_STATES].includes(r.state))
      if (!left.length) await tx.update(lotTasks).set({ status: 'DONE', completedAt: now }).where(eq(lotTasks.id, task.id))
      await recomputeWorkOrder(tx, task.woId)
      return { id: task.id, taskNo: task.taskNo, ok: ok.length, rejected: rej.length, ncrNo, done: !left.length, woId: task.woId }
    })
    announce('task-pieces', { taskId, woId: result.woId })
    const { woId: _w, ...rest } = result
    success(res, rest, 'Received from vendor')
  }),
}
