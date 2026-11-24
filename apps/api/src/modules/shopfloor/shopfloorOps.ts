// Shopfloor domain logic shared beyond a single HTTP handler: job-card lookups and guards, shift / employee
// resolution, downtime open/close, output bookkeeping (piece log, NCR, tool life), QR lookup, and the job-card
// resume / piece log that pieceTracking and the production task engine reuse.
import { eq, and, asc, sql, inArray, or } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  jobCards, jobCardLogs, pieceLogs, pieceRejectLog,
  downtimeLogs, toolConsumptionLogs, machines, employees,
  operationTools, tools, ncr, rejectReasons,
  maintenanceTickets,
  shifts, users, lotTasks,
} from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import { emitToRoom } from '@/sockets'
import { createNotification } from '@/modules/notifications/notify'
import { updatePiecesFromLog } from '@/modules/stores/stockBooking'
import type { Db } from '@/modules/engineering/drawingLinks'
import { withProgress } from './shopfloor.helpers'
import { alertBreakdown } from '@/services/whatsappAlerts'

export type DowntimeReason = typeof downtimeLogs.$inferSelect['reasonCategory']
type JcStatus = typeof jobCards.$inferSelect['status']

/** Who is performing a shopfloor action. `enforceOwner` = operator may only touch their own job cards. */
export interface Actor {
  operatorId: string
  enforceOwner: boolean
}

// ── Pure helpers ─────────────────────────────────────────────────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const assertOwner = (jc: { operatorId: string | null }, actor: Actor) => {
  if (actor.enforceOwner && jc.operatorId && jc.operatorId !== actor.operatorId) {
    throw new AppError('This job card is assigned to another operator', 403)
  }
}

export const assertStatus = (jc: { status: JcStatus }, allowed: JcStatus[], action: string) => {
  if (!allowed.includes(jc.status)) {
    throw new AppError(`Cannot ${action} a job card in ${jc.status} status`, 400)
  }
}

export const findJobCard = async (id: string) => {
  const [jc] = await db
    .select({
      id: jobCards.id,
      jcNo: jobCards.jcNo,
      status: jobCards.status,
      machineId: jobCards.machineId,
      operatorId: jobCards.operatorId,
      plannedQty: jobCards.plannedQty,
      goodQty: jobCards.goodQty,
      rejectQty: jobCards.rejectQty,
      startedAt: jobCards.startedAt,
      routingOperationId: jobCards.routingOperationId,
      isExternal: jobCards.isExternal,
      woId: jobCards.woId,
    })
    .from(jobCards)
    .where(eq(jobCards.id, id))
    .limit(1)
  if (!jc) throw new AppError('Job card not found', 404)
  return jc
}

/** Job cards of task-based work orders have no own flow — the operator works on their tasks. */
export const hasTasksSql = sql`EXISTS (SELECT 1 FROM ${lotTasks} WHERE ${lotTasks.jobCardId} = ${jobCards.id})`

/** findJobCard for the job-card actions: refused once the operation is planned in tasks (docs/production-tasks.md). */
export const findLegacyJobCard = async (id: string) => {
  const jc = await findJobCard(id)
  const [task] = await db.select({ id: lotTasks.id }).from(lotTasks).where(eq(lotTasks.jobCardId, id)).limit(1)
  if (task) {
    throw new AppError(`${jc.jcNo} is planned in tasks — open the task under "My work" (job-card actions are only for older work orders)`, 409)
  }
  return jc
}

/**
 * Closes the open downtime log of a job card (if any) and stores its duration. With `machineId` only the
 * downtime on that machine (tasks of one operation can run on several machines).
 */
export const closeOpenDowntime = async (jobCardId: string, tx: Db = db, machineId?: string | null) => {
  const [open] = await tx
    .select({ id: downtimeLogs.id, startTime: downtimeLogs.startTime })
    .from(downtimeLogs)
    .where(and(
      eq(downtimeLogs.jobCardId, jobCardId),
      sql`${downtimeLogs.endTime} IS NULL`,
      machineId ? eq(downtimeLogs.machineId, machineId) : undefined,
    ))
    .limit(1)
  if (!open) return
  const endTime = new Date()
  const durationMin = (endTime.getTime() - open.startTime.getTime()) / 60000
  await tx
    .update(downtimeLogs)
    .set({ endTime, durationMin: durationMin.toFixed(2) })
    .where(eq(downtimeLogs.id, open.id))
}

/**
 * Closes every open stop on a machine: work starting on it means it is no longer down, whichever job the stop was
 * logged on (otherwise a stop of a job paused and never resumed there stays open for weeks and inflates downtime).
 */
export const closeMachineDowntime = async (machineId: string, tx: Db = db) => {
  const open = await tx
    .select({ id: downtimeLogs.id, startTime: downtimeLogs.startTime })
    .from(downtimeLogs)
    .where(and(eq(downtimeLogs.machineId, machineId), sql`${downtimeLogs.endTime} IS NULL`))
  const endTime = new Date()
  for (const o of open) {
    await tx
      .update(downtimeLogs)
      .set({ endTime, durationMin: ((endTime.getTime() - o.startTime.getTime()) / 60000).toFixed(2) })
      .where(eq(downtimeLogs.id, o.id))
  }
}

export interface DowntimeInput {
  jobCardId: string
  machineId: string
  operatorId: string
  shiftId: string
  reason: DowntimeReason
  notes?: string | null
  /** Job card / task no. named on the maintenance ticket */
  refNo: string
}

/**
 * Starts a downtime log for a pause. BREAKDOWN also raises a maintenance ticket and marks the machine
 * BREAKDOWN. Notifications go out with announceDowntime() once the caller's transaction committed.
 */
export const openDowntime = async (tx: Db, d: DowntimeInput) => {
  const notes = d.notes ?? undefined
  const [downtimeLog] = await tx.insert(downtimeLogs).values({
    jobCardId: d.jobCardId,
    machineId: d.machineId,
    operatorId: d.operatorId,
    shiftId: d.shiftId,
    startTime: new Date(),
    reasonCategory: d.reason,
    description: notes,
  }).returning({ id: downtimeLogs.id })

  let maintenanceTicketId: string | undefined
  if (d.reason === 'BREAKDOWN') {
    const ticketNo = await generateNumber('MAINTENANCE', tx)
    const [ticket] = await tx.insert(maintenanceTickets).values({
      ticketNo,
      machineId: d.machineId,
      ticketType: 'BREAKDOWN',
      reportedBy: d.operatorId,
      priority: 'HIGH',
      status: 'OPEN',
      description: `Auto-created from Job Card ${d.refNo}: ${notes ?? ''}`,
      downtimeLogId: downtimeLog.id,
    }).returning({ id: maintenanceTickets.id })
    maintenanceTicketId = ticket.id
    await tx.update(downtimeLogs).set({ maintenanceTicketId: ticket.id }).where(eq(downtimeLogs.id, downtimeLog.id))
    await tx.update(machines).set({ currentStatus: 'BREAKDOWN' }).where(eq(machines.id, d.machineId))
  }
  return { downtimeId: downtimeLog.id, maintenanceTicketId }
}

/** Live updates + breakdown notification for a downtime opened with openDowntime(). */
export const announceDowntime = async (d: { machineId: string; reason: DowntimeReason; refNo: string; maintenanceTicketId?: string }) => {
  const breakdown = d.reason === 'BREAKDOWN'
  if (breakdown) {
    emitToRoom('maintenance', 'breakdown-reported', { machineId: d.machineId, ticketId: d.maintenanceTicketId })
    emitToRoom('dashboard', 'breakdown-reported', { machineId: d.machineId, jcNo: d.refNo })
    await createNotification(null, 'BREAKDOWN', 'Machine Breakdown', `Machine breakdown reported for Job Card ${d.refNo}`)
    // WhatsApp to maintenance (module "whatsapp"); never holds up or fails the breakdown itself
    await alertBreakdown({ machineId: d.machineId, refNo: d.refNo, ticketId: d.maintenanceTicketId }).catch(err => console.error('[whatsapp] breakdown alert:', err))
  }
  emitToRoom('shopfloor', 'machine-status-changed', { machineId: d.machineId, status: breakdown ? 'BREAKDOWN' : 'IDLE' })
}

export interface OutputInput {
  jobCardId: string
  /** Job card / task no. named on the NCR */
  refNo: string
  routingOperationId: string | null
  operatorId: string
  shiftId: string
  goodQty: number
  rejectQty: number
  /** Reject reason ids / codes / categories as submitted */
  reasons: string[]
  /** Extra NCR text, e.g. the rejected serials */
  ncrDetail?: string
}

/**
 * Bookkeeping for finished pieces, shared by the quantity log and piece results: piece log (reports, OEE),
 * per-reason reject breakdown + NCR for rejects, and tool-life wear. Returns tools now low on life — send
 * notifyLowTools() after the transaction committed.
 */
export const bookOutput = async (tx: Db, o: OutputInput) => {
  const [pieceLog] = await tx.insert(pieceLogs).values({
    jobCardId: o.jobCardId,
    operatorId: o.operatorId,
    shiftId: o.shiftId,
    goodQty: String(o.goodQty),
    rejectQty: String(o.rejectQty),
  }).returning({ id: pieceLogs.id })

  // Rejections: per-reason breakdown + NCR (reasons only count when rejects were logged)
  const reasons = o.rejectQty > 0 ? o.reasons : []
  let ncrNo: string | null = null
  if (o.rejectQty > 0) {
    const reasonIds = await resolveRejectReasonIds(reasons, tx)
    if (reasonIds.length) {
      const shares = splitQty(o.rejectQty, reasonIds.length)
      const rows = reasonIds
        .map((rejectReasonId, i) => ({ pieceLogId: pieceLog.id, rejectReasonId, qty: String(shares[i]) }))
        .filter(r => Number(r.qty) > 0)
      if (rows.length) await tx.insert(pieceRejectLog).values(rows)
    }

    ncrNo = await generateNumber('NCR', tx)
    await tx.insert(ncr).values({
      ncrNo,
      jobCardId: o.jobCardId,
      qty: String(o.rejectQty),
      description: `Rejection logged from Job Card ${o.refNo}.${reasons.length ? ` Reasons: ${reasons.join(', ')}` : ''}${o.ncrDetail ? ` ${o.ncrDetail}` : ''}`,
      createdBy: o.operatorId,
    })
  }

  // Decrement tool life
  const lowTools: { code: string; life: number }[] = []
  const piecesUsed = o.goodQty + o.rejectQty
  if (o.routingOperationId && piecesUsed > 0) {
    const opTools = await tx
      .select({ toolId: operationTools.toolId })
      .from(operationTools)
      .where(eq(operationTools.routingOperationId, o.routingOperationId))
      .orderBy(asc(operationTools.toolId))
    // Tool rows locked in id order: two operations sharing tools never wait on each other (deadlock), and the
    // life read below is not overwritten by a concurrent booking
    if (opTools.length) {
      await tx.select({ id: tools.id }).from(tools)
        .where(inArray(tools.id, [...new Set(opTools.map(t => t.toolId))])).orderBy(asc(tools.id)).for('update')
    }

    for (const opTool of opTools) {
      const [tool] = await tx
        .select({ id: tools.id, code: tools.code, currentLifeRemaining: tools.currentLifeRemaining })
        .from(tools)
        .where(eq(tools.id, opTool.toolId))
        .limit(1)
      if (!tool) continue
      const newLife = Math.max(0, Number(tool.currentLifeRemaining) - piecesUsed)
      await tx.update(tools).set({ currentLifeRemaining: String(newLife) }).where(eq(tools.id, tool.id))
      await tx.insert(toolConsumptionLogs).values({
        jobCardId: o.jobCardId,
        toolId: tool.id,
        piecesConsumed: String(piecesUsed),
        lifeRemainingAfter: String(newLife),
      })
      if (newLife < 10) lowTools.push({ code: tool.code, life: newLife })
    }
  }
  return { pieceLogId: pieceLog.id, ncrNo, lowTools, reasons }
}

/** Alert for tools low on life (after bookOutput). */
export const notifyLowTools = async (lowTools: { code: string; life: number }[]) => {
  for (const t of lowTools) {
    await createNotification(null, 'TOOL_LOW_LIFE', 'Tool Life Low', `Tool ${t.code} has only ${t.life} pieces of life remaining`)
  }
}

/** Maps submitted reject reasons (master ids or category/code strings) to reject_reasons ids. */
const resolveRejectReasonIds = async (reasons: string[], tx: Db = db) => {
  if (!reasons.length) return []
  const ids = reasons.filter(r => UUID_RE.test(r))
  const codes = reasons.filter(r => !UUID_RE.test(r))
  const conds = []
  if (ids.length) conds.push(inArray(rejectReasons.id, ids))
  if (codes.length) conds.push(inArray(rejectReasons.code, codes), inArray(rejectReasons.category, codes))
  const rows = await tx
    .select({ id: rejectReasons.id, code: rejectReasons.code, category: rejectReasons.category })
    .from(rejectReasons)
    .where(or(...conds))
  return reasons
    .map(r => rows.find(row => row.id === r || row.code === r) ?? rows.find(row => row.category === r))
    .filter((row): row is NonNullable<typeof row> => !!row)
    .map(row => row.id)
}

/** Splits `total` into `parts` whole numbers that add up exactly to `total`. */
const splitQty = (total: number, parts: number) =>
  Array.from({ length: parts }, (_, i) => Math.floor(total / parts) + (i < total % parts ? 1 : 0))

// ── Shift / employee resolution ─────────────────────────────────────────────

export const resolveShiftId = async (employeeId: string): Promise<string> => {
  // Try employee's assigned shift first
  const [emp] = await db.select({ shiftId: employees.shiftId })
    .from(employees).where(eq(employees.id, employeeId)).limit(1)
  if (emp?.shiftId) return emp.shiftId

  // Fall back to any active shift
  const [shift] = await db.select({ id: shifts.id })
    .from(shifts).where(eq(shifts.isActive, true)).limit(1)
  if (shift) return shift.id

  throw new AppError('No active shift found for this operator', 400)
}

export const resolveEmployeeId = async (userId: string): Promise<string | null> => {
  const [u] = await db.select({ employeeId: users.employeeId })
    .from(users).where(eq(users.id, userId)).limit(1)
  return u?.employeeId ?? null
}

// ── Job-card lookups and actions used by several callers ────────────────────

export const resolveQrCode = async (qrCode: string) => {
  // QR code contains job card number in URL format
  const jcNo = qrCode.includes('/') ? qrCode.split('/').pop()! : qrCode

  const [jc] = await db
    .select({
      id: jobCards.id,
      jcNo: jobCards.jcNo,
      status: jobCards.status,
      plannedQty: jobCards.plannedQty,
      goodQty: jobCards.goodQty,
      rejectQty: jobCards.rejectQty,
      machineId: jobCards.machineId,
      operatorId: jobCards.operatorId,
      machineCode: machines.code,
      machineName: machines.name,
      operatorName: employees.name,
    })
    .from(jobCards)
    .leftJoin(machines, eq(jobCards.machineId, machines.id))
    .leftJoin(employees, eq(jobCards.operatorId, employees.id))
    .where(eq(jobCards.jcNo, jcNo))
    .limit(1)

  if (!jc) throw new AppError('Job card not found for this QR code', 404)

  const { machineCode, machineName, operatorName, ...rest } = jc
  return {
    ...withProgress(rest),
    machine: rest.machineId ? { id: rest.machineId, code: machineCode, name: machineName } : null,
    operator: rest.operatorId ? { id: rest.operatorId, name: operatorName } : null,
  }
}

export const resumeJobCard = async (id: string, actor: Actor, machineId?: string | null, shiftId?: string | null) => {
  const jc = await findLegacyJobCard(id)
  assertStatus(jc, ['PAUSED'], 'resume')
  assertOwner(jc, actor)

  const resolvedMachineId = machineId ?? jc.machineId
  if (!resolvedMachineId) throw new AppError('No machine assigned to this job card', 400)
  const resolvedShiftId = shiftId ?? await resolveShiftId(actor.operatorId)

  await closeOpenDowntime(id)

  await db.update(jobCards).set({ status: 'IN_PROGRESS' }).where(eq(jobCards.id, id))
  await db.insert(jobCardLogs).values({ jobCardId: id, operatorId: actor.operatorId, machineId: resolvedMachineId, shiftId: resolvedShiftId, action: 'RESUME', timestamp: new Date() })
  await db.update(machines).set({ currentStatus: 'RUNNING' }).where(eq(machines.id, resolvedMachineId))

  emitToRoom('shopfloor', 'machine-status-changed', { machineId: resolvedMachineId, status: 'RUNNING' })
  return { jobCardId: id, status: 'IN_PROGRESS' }
}

export const logPieces = async (id: string, actor: Actor, shiftId: string | null | undefined, goodQty: number, rejectQty: number, rejectReasonsIn: string[] = []) => {
  const jc = await findLegacyJobCard(id)
  assertStatus(jc, ['IN_PROGRESS', 'PAUSED'], 'log pieces on')
  assertOwner(jc, actor)

  // Business rule: cumulative good pieces may never exceed the planned quantity
  const planned = Number(jc.plannedQty)
  const alreadyGood = Number(jc.goodQty)
  if (alreadyGood + goodQty > planned) {
    throw new AppError(
      `Good qty exceeds planned: ${alreadyGood} already logged, only ${Math.max(0, planned - alreadyGood)} of ${planned} remaining`,
      400,
    )
  }

  const resolvedShiftId = shiftId ?? await resolveShiftId(actor.operatorId)

  // Piece log, reject breakdown + NCR, tool-life wear
  const { pieceLogId, lowTools, reasons } = await bookOutput(db, {
    jobCardId: id, refNo: jc.jcNo, routingOperationId: jc.routingOperationId, operatorId: actor.operatorId,
    shiftId: resolvedShiftId, goodQty, rejectQty, reasons: rejectReasonsIn,
  })

  // Update job card totals
  await db
    .update(jobCards)
    .set({
      goodQty: sql`${jobCards.goodQty} + ${goodQty}`,
      rejectQty: sql`${jobCards.rejectQty} + ${rejectQty}`,
    })
    .where(eq(jobCards.id, id))

  // Alert if tool life is low
  await notifyLowTools(lowTools)

  // Update piece-level traceability (non-fatal — pieces may not exist yet)
  try {
    await updatePiecesFromLog(id, goodQty, rejectQty, reasons[0] ?? null, actor.operatorId)
  } catch {
    // best-effort
  }

  const newGood = alreadyGood + goodQty
  return {
    pieceLogId,
    goodQty,
    rejectQty,
    totalGoodQty: newGood,
    totalRejectQty: Number(jc.rejectQty) + rejectQty,
    remainingQty: Math.max(0, planned - newGood),
  }
}
