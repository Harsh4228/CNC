import { eq, and, desc, sql, gte, lte } from 'drizzle-orm'
import { db } from '../config/database'
import {
  jobCards, jobCardLogs, pieceLogs, pieceRejectLog,
  downtimeLogs, toolConsumptionLogs, machines, employees,
  routingOperations, operationTools, tools, ncr,
  maintenanceTickets,
  workOrders, items, operations, shifts, users,
} from '../db/schema'
import { generateNumber } from '../utils/numberSequence'
import { AppError } from '../middleware/errorHandler'
import { emitToRoom } from '../sockets'
import { createNotification } from './notifications.service'
import { storesService } from './stores.service'

export const shopfloorService = {
  // ── Internal helpers ────────────────────────────────────────────────────────

  async resolveShiftId(employeeId: string): Promise<string> {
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

  async resolveEmployeeId(userId: string): Promise<string | null> {
    const [u] = await db.select({ employeeId: users.employeeId })
      .from(users).where(eq(users.id, userId)).limit(1)
    return u?.employeeId ?? null
  },

  async getAvailableJobs() {
    return db
      .select({
        id: jobCards.id,
        jcNo: jobCards.jcNo,
        status: jobCards.status,
        plannedQty: jobCards.plannedQty,
        goodQty: jobCards.goodQty,
        rejectQty: jobCards.rejectQty,
        machineId: jobCards.machineId,
        operatorId: jobCards.operatorId,
        startedAt: jobCards.startedAt,
        sequence: jobCards.sequence,
        machineName: machines.name,
        machineCode: machines.code,
        operationName: operations.name,
        itemName: items.name,
        itemCode: items.code,
        woNo: workOrders.woNo,
        woId: workOrders.id,
        priority: workOrders.priority,
        dueDate: workOrders.dueDate,
      })
      .from(jobCards)
      .leftJoin(machines, eq(jobCards.machineId, machines.id))
      .leftJoin(operations, eq(jobCards.operationId, operations.id))
      .leftJoin(workOrders, eq(jobCards.woId, workOrders.id))
      .leftJoin(items, eq(workOrders.itemId, items.id))
      .where(sql`${jobCards.status} IN ('PENDING', 'ASSIGNED')`)
      .orderBy(jobCards.createdAt)
  },

  async resolveQrCode(qrCode: string) {
    // QR code contains job card number in URL format
    const jcNo = qrCode.includes('/') ? qrCode.split('/').pop()! : qrCode

    const [jc] = await db
      .select()
      .from(jobCards)
      .where(eq(jobCards.jcNo, jcNo))
      .limit(1)

    if (!jc) throw new AppError('Job card not found for this QR code', 404)

    // Get machine and operator info
    let machine = null
    let operator = null

    if (jc.machineId) {
      const [m] = await db.select().from(machines).where(eq(machines.id, jc.machineId)).limit(1)
      machine = m
    }
    if (jc.operatorId) {
      const [e] = await db.select().from(employees).where(eq(employees.id, jc.operatorId)).limit(1)
      operator = e
    }

    return { ...jc, machine, operator }
  },

  async startJobCard(id: string, operatorId: string, machineId?: string, shiftId?: string) {
    const [jc] = await db.select().from(jobCards).where(eq(jobCards.id, id)).limit(1)
    if (!jc) throw new AppError('Job card not found', 404)
    if (!['PENDING', 'ASSIGNED', 'PAUSED'].includes(jc.status)) {
      throw new AppError(`Cannot start job card in ${jc.status} status`, 400)
    }

    const resolvedMachineId = machineId ?? jc.machineId
    if (!resolvedMachineId) throw new AppError('No machine assigned to this job card. Please select a machine.', 400)

    const resolvedShiftId = shiftId ?? await shopfloorService.resolveShiftId(operatorId)

    await db
      .update(jobCards)
      .set({
        status: 'IN_PROGRESS',
        startedAt: jc.startedAt ?? new Date(),
        operatorId: jc.operatorId ?? operatorId,
        machineId: jc.machineId ?? resolvedMachineId,
      })
      .where(eq(jobCards.id, id))

    await db.insert(jobCardLogs).values({
      jobCardId: id,
      operatorId,
      machineId: resolvedMachineId,
      shiftId: resolvedShiftId,
      action: 'START',
      timestamp: new Date(),
    })

    await db.update(machines).set({ currentStatus: 'RUNNING' }).where(eq(machines.id, resolvedMachineId))

    emitToRoom('shopfloor', 'job-started', { jobCardId: id, machineId: resolvedMachineId, operatorId })
    emitToRoom('dashboard', 'job-started', { jobCardId: id })

    return { jobCardId: id, status: 'IN_PROGRESS' }
  },

  async pauseJobCard(id: string, operatorId: string, machineId?: string, shiftId?: string, reasonCategory?: string, description?: string) {
    const [jc] = await db.select().from(jobCards).where(eq(jobCards.id, id)).limit(1)
    if (!jc) throw new AppError('Job card not found', 404)

    const resolvedMachineId = machineId ?? jc.machineId
    if (!resolvedMachineId) throw new AppError('No machine assigned to this job card', 400)
    const resolvedShiftId = shiftId ?? await shopfloorService.resolveShiftId(operatorId)
    const resolvedReason = (reasonCategory ?? 'OTHER') as typeof downtimeLogs.$inferSelect['reasonCategory']

    await db.update(jobCards).set({ status: 'PAUSED' }).where(eq(jobCards.id, id))

    await db.insert(jobCardLogs).values({
      jobCardId: id,
      operatorId,
      machineId: resolvedMachineId,
      shiftId: resolvedShiftId,
      action: 'PAUSE',
      timestamp: new Date(),
      notes: description,
    })

    // Log downtime
    let maintenanceTicketId: string | undefined
    const [downtimeLog] = await db.insert(downtimeLogs).values({
      jobCardId: id,
      machineId: resolvedMachineId,
      operatorId,
      shiftId: resolvedShiftId,
      startTime: new Date(),
      reasonCategory: resolvedReason,
      description,
    }).returning()

    // If BREAKDOWN: auto-create maintenance ticket
    if (resolvedReason === 'BREAKDOWN') {
      const ticketNo = await generateNumber('MAINTENANCE')
      const [ticket] = await db.insert(maintenanceTickets).values({
        ticketNo,
        machineId: resolvedMachineId,
        ticketType: 'BREAKDOWN',
        reportedBy: operatorId,
        priority: 'HIGH',
        status: 'OPEN',
        description: `Auto-created from Job Card ${jc.jcNo}: ${description ?? ''}`,
        downtimeLogId: downtimeLog.id,
      }).returning()
      maintenanceTicketId = ticket.id

      // Update maintenance ticket reference in downtime log
      await db
        .update(downtimeLogs)
        .set({ maintenanceTicketId: ticket.id })
        .where(eq(downtimeLogs.id, downtimeLog.id))

      await db.update(machines).set({ currentStatus: 'BREAKDOWN' }).where(eq(machines.id, resolvedMachineId))

      emitToRoom('maintenance', 'breakdown-reported', { machineId: resolvedMachineId, ticketId: ticket.id })
      emitToRoom('dashboard', 'breakdown-reported', { machineId: resolvedMachineId, jcNo: jc.jcNo })

      await createNotification(null, 'BREAKDOWN', 'Machine Breakdown', `Machine breakdown reported for Job Card ${jc.jcNo}`)
    } else {
      await db.update(machines).set({ currentStatus: 'IDLE' }).where(eq(machines.id, resolvedMachineId))
    }

    emitToRoom('shopfloor', 'machine-status-changed', { machineId: resolvedMachineId, status: resolvedReason === 'BREAKDOWN' ? 'BREAKDOWN' : 'IDLE' })

    return { jobCardId: id, status: 'PAUSED', downtimeId: downtimeLog.id, maintenanceTicketId }
  },

  async resumeJobCard(id: string, operatorId: string, machineId?: string, shiftId?: string) {
    const [jc] = await db.select().from(jobCards).where(eq(jobCards.id, id)).limit(1)
    if (!jc) throw new AppError('Job card not found', 404)

    const resolvedMachineId = machineId ?? jc.machineId
    if (!resolvedMachineId) throw new AppError('No machine assigned to this job card', 400)
    const resolvedShiftId = shiftId ?? await shopfloorService.resolveShiftId(operatorId)

    // Close any open downtime log
    const [openDowntime] = await db
      .select()
      .from(downtimeLogs)
      .where(and(eq(downtimeLogs.jobCardId, id), sql`${downtimeLogs.endTime} IS NULL`))
      .limit(1)

    if (openDowntime) {
      const endTime = new Date()
      const durationMin = (endTime.getTime() - openDowntime.startTime.getTime()) / 60000
      await db
        .update(downtimeLogs)
        .set({ endTime, durationMin: String(durationMin.toFixed(2)) })
        .where(eq(downtimeLogs.id, openDowntime.id))
    }

    await db.update(jobCards).set({ status: 'IN_PROGRESS' }).where(eq(jobCards.id, id))
    await db.insert(jobCardLogs).values({ jobCardId: id, operatorId, machineId: resolvedMachineId, shiftId: resolvedShiftId, action: 'RESUME', timestamp: new Date() })
    await db.update(machines).set({ currentStatus: 'RUNNING' }).where(eq(machines.id, resolvedMachineId))

    emitToRoom('shopfloor', 'machine-status-changed', { machineId: resolvedMachineId, status: 'RUNNING' })
    return { jobCardId: id, status: 'IN_PROGRESS' }
  },

  async stopJobCard(id: string, operatorId: string, machineId?: string, shiftId?: string) {
    const [jc] = await db.select().from(jobCards).where(eq(jobCards.id, id)).limit(1)
    if (!jc) throw new AppError('Job card not found', 404)

    const resolvedMachineId = machineId ?? jc.machineId
    if (!resolvedMachineId) throw new AppError('No machine assigned to this job card', 400)
    const resolvedShiftId = shiftId ?? await shopfloorService.resolveShiftId(operatorId)

    const completedAt = new Date()
    await db.update(jobCards).set({ status: 'COMPLETED', completedAt }).where(eq(jobCards.id, id))
    await db.insert(jobCardLogs).values({ jobCardId: id, operatorId, machineId: resolvedMachineId, shiftId: resolvedShiftId, action: 'COMPLETE', timestamp: completedAt })
    await db.update(machines).set({ currentStatus: 'IDLE' }).where(eq(machines.id, resolvedMachineId))

    emitToRoom('shopfloor', 'machine-status-changed', { machineId: resolvedMachineId, status: 'IDLE' })
    emitToRoom('dashboard', 'job-completed', { jobCardId: id })

    return { jobCardId: id, status: 'COMPLETED' }
  },

  async logPieces(id: string, operatorId: string, shiftId: string | undefined, goodQty: number, rejectQty: number, rejectReasons?: string[]) {
    const [jc] = await db.select().from(jobCards).where(eq(jobCards.id, id)).limit(1)
    if (!jc) throw new AppError('Job card not found', 404)

    const resolvedShiftId = shiftId ?? await shopfloorService.resolveShiftId(operatorId)

    const [pieceLog] = await db.insert(pieceLogs).values({
      jobCardId: id,
      operatorId,
      shiftId: resolvedShiftId,
      goodQty: String(goodQty),
      rejectQty: String(rejectQty),
    }).returning()

    // Update job card totals
    await db
      .update(jobCards)
      .set({
        goodQty: sql`${jobCards.goodQty} + ${goodQty}`,
        rejectQty: sql`${jobCards.rejectQty} + ${rejectQty}`,
      })
      .where(eq(jobCards.id, id))

    // Create NCR for rejections (reason codes stored in description)
    if (rejectQty > 0 && rejectReasons?.length) {
      await db.insert(pieceRejectLog).values(
        rejectReasons.map(r => ({
          pieceLogId: pieceLog.id,
          rejectReasonId: r,
          qty: String(Math.ceil(rejectQty / rejectReasons.length)),
        }))
      )

      // Create NCR with reason codes in description
      const ncrNo = await generateNumber('NCR')
      await db.insert(ncr).values({
        ncrNo,
        jobCardId: id,
        qty: String(rejectQty),
        description: `Rejection logged from Job Card ${jc.jcNo}. Reasons: ${rejectReasons.join(', ')}`,
        createdBy: operatorId,
      })
    }

    // Decrement tool life
    if (jc.routingOperationId) {
      const opTools = await db
        .select()
        .from(operationTools)
        .where(eq(operationTools.routingOperationId, jc.routingOperationId))

      for (const opTool of opTools) {
        const [tool] = await db.select().from(tools).where(eq(tools.id, opTool.toolId)).limit(1)
        if (tool) {
          const piecesUsed = goodQty + rejectQty
          const newLife = Math.max(0, Number(tool.currentLifeRemaining) - piecesUsed)
          await db.update(tools).set({ currentLifeRemaining: String(newLife) }).where(eq(tools.id, tool.id))
          await db.insert(toolConsumptionLogs).values({
            jobCardId: id,
            toolId: tool.id,
            piecesConsumed: String(piecesUsed),
            lifeRemainingAfter: String(newLife),
          })

          // Alert if tool life is low
          if (newLife < 10) {
            await createNotification(null, 'TOOL_LOW_LIFE', 'Tool Life Low', `Tool ${tool.code} has only ${newLife} pieces of life remaining`)
          }
        }
      }
    }

    // Update piece-level traceability (non-fatal — pieces may not exist yet)
    try {
      await storesService.updatePiecesFromLog(id, goodQty, rejectQty, rejectReasons?.[0] ?? null, operatorId)
    } catch {
      // best-effort
    }

    return { pieceLogId: pieceLog.id, goodQty, rejectQty }
  },

  async getJobCardStatus(id: string) {
    const [jc] = await db.select().from(jobCards).where(eq(jobCards.id, id)).limit(1)
    if (!jc) throw new AppError('Job card not found', 404)

    const [logs, pieceLs] = await Promise.all([
      db.select().from(jobCardLogs).where(eq(jobCardLogs.jobCardId, id)).orderBy(desc(jobCardLogs.timestamp)),
      db.select().from(pieceLogs).where(eq(pieceLogs.jobCardId, id)).orderBy(desc(pieceLogs.loggedAt)),
    ])

    let runningMinutes = 0
    if (jc.startedAt && jc.status === 'IN_PROGRESS') {
      runningMinutes = (Date.now() - jc.startedAt.getTime()) / 60000
    }

    return { ...jc, runningMinutes: Math.round(runningMinutes), logs, pieceLogs: pieceLs }
  },

  async getMyCompletedToday(operatorId: string) {
    const todayStart = new Date()
    todayStart.setHours(0, 0, 0, 0)

    return db
      .select({
        id: jobCards.id,
        jcNo: jobCards.jcNo,
        plannedQty: jobCards.plannedQty,
        goodQty: jobCards.goodQty,
        rejectQty: jobCards.rejectQty,
        completedAt: jobCards.completedAt,
        machineName: machines.name,
        operationName: operations.name,
        itemName: items.name,
        woNo: workOrders.woNo,
      })
      .from(jobCards)
      .leftJoin(machines, eq(jobCards.machineId, machines.id))
      .leftJoin(operations, eq(jobCards.operationId, operations.id))
      .leftJoin(workOrders, eq(jobCards.woId, workOrders.id))
      .leftJoin(items, eq(workOrders.itemId, items.id))
      .where(and(
        eq(jobCards.operatorId, operatorId),
        eq(jobCards.status, 'COMPLETED'),
        sql`${jobCards.completedAt} >= ${todayStart}`
      ))
      .orderBy(desc(jobCards.completedAt))
  },

  async logDowntime(data: typeof downtimeLogs.$inferInsert) {
    const [log] = await db.insert(downtimeLogs).values(data).returning()
    return log
  },

  async getMyJobs(operatorId: string) {
    return db
      .select({
        id: jobCards.id,
        jcNo: jobCards.jcNo,
        status: jobCards.status,
        plannedQty: jobCards.plannedQty,
        goodQty: jobCards.goodQty,
        rejectQty: jobCards.rejectQty,
        startedAt: jobCards.startedAt,
        materialLotId: jobCards.materialLotId,
        machineName: machines.name,
        operationName: operations.name,
        itemName: items.name,
        woNo: workOrders.woNo,
      })
      .from(jobCards)
      .leftJoin(machines, eq(jobCards.machineId, machines.id))
      .leftJoin(operations, eq(jobCards.operationId, operations.id))
      .leftJoin(workOrders, eq(jobCards.woId, workOrders.id))
      .leftJoin(items, eq(workOrders.itemId, items.id))
      .where(and(
        eq(jobCards.operatorId, operatorId),
        sql`${jobCards.status} IN ('PENDING', 'ASSIGNED', 'IN_PROGRESS', 'PAUSED')`
      ))
  },

  async getMachineCurrentJob(machineId: string) {
    const [jc] = await db
      .select()
      .from(jobCards)
      .where(and(
        eq(jobCards.machineId, machineId),
        eq(jobCards.status, 'IN_PROGRESS')
      ))
      .limit(1)

    return jc ?? null
  },

  // ── Production Reports (F-PDN-01) ─────────────────────────────────────────

  async getDailyProductionReport(params: { machineId?: string; date?: string }) {
    const targetDate = params.date ? new Date(params.date) : new Date()
    const dayStart = new Date(targetDate)
    dayStart.setHours(0, 0, 0, 0)
    const dayEnd = new Date(targetDate)
    dayEnd.setHours(23, 59, 59, 999)

    const conditions = [
      gte(pieceLogs.loggedAt, dayStart),
      lte(pieceLogs.loggedAt, dayEnd),
    ]
    if (params.machineId) {
      conditions.push(eq(jobCards.machineId, params.machineId))
    }

    const rows = await db
      .select({
        loggedAt: pieceLogs.loggedAt,
        goodQty: pieceLogs.goodQty,
        rejectQty: pieceLogs.rejectQty,
        machineId: jobCards.machineId,
        machineCode: machines.code,
        machineName: machines.name,
        jcNo: jobCards.jcNo,
        operatorName: employees.name,
      })
      .from(pieceLogs)
      .innerJoin(jobCards, eq(pieceLogs.jobCardId, jobCards.id))
      .leftJoin(machines, eq(jobCards.machineId, machines.id))
      .leftJoin(employees, eq(pieceLogs.operatorId, employees.id))
      .where(and(...conditions))
      .orderBy(pieceLogs.loggedAt)

    // Aggregate into hourly slots (08:30 shift start)
    const SHIFT_HOURS = [
      '08:30', '09:30', '10:30', '11:30', '12:30', '13:30',
      '14:30', '15:30', '16:30', '17:30', '18:30', '19:30',
      '20:30', '21:30', '22:30', '23:30', '00:30', '01:30',
      '02:30', '03:30', '04:30', '05:30', '06:30',
    ]

    const hourlyMap = new Map<string, { goodQty: number; rejectQty: number }>()
    for (const slot of SHIFT_HOURS) {
      hourlyMap.set(slot, { goodQty: 0, rejectQty: 0 })
    }

    for (const row of rows) {
      const h = row.loggedAt.getHours()
      const m = row.loggedAt.getMinutes()
      // Find which 1-hour slot this belongs to (floor to :30 boundary)
      const slotMinutes = m >= 30 ? h * 60 + 30 : ((h - 1 + 24) % 24) * 60 + 30
      const slotH = Math.floor(slotMinutes / 60) % 24
      const slotM = slotMinutes % 60
      const slotKey = `${String(slotH).padStart(2, '0')}:${String(slotM).padStart(2, '0')}`
      const existing = hourlyMap.get(slotKey) ?? { goodQty: 0, rejectQty: 0 }
      existing.goodQty += Number(row.goodQty)
      existing.rejectQty += Number(row.rejectQty)
      hourlyMap.set(slotKey, existing)
    }

    const hourlySlots = SHIFT_HOURS.map(slot => ({
      slot,
      goodQty: hourlyMap.get(slot)?.goodQty ?? 0,
      rejectQty: hourlyMap.get(slot)?.rejectQty ?? 0,
    }))

    const totals = {
      goodQty: rows.reduce((s, r) => s + Number(r.goodQty), 0),
      rejectQty: rows.reduce((s, r) => s + Number(r.rejectQty), 0),
    }

    return {
      date: targetDate.toISOString().split('T')[0],
      machineId: params.machineId,
      hourlySlots,
      totals,
      rawLogs: rows,
    }
  },

  // ── Downtime Report (F-IDLE) ───────────────────────────────────────────────

  async getDowntimeReport(params: { machineId?: string; date?: string; shiftId?: string }) {
    const targetDate = params.date ? new Date(params.date) : new Date()
    const dayStart = new Date(targetDate)
    dayStart.setHours(0, 0, 0, 0)
    const dayEnd = new Date(targetDate)
    dayEnd.setHours(23, 59, 59, 999)

    const conditions = [
      gte(downtimeLogs.startTime, dayStart),
      lte(downtimeLogs.startTime, dayEnd),
    ]
    if (params.machineId) conditions.push(eq(downtimeLogs.machineId, params.machineId))
    if (params.shiftId) conditions.push(eq(downtimeLogs.shiftId, params.shiftId))

    const rows = await db
      .select({
        id: downtimeLogs.id,
        machineId: downtimeLogs.machineId,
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

    // Group by reason category
    const byCategory: Record<string, number> = {}
    for (const row of rows) {
      const cat = row.reasonCategory
      byCategory[cat] = (byCategory[cat] ?? 0) + Number(row.durationMin ?? 0)
    }

    // Hourly breakdown (same 23-slot shift grid)
    const SHIFT_HOURS = [
      '08:30', '09:30', '10:30', '11:30', '12:30', '13:30',
      '14:30', '15:30', '16:30', '17:30', '18:30', '19:30',
      '20:30', '21:30', '22:30', '23:30', '00:30', '01:30',
      '02:30', '03:30', '04:30', '05:30', '06:30',
    ]

    const CATEGORIES = ['BREAKDOWN', 'NO_MATERIAL', 'POWER_CUT', 'CHANGEOVER', 'WAITING_INSPECTION', 'NO_OPERATOR', 'PLANNED_MAINTENANCE', 'OTHER']

    type HourlyRow = Record<string, number>
    const hourlyGrid: Record<string, HourlyRow> = {}
    for (const slot of SHIFT_HOURS) {
      hourlyGrid[slot] = {}
      for (const cat of CATEGORIES) hourlyGrid[slot][cat] = 0
    }

    for (const row of rows) {
      const h = row.startTime.getHours()
      const m = row.startTime.getMinutes()
      const slotMinutes = m >= 30 ? h * 60 + 30 : ((h - 1 + 24) % 24) * 60 + 30
      const slotH = Math.floor(slotMinutes / 60) % 24
      const slotM = slotMinutes % 60
      const slotKey = `${String(slotH).padStart(2, '0')}:${String(slotM).padStart(2, '0')}`
      if (hourlyGrid[slotKey]) {
        hourlyGrid[slotKey][row.reasonCategory] = (hourlyGrid[slotKey][row.reasonCategory] ?? 0) + Number(row.durationMin ?? 0)
      }
    }

    return {
      date: targetDate.toISOString().split('T')[0],
      machineId: params.machineId,
      rows: rows,
      byCategory,
      hourlyGrid: SHIFT_HOURS.map(slot => ({ slot, ...hourlyGrid[slot] })),
      categories: CATEGORIES,
      totalDowntimeMin: Object.values(byCategory).reduce((s, v) => s + v, 0),
    }
  },
}
