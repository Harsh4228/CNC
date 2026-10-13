import { eq, and, asc, desc, sql, gte, lte, inArray, or } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  jobCards, jobCardLogs, pieceLogs, pieceRejectLog,
  downtimeLogs, downtimeReasonEnum, toolConsumptionLogs, machines, employees,
  operationTools, tools, ncr, rejectReasons,
  maintenanceTickets,
  workOrders, items, operations, shifts, users, jobTimeLogs, productionPieces, lotTasks,
} from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import { emitToRoom } from '@/sockets'
import { createNotification } from '@/modules/notifications/notifications.service'
import { storesService } from '@/modules/stores/stores.service'
import type { Db } from '@/modules/engineering/drawingLinks'
import type { LogDowntimeBody } from './shopfloor.validators'

export type DowntimeReason = typeof downtimeLogs.$inferSelect['reasonCategory']
type JcStatus = typeof jobCards.$inferSelect['status']

/** Who is performing a shopfloor action. `enforceOwner` = operator may only touch their own job cards. */
export interface Actor {
  operatorId: string
  enforceOwner: boolean
}

// ── Pure helpers ─────────────────────────────────────────────────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// 23 one-hour slots starting at the 08:30 shift start
const SHIFT_HOURS = [
  '08:30', '09:30', '10:30', '11:30', '12:30', '13:30',
  '14:30', '15:30', '16:30', '17:30', '18:30', '19:30',
  '20:30', '21:30', '22:30', '23:30', '00:30', '01:30',
  '02:30', '03:30', '04:30', '05:30', '06:30',
]

const DOWNTIME_CATEGORIES = downtimeReasonEnum.enumValues

const round = (v: number, dp = 1) => Math.round(v * 10 ** dp) / 10 ** dp
const pct = (part: number, whole: number, dp = 1) => (whole > 0 ? round((part / whole) * 100, dp) : 0)

/** Floors a timestamp to its :30 slot key, e.g. 09:47 → '09:30', 10:12 → '09:30'. */
const slotKeyFor = (d: Date) => {
  const h = d.getHours()
  const m = d.getMinutes()
  const slotMinutes = m >= 30 ? h * 60 + 30 : ((h - 1 + 24) % 24) * 60 + 30
  const slotH = Math.floor(slotMinutes / 60) % 24
  return `${String(slotH).padStart(2, '0')}:${String(slotMinutes % 60).padStart(2, '0')}`
}

const dayWindow = (date?: string) => {
  const target = date ? new Date(date) : new Date()
  const start = new Date(target)
  start.setHours(0, 0, 0, 0)
  const end = new Date(target)
  end.setHours(23, 59, 59, 999)
  return { target, start, end }
}

/** Progress figures shared by every job-card payload the shopfloor sends. */
const withProgress = <T extends { plannedQty: string | null; goodQty: string | null; rejectQty?: string | null }>(jc: T) => {
  const planned = Number(jc.plannedQty ?? 0)
  const good = Number(jc.goodQty ?? 0)
  const reject = Number(jc.rejectQty ?? 0)
  return {
    ...jc,
    remainingQty: Math.max(0, planned - good),
    progressPct: planned > 0 ? Math.round((good / planned) * 100) : 0,
    totalProcessedQty: good + reject,
  }
}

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

/** What runs on each job card right now: activity, piece and since when (operator lists, machine view). */
const withCurrent = async <T extends { id: string }>(rows: T[]) => {
  if (!rows.length) return rows.map(r => ({ ...r, current: null }))
  const open = await db
    .select({ jobCardId: jobTimeLogs.jobCardId, activity: jobTimeLogs.activity, startedAt: jobTimeLogs.startedAt,
      pieceNo: productionPieces.pieceNo, serialNo: productionPieces.serialNo })
    .from(jobTimeLogs)
    .leftJoin(productionPieces, eq(jobTimeLogs.pieceId, productionPieces.id))
    .where(and(inArray(jobTimeLogs.jobCardId, rows.map(r => r.id)), sql`${jobTimeLogs.endedAt} IS NULL`))
  const byJob = new Map(open.map(o => [o.jobCardId, o]))
  return rows.map(r => ({ ...r, current: byJob.get(r.id) ?? null }))
}

// Columns shared by operator job lists
const jobListColumns = {
  id: jobCards.id,
  jcNo: jobCards.jcNo,
  status: jobCards.status,
  plannedQty: jobCards.plannedQty,
  goodQty: jobCards.goodQty,
  rejectQty: jobCards.rejectQty,
  machineName: machines.name,
  operationName: operations.name,
  itemName: items.name,
  woNo: workOrders.woNo,
}

const jobListQuery = () =>
  db
    .select({
      ...jobListColumns,
      startedAt: jobCards.startedAt,
      completedAt: jobCards.completedAt,
      materialLotId: jobCards.materialLotId,
    })
    .from(jobCards)
    .leftJoin(machines, eq(jobCards.machineId, machines.id))
    .leftJoin(operations, eq(jobCards.operationId, operations.id))
    .leftJoin(workOrders, eq(jobCards.woId, workOrders.id))
    .leftJoin(items, eq(workOrders.itemId, items.id))

export const shopfloorService = {
  // ── Internal helpers ────────────────────────────────────────────────────────

  resolveShiftId: async (employeeId: string): Promise<string> => {
    // Try employee's assigned shift first
    const [emp] = await db.select({ shiftId: employees.shiftId })
      .from(employees).where(eq(employees.id, employeeId)).limit(1)
    if (emp?.shiftId) return emp.shiftId

    // Fall back to any active shift
    const [shift] = await db.select({ id: shifts.id })
      .from(shifts).where(eq(shifts.isActive, true)).limit(1)
    if (shift) return shift.id

    throw new AppError('No active shift found for this operator', 400)
  },

  resolveEmployeeId: async (userId: string): Promise<string | null> => {
    const [u] = await db.select({ employeeId: users.employeeId })
      .from(users).where(eq(users.id, userId)).limit(1)
    return u?.employeeId ?? null
  },

  // ── Job lists ───────────────────────────────────────────────────────────────

  getAvailableJobs: async () => {
    const rows = await db
      .select({
        id: jobCards.id,
        jcNo: jobCards.jcNo,
        status: jobCards.status,
        plannedQty: jobCards.plannedQty,
        goodQty: jobCards.goodQty,
        machineId: jobCards.machineId,
        operatorId: jobCards.operatorId,
        sequence: jobCards.sequence,
        machineName: machines.name,
        machineCode: machines.code,
        operationName: operations.name,
        itemName: items.name,
        itemCode: items.code,
        woNo: workOrders.woNo,
        priority: workOrders.priority,
        dueDate: workOrders.dueDate,
      })
      .from(jobCards)
      .leftJoin(machines, eq(jobCards.machineId, machines.id))
      .leftJoin(operations, eq(jobCards.operationId, operations.id))
      .leftJoin(workOrders, eq(jobCards.woId, workOrders.id))
      .leftJoin(items, eq(workOrders.itemId, items.id))
      // Outsourced steps are handled by subcontracting, never on a shop-floor machine
      // Task-based operations are listed as tasks (my-queue), not as job cards
      .where(and(inArray(jobCards.status, ['PENDING', 'ASSIGNED']), eq(jobCards.isExternal, false), sql`NOT ${hasTasksSql}`))
      .orderBy(jobCards.createdAt)
    return withCurrent(rows.map(withProgress))
  },

  getMyJobs: async (operatorId: string) => {
    const rows = await jobListQuery().where(and(
      eq(jobCards.operatorId, operatorId),
      inArray(jobCards.status, ['PENDING', 'ASSIGNED', 'IN_PROGRESS', 'PAUSED']),
      eq(jobCards.isExternal, false),
    ))
    return withCurrent(rows.map(withProgress))
  },

  getMyCompletedToday: async (operatorId: string) => {
    const { start } = dayWindow()
    const rows = await jobListQuery()
      .where(and(
        eq(jobCards.operatorId, operatorId),
        eq(jobCards.status, 'COMPLETED'),
        gte(jobCards.completedAt, start),
      ))
      .orderBy(desc(jobCards.completedAt))
    return rows.map(withProgress)
  },

  /** Operator's own output today (from piece logs) — drives the OperatorHome stat tiles. */
  getMySummary: async (operatorId: string) => {
    const { start } = dayWindow()
    const [[pieces], [done]] = await Promise.all([
      db
        .select({
          goodQty: sql<string>`COALESCE(SUM(${pieceLogs.goodQty}), 0)`,
          rejectQty: sql<string>`COALESCE(SUM(${pieceLogs.rejectQty}), 0)`,
        })
        .from(pieceLogs)
        .where(and(eq(pieceLogs.operatorId, operatorId), gte(pieceLogs.loggedAt, start))),
      db
        .select({ count: sql<number>`COUNT(*)::int` })
        .from(jobCards)
        .where(and(eq(jobCards.operatorId, operatorId), eq(jobCards.status, 'COMPLETED'), gte(jobCards.completedAt, start))),
    ])
    const goodQty = Number(pieces?.goodQty ?? 0)
    const rejectQty = Number(pieces?.rejectQty ?? 0)
    const totalQty = goodQty + rejectQty
    return {
      goodQty,
      rejectQty,
      totalQty,
      yieldPct: totalQty > 0 ? Math.round((goodQty / totalQty) * 100) : 0,
      completedToday: Number(done?.count ?? 0),
    }
  },

  getMachineCurrentJob: async (machineId: string) => {
    const [jc] = await db
      .select({
        id: jobCards.id,
        jcNo: jobCards.jcNo,
        status: jobCards.status,
        operatorId: jobCards.operatorId,
        plannedQty: jobCards.plannedQty,
        goodQty: jobCards.goodQty,
        rejectQty: jobCards.rejectQty,
        startedAt: jobCards.startedAt,
      })
      .from(jobCards)
      .where(and(eq(jobCards.machineId, machineId), eq(jobCards.status, 'IN_PROGRESS')))
      .limit(1)
    return jc ? withProgress(jc) : null
  },

  resolveQrCode: async (qrCode: string) => {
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
  },

  // ── Job actions ─────────────────────────────────────────────────────────────

  startJobCard: async (id: string, actor: Actor, machineId?: string | null, shiftId?: string | null) => {
    const jc = await findLegacyJobCard(id)
    assertStatus(jc, ['PENDING', 'ASSIGNED', 'PAUSED'], 'start')
    assertOwner(jc, actor)
    if (jc.isExternal) throw new AppError(`${jc.jcNo} is an outsourced operation — it goes to the vendor through subcontracting, not on a machine`, 400)

    const resolvedMachineId = machineId ?? jc.machineId
    if (!resolvedMachineId) throw new AppError('No machine assigned to this job card. Please select a machine.', 400)

    const resolvedShiftId = shiftId ?? await shopfloorService.resolveShiftId(actor.operatorId)

    // Starting a paused card behaves like resume: close its open downtime
    if (jc.status === 'PAUSED') await closeOpenDowntime(id)

    await db
      .update(jobCards)
      .set({
        status: 'IN_PROGRESS',
        startedAt: jc.startedAt ?? new Date(),
        operatorId: jc.operatorId ?? actor.operatorId,
        machineId: jc.machineId ?? resolvedMachineId,
      })
      .where(eq(jobCards.id, id))

    await db.insert(jobCardLogs).values({
      jobCardId: id,
      operatorId: actor.operatorId,
      machineId: resolvedMachineId,
      shiftId: resolvedShiftId,
      action: 'START',
      timestamp: new Date(),
    })

    await db.update(machines).set({ currentStatus: 'RUNNING' }).where(eq(machines.id, resolvedMachineId))

    emitToRoom('shopfloor', 'job-started', { jobCardId: id, machineId: resolvedMachineId, operatorId: actor.operatorId })
    emitToRoom('dashboard', 'job-started', { jobCardId: id })

    return { jobCardId: id, status: 'IN_PROGRESS' }
  },

  pauseJobCard: async (id: string, actor: Actor, machineId?: string | null, shiftId?: string | null, reasonCategory?: DowntimeReason, description?: string | null) => {
    const jc = await findLegacyJobCard(id)
    assertStatus(jc, ['IN_PROGRESS'], 'pause')
    assertOwner(jc, actor)

    const resolvedMachineId = machineId ?? jc.machineId
    if (!resolvedMachineId) throw new AppError('No machine assigned to this job card', 400)
    const resolvedShiftId = shiftId ?? await shopfloorService.resolveShiftId(actor.operatorId)
    const resolvedReason: DowntimeReason = reasonCategory ?? 'OTHER'
    const notes = description ?? undefined

    await db.update(jobCards).set({ status: 'PAUSED' }).where(eq(jobCards.id, id))

    await db.insert(jobCardLogs).values({
      jobCardId: id,
      operatorId: actor.operatorId,
      machineId: resolvedMachineId,
      shiftId: resolvedShiftId,
      action: 'PAUSE',
      timestamp: new Date(),
      notes,
    })

    // Log downtime; BREAKDOWN auto-creates a maintenance ticket
    const { downtimeId, maintenanceTicketId } = await openDowntime(db, {
      jobCardId: id, machineId: resolvedMachineId, operatorId: actor.operatorId, shiftId: resolvedShiftId,
      reason: resolvedReason, notes, refNo: jc.jcNo,
    })
    if (resolvedReason !== 'BREAKDOWN') {
      await db.update(machines).set({ currentStatus: 'IDLE' }).where(eq(machines.id, resolvedMachineId))
    }
    await announceDowntime({ machineId: resolvedMachineId, reason: resolvedReason, refNo: jc.jcNo, maintenanceTicketId })

    return { jobCardId: id, status: 'PAUSED', downtimeId, maintenanceTicketId }
  },

  resumeJobCard: async (id: string, actor: Actor, machineId?: string | null, shiftId?: string | null) => {
    const jc = await findLegacyJobCard(id)
    assertStatus(jc, ['PAUSED'], 'resume')
    assertOwner(jc, actor)

    const resolvedMachineId = machineId ?? jc.machineId
    if (!resolvedMachineId) throw new AppError('No machine assigned to this job card', 400)
    const resolvedShiftId = shiftId ?? await shopfloorService.resolveShiftId(actor.operatorId)

    await closeOpenDowntime(id)

    await db.update(jobCards).set({ status: 'IN_PROGRESS' }).where(eq(jobCards.id, id))
    await db.insert(jobCardLogs).values({ jobCardId: id, operatorId: actor.operatorId, machineId: resolvedMachineId, shiftId: resolvedShiftId, action: 'RESUME', timestamp: new Date() })
    await db.update(machines).set({ currentStatus: 'RUNNING' }).where(eq(machines.id, resolvedMachineId))

    emitToRoom('shopfloor', 'machine-status-changed', { machineId: resolvedMachineId, status: 'RUNNING' })
    return { jobCardId: id, status: 'IN_PROGRESS' }
  },

  stopJobCard: async (id: string, actor: Actor, machineId?: string | null, shiftId?: string | null) => {
    const jc = await findLegacyJobCard(id)
    assertStatus(jc, ['IN_PROGRESS', 'PAUSED'], 'complete')
    assertOwner(jc, actor)

    const resolvedMachineId = machineId ?? jc.machineId
    if (!resolvedMachineId) throw new AppError('No machine assigned to this job card', 400)
    const resolvedShiftId = shiftId ?? await shopfloorService.resolveShiftId(actor.operatorId)

    if (jc.status === 'PAUSED') await closeOpenDowntime(id)

    const completedAt = new Date()
    await db.update(jobCards).set({ status: 'COMPLETED', completedAt }).where(eq(jobCards.id, id))
    await db.insert(jobCardLogs).values({ jobCardId: id, operatorId: actor.operatorId, machineId: resolvedMachineId, shiftId: resolvedShiftId, action: 'COMPLETE', timestamp: completedAt })
    await db.update(machines).set({ currentStatus: 'IDLE' }).where(eq(machines.id, resolvedMachineId))

    emitToRoom('shopfloor', 'machine-status-changed', { machineId: resolvedMachineId, status: 'IDLE' })
    emitToRoom('dashboard', 'job-completed', { jobCardId: id })

    return { jobCardId: id, status: 'COMPLETED' }
  },

  /**
   * Reopens a completed job card (finished by mistake, or pieces still to do) and puts it back in progress.
   * Operators may reopen their own card only while work is still open; supervisors may reopen any card.
   * The work order must still be open.
   */
  reopenJobCard: async (id: string, actor: Actor, openWork: number, machineId?: string | null, shiftId?: string | null) => {
    const jc = await findLegacyJobCard(id)
    assertStatus(jc, ['COMPLETED'], 'reopen')
    assertOwner(jc, actor)
    if (jc.isExternal) throw new AppError('Outsourced operations are handled in subcontracting, not on the shop floor', 400)
    const [wo] = await db.select({ status: workOrders.status, woNo: workOrders.woNo }).from(workOrders).where(eq(workOrders.id, jc.woId)).limit(1)
    if (wo && ['COMPLETED', 'CLOSED', 'CANCELLED'].includes(wo.status)) {
      throw new AppError(`Work order ${wo.woNo} is ${wo.status.toLowerCase()} — its job cards cannot be reopened`, 400)
    }
    if (actor.enforceOwner && openWork <= 0) {
      throw new AppError('All pieces of this job card are finished — ask your supervisor if it must be reopened', 400)
    }
    const resolvedMachineId = machineId ?? jc.machineId
    if (!resolvedMachineId) throw new AppError('No machine assigned to this job card', 400)
    const resolvedShiftId = shiftId ?? await shopfloorService.resolveShiftId(actor.operatorId)

    await db.update(jobCards).set({ status: 'IN_PROGRESS', completedAt: null }).where(eq(jobCards.id, id))
    await db.insert(jobCardLogs).values({
      jobCardId: id, operatorId: actor.operatorId, machineId: resolvedMachineId, shiftId: resolvedShiftId,
      action: 'RESUME', timestamp: new Date(), notes: 'Reopened after completion',
    })
    await db.update(machines).set({ currentStatus: 'RUNNING' }).where(eq(machines.id, resolvedMachineId))

    emitToRoom('shopfloor', 'job-started', { jobCardId: id, woId: jc.woId, machineId: resolvedMachineId, operatorId: actor.operatorId })
    emitToRoom('dashboard', 'job-started', { jobCardId: id, woId: jc.woId })
    return { jobCardId: id, status: 'IN_PROGRESS' }
  },

  logPieces: async (id: string, actor: Actor, shiftId: string | null | undefined, goodQty: number, rejectQty: number, rejectReasonsIn: string[] = []) => {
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

    const resolvedShiftId = shiftId ?? await shopfloorService.resolveShiftId(actor.operatorId)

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
      await storesService.updatePiecesFromLog(id, goodQty, rejectQty, reasons[0] ?? null, actor.operatorId)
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
  },

  getJobCardStatus: async (id: string) => {
    const [jc] = await db
      .select({
        id: jobCards.id,
        jcNo: jobCards.jcNo,
        status: jobCards.status,
        plannedQty: jobCards.plannedQty,
        goodQty: jobCards.goodQty,
        rejectQty: jobCards.rejectQty,
        startedAt: jobCards.startedAt,
        completedAt: jobCards.completedAt,
      })
      .from(jobCards)
      .where(eq(jobCards.id, id))
      .limit(1)
    if (!jc) throw new AppError('Job card not found', 404)

    const [logs, pieceLs] = await Promise.all([
      db
        .select({ id: jobCardLogs.id, action: jobCardLogs.action, timestamp: jobCardLogs.timestamp, notes: jobCardLogs.notes })
        .from(jobCardLogs)
        .where(eq(jobCardLogs.jobCardId, id))
        .orderBy(desc(jobCardLogs.timestamp)),
      db
        .select({ id: pieceLogs.id, goodQty: pieceLogs.goodQty, rejectQty: pieceLogs.rejectQty, loggedAt: pieceLogs.loggedAt })
        .from(pieceLogs)
        .where(eq(pieceLogs.jobCardId, id))
        .orderBy(desc(pieceLogs.loggedAt)),
    ])

    const end = jc.completedAt ?? new Date()
    const runningMinutes = jc.startedAt && ['IN_PROGRESS', 'COMPLETED'].includes(jc.status)
      ? Math.max(0, (end.getTime() - jc.startedAt.getTime()) / 60000)
      : 0
    const good = Number(jc.goodQty)

    return {
      ...withProgress(jc),
      runningMinutes: Math.round(runningMinutes),
      // Wall-clock minutes per good piece since start (pauses included)
      avgCycleTimeMin: good > 0 && runningMinutes > 0 ? round(runningMinutes / good) : null,
      logs,
      pieceLogs: pieceLs,
    }
  },

  logDowntime: async (data: LogDowntimeBody, operatorId: string | null) => {
    const shiftId = data.shiftId ?? (operatorId ? await shopfloorService.resolveShiftId(operatorId) : null)
    if (!shiftId) throw new AppError('Shift is required', 400)
    const durationMin = data.endTime ? ((data.endTime.getTime() - data.startTime.getTime()) / 60000).toFixed(2) : null
    const [log] = await db.insert(downtimeLogs).values({
      machineId: data.machineId,
      jobCardId: data.jobCardId ?? null,
      operatorId,
      shiftId,
      startTime: data.startTime,
      endTime: data.endTime ?? null,
      durationMin,
      reasonCategory: data.reasonCategory,
      description: data.description ?? null,
    }).returning({
      id: downtimeLogs.id,
      machineId: downtimeLogs.machineId,
      jobCardId: downtimeLogs.jobCardId,
      startTime: downtimeLogs.startTime,
      endTime: downtimeLogs.endTime,
      durationMin: downtimeLogs.durationMin,
      reasonCategory: downtimeLogs.reasonCategory,
    })
    return log
  },

  // ── Production Reports (F-PDN-01) ─────────────────────────────────────────

  getDailyProductionReport: async (params: { machineId?: string; date?: string }) => {
    const { target, start, end } = dayWindow(params.date)

    const conditions = [gte(pieceLogs.loggedAt, start), lte(pieceLogs.loggedAt, end)]
    if (params.machineId) conditions.push(eq(jobCards.machineId, params.machineId))

    const rows = await db
      .select({ loggedAt: pieceLogs.loggedAt, goodQty: pieceLogs.goodQty, rejectQty: pieceLogs.rejectQty })
      .from(pieceLogs)
      .innerJoin(jobCards, eq(pieceLogs.jobCardId, jobCards.id))
      .where(and(...conditions))
      .orderBy(pieceLogs.loggedAt)

    const hourlyMap = new Map(SHIFT_HOURS.map(slot => [slot, { goodQty: 0, rejectQty: 0 }]))
    for (const row of rows) {
      const bucket = hourlyMap.get(slotKeyFor(row.loggedAt))
      if (!bucket) continue
      bucket.goodQty += Number(row.goodQty)
      bucket.rejectQty += Number(row.rejectQty)
    }

    const hourlySlots = SHIFT_HOURS.map(slot => {
      const b = hourlyMap.get(slot)!
      return { slot, goodQty: b.goodQty, rejectQty: b.rejectQty, totalQty: b.goodQty + b.rejectQty }
    })

    const goodQty = hourlySlots.reduce((s, r) => s + r.goodQty, 0)
    const rejectQty = hourlySlots.reduce((s, r) => s + r.rejectQty, 0)
    const totalQty = goodQty + rejectQty

    return {
      date: target.toISOString().split('T')[0],
      machineId: params.machineId,
      hourlySlots,
      maxSlotQty: Math.max(1, ...hourlySlots.map(s => s.totalQty)),
      totals: { goodQty, rejectQty, totalQty, rejectionPct: pct(rejectQty, totalQty) },
    }
  },

  // ── Downtime Report (F-IDLE) ───────────────────────────────────────────────

  getDowntimeReport: async (params: { machineId?: string; date?: string; shiftId?: string }) => {
    const { target, start, end } = dayWindow(params.date)

    const conditions = [gte(downtimeLogs.startTime, start), lte(downtimeLogs.startTime, end)]
    if (params.machineId) conditions.push(eq(downtimeLogs.machineId, params.machineId))
    if (params.shiftId) conditions.push(eq(downtimeLogs.shiftId, params.shiftId))

    const rows = await db
      .select({
        id: downtimeLogs.id,
        machineCode: machines.code,
        machineName: machines.name,
        startTime: downtimeLogs.startTime,
        endTime: downtimeLogs.endTime,
        durationMin: downtimeLogs.durationMin,
        reasonCategory: downtimeLogs.reasonCategory,
        description: downtimeLogs.description,
      })
      .from(downtimeLogs)
      .leftJoin(machines, eq(downtimeLogs.machineId, machines.id))
      .where(and(...conditions))
      .orderBy(downtimeLogs.startTime)

    const byCategory = Object.fromEntries(DOWNTIME_CATEGORIES.map(c => [c, 0])) as Record<DowntimeReason, number>
    const grid = new Map(SHIFT_HOURS.map(slot => [slot, Object.fromEntries(DOWNTIME_CATEGORIES.map(c => [c, 0])) as Record<DowntimeReason, number>]))

    for (const row of rows) {
      const mins = Number(row.durationMin ?? 0)
      byCategory[row.reasonCategory] += mins
      const cell = grid.get(slotKeyFor(row.startTime))
      if (cell) cell[row.reasonCategory] += mins
    }

    const roundAll = (r: Record<DowntimeReason, number>) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, round(v)])) as Record<DowntimeReason, number>

    const totalDowntimeMin = round(Object.values(byCategory).reduce((s, v) => s + v, 0))

    return {
      date: target.toISOString().split('T')[0],
      machineId: params.machineId,
      rows,
      byCategory: roundAll(byCategory),
      byCategoryHrs: Object.fromEntries(Object.entries(byCategory).map(([k, v]) => [k, round(v / 60)])),
      hourlyGrid: SHIFT_HOURS.map(slot => {
        const cell = grid.get(slot)!
        return { slot, ...roundAll(cell), total: round(Object.values(cell).reduce((s, v) => s + v, 0)) }
      }),
      categories: DOWNTIME_CATEGORIES,
      totalDowntimeMin,
      totalDowntimeHrs: round(totalDowntimeMin / 60),
    }
  },
}
