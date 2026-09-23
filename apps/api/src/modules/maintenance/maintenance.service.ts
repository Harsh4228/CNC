import { eq, and, count, desc, lt, lte, gte, ilike, or, sql, SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { db } from '@/config/database'
import {
  maintenanceTickets, maintenanceWorkLogs, spareParts, sparePartTransactions,
  machinePmSchedules, machines, employees, downtimeLogs, users,
} from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import { addDays } from 'date-fns'
import type {
  ListTicketsQuery, CreateTicketBody, UpdateTicketBody, WorkLogBody, CreatePmBody, UpdatePmBody,
  ListPmQuery, CreateSparePartBody, UpdateSparePartBody, ListSparePartsQuery,
} from './maintenance.validators'

type TicketStatus = typeof maintenanceTickets.$inferSelect['status']

const DAY_MS = 1000 * 60 * 60 * 24
const round = (v: number, dp = 2) => Math.round(v * 10 ** dp) / 10 ** dp
const where = (conditions: SQL[]) => (conditions.length ? and(...conditions) : undefined)

const reporter = alias(employees, 'reporter')
const technician = alias(employees, 'technician')

// ── PM helpers ───────────────────────────────────────────────────────────────

const pmDue = (nextDueAt: Date | null) => {
  const now = Date.now()
  const daysUntilDue = nextDueAt ? Math.ceil((nextDueAt.getTime() - now) / DAY_MS) : null
  return {
    isOverdue: !!nextDueAt && nextDueAt.getTime() < now,
    daysUntilDue,
    isDueThisWeek: daysUntilDue !== null && daysUntilDue >= 0 && daysUntilDue <= 7,
  }
}

const pmColumns = {
  id: machinePmSchedules.id,
  machineId: machinePmSchedules.machineId,
  pmType: machinePmSchedules.pmType,
  frequencyDays: machinePmSchedules.frequencyDays,
  lastDoneAt: machinePmSchedules.lastDoneAt,
  nextDueAt: machinePmSchedules.nextDueAt,
  isActive: machinePmSchedules.isActive,
}

// ── Spare part helpers ───────────────────────────────────────────────────────

const sparePartColumns = {
  id: spareParts.id,
  code: spareParts.code,
  partNo: spareParts.partNo,
  name: spareParts.name,
  machineId: spareParts.machineId,
  unit: spareParts.unit,
  quantity: spareParts.quantity,
  minQuantity: spareParts.minQuantity,
  storageLocation: spareParts.storageLocation,
  unitCost: spareParts.unitCost,
  supplier: spareParts.supplier,
}

type SparePartRow = { quantity: string; minQuantity: string | null; unitCost: string | null }

/** Numeric strings → numbers plus the computed stock flags / value the page displays. */
const withStock = <T extends SparePartRow>(p: T) => {
  const quantity = Number(p.quantity ?? 0)
  const minQuantity = p.minQuantity === null ? null : Number(p.minQuantity)
  return {
    ...p,
    quantity,
    minQuantity,
    unitCost: p.unitCost === null ? null : Number(p.unitCost),
    isLowStock: minQuantity !== null && quantity <= minQuantity,
    stockValue: round(quantity * Number(p.unitCost ?? 0)),
  }
}

const lowStockSql = sql`${spareParts.minQuantity} IS NOT NULL AND ${spareParts.quantity} <= ${spareParts.minQuantity}`

const findSparePart = async (id: string) => {
  const [part] = await db
    .select({ id: spareParts.id, quantity: spareParts.quantity, unitCost: spareParts.unitCost, isActive: spareParts.isActive })
    .from(spareParts)
    .where(eq(spareParts.id, id))
    .limit(1)
  if (!part || !part.isActive) throw new AppError('Spare part not found', 404)
  return part
}

/** Atomically moves stock; a decrement never takes quantity below zero. */
const moveStock = async (id: string, delta: number) => {
  const [updated] = await db
    .update(spareParts)
    .set({ quantity: sql`${spareParts.quantity} + ${delta}` })
    .where(delta < 0
      ? and(eq(spareParts.id, id), sql`${spareParts.quantity} >= ${-delta}`)
      : eq(spareParts.id, id))
    .returning(sparePartColumns)
  if (!updated) throw new AppError('Insufficient spare part quantity', 400)
  return updated
}

// ── Ticket helpers ───────────────────────────────────────────────────────────

const ticketStatusGuard = async (id: string, allowed: TicketStatus[], action: string) => {
  const [t] = await db
    .select({ status: maintenanceTickets.status, machineId: maintenanceTickets.machineId })
    .from(maintenanceTickets)
    .where(eq(maintenanceTickets.id, id))
    .limit(1)
  if (!t) throw new AppError('Maintenance ticket not found', 404)
  if (!allowed.includes(t.status)) throw new AppError(`Cannot ${action} a ticket in ${t.status} status`, 400)
  return t
}

const ticketSummaryColumns = {
  id: maintenanceTickets.id,
  ticketNo: maintenanceTickets.ticketNo,
  status: maintenanceTickets.status,
  machineId: maintenanceTickets.machineId,
}

export const maintenanceService = {
  resolveEmployeeId: async (userId: string): Promise<string | null> => {
    const [u] = await db.select({ employeeId: users.employeeId }).from(users).where(eq(users.id, userId)).limit(1)
    return u?.employeeId ?? null
  },

  // ── Tickets ─────────────────────────────────────────────────────────────────

  listTickets: async (params: ListTicketsQuery & { reportedBy?: string }) => {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    // Scope filters (machine / reporter / search / type) drive both the list and the KPI counts
    const scope: SQL[] = []
    if (params.machineId) scope.push(eq(maintenanceTickets.machineId, params.machineId))
    if (params.reportedBy) scope.push(eq(maintenanceTickets.reportedBy, params.reportedBy))
    if (params.ticketType) scope.push(eq(maintenanceTickets.ticketType, params.ticketType))
    if (params.search) {
      const s = `%${params.search}%`
      scope.push(or(ilike(maintenanceTickets.ticketNo, s), ilike(maintenanceTickets.description, s))!)
    }
    const conditions = [...scope]
    if (params.status) conditions.push(eq(maintenanceTickets.status, params.status))
    if (params.priority) conditions.push(eq(maintenanceTickets.priority, params.priority))

    const tickets = await db
      .select({
        id: maintenanceTickets.id,
        ticketNo: maintenanceTickets.ticketNo,
        machineId: maintenanceTickets.machineId,
        ticketType: maintenanceTickets.ticketType,
        reportedAt: maintenanceTickets.reportedAt,
        priority: maintenanceTickets.priority,
        status: maintenanceTickets.status,
        description: maintenanceTickets.description,
        resolution: maintenanceTickets.resolution,
        createdAt: maintenanceTickets.createdAt,
        machineName: machines.name,
        machineCode: machines.code,
        assignedToName: employees.name,
      })
      .from(maintenanceTickets)
      .leftJoin(machines, eq(maintenanceTickets.machineId, machines.id))
      .leftJoin(employees, eq(maintenanceTickets.assignedTo, employees.id))
      .where(where(conditions))
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(maintenanceTickets.createdAt))

    const [[{ total }], [agg]] = await Promise.all([
      db.select({ total: count() }).from(maintenanceTickets).where(where(conditions)),
      db
        .select({
          open: sql<number>`COUNT(*) FILTER (WHERE ${maintenanceTickets.status} = 'OPEN')::int`,
          inProgress: sql<number>`COUNT(*) FILTER (WHERE ${maintenanceTickets.status} = 'IN_PROGRESS')::int`,
          resolved: sql<number>`COUNT(*) FILTER (WHERE ${maintenanceTickets.status} IN ('RESOLVED', 'CLOSED'))::int`,
          critical: sql<number>`COUNT(*) FILTER (WHERE ${maintenanceTickets.priority} = 'CRITICAL' AND ${maintenanceTickets.status} NOT IN ('RESOLVED', 'CLOSED'))::int`,
        })
        .from(maintenanceTickets)
        .where(where(scope)),
    ])

    return {
      items: tickets,
      total: Number(total),
      page,
      pageSize,
      summary: {
        open: Number(agg.open),
        inProgress: Number(agg.inProgress),
        resolved: Number(agg.resolved),
        critical: Number(agg.critical),
      },
    }
  },

  getTicket: async (id: string) => {
    const [ticket] = await db
      .select({
        id: maintenanceTickets.id,
        ticketNo: maintenanceTickets.ticketNo,
        machineId: maintenanceTickets.machineId,
        ticketType: maintenanceTickets.ticketType,
        reportedAt: maintenanceTickets.reportedAt,
        priority: maintenanceTickets.priority,
        status: maintenanceTickets.status,
        description: maintenanceTickets.description,
        resolution: maintenanceTickets.resolution,
        createdAt: maintenanceTickets.createdAt,
        machineName: machines.name,
        machineCode: machines.code,
        reportedByName: reporter.name,
        assignedToName: employees.name,
        downtimeMin: downtimeLogs.durationMin,
      })
      .from(maintenanceTickets)
      .leftJoin(machines, eq(maintenanceTickets.machineId, machines.id))
      .leftJoin(reporter, eq(maintenanceTickets.reportedBy, reporter.id))
      .leftJoin(employees, eq(maintenanceTickets.assignedTo, employees.id))
      .leftJoin(downtimeLogs, eq(maintenanceTickets.downtimeLogId, downtimeLogs.id))
      .where(eq(maintenanceTickets.id, id))
      .limit(1)
    if (!ticket) throw new AppError('Maintenance ticket not found', 404)

    const [logs, [parts]] = await Promise.all([
      db
        .select({
          id: maintenanceWorkLogs.id,
          technicianId: maintenanceWorkLogs.technicianId,
          technicianName: technician.name,
          startTime: maintenanceWorkLogs.startTime,
          endTime: maintenanceWorkLogs.endTime,
          workDone: maintenanceWorkLogs.workDone,
          notes: maintenanceWorkLogs.notes,
        })
        .from(maintenanceWorkLogs)
        .leftJoin(technician, eq(maintenanceWorkLogs.technicianId, technician.id))
        .where(eq(maintenanceWorkLogs.ticketId, id))
        .orderBy(maintenanceWorkLogs.startTime),
      db
        .select({
          sparePartsCost: sql<string>`COALESCE(SUM(${sparePartTransactions.qty} * COALESCE(${sparePartTransactions.unitCost}, 0)), 0)`,
        })
        .from(sparePartTransactions)
        .where(and(eq(sparePartTransactions.maintenanceTicketId, id), eq(sparePartTransactions.txnType, 'ISSUE'))),
    ])

    const workLogs = logs.map(l => ({
      ...l,
      durationMin: l.endTime ? Math.round((l.endTime.getTime() - l.startTime.getTime()) / 60000) : null,
    }))

    return {
      ...ticket,
      downtimeMin: ticket.downtimeMin === null ? null : round(Number(ticket.downtimeMin), 1),
      totalWorkMin: workLogs.reduce((s, l) => s + (l.durationMin ?? 0), 0),
      sparePartsCost: round(Number(parts?.sparePartsCost ?? 0)),
      workLogs,
    }
  },

  createTicket: async (data: CreateTicketBody, reportedBy: string | null) => {
    const ticketNo = await generateNumber('MAINTENANCE')
    const [ticket] = await db
      .insert(maintenanceTickets)
      .values({ ...data, ticketNo, reportedBy, status: 'OPEN' })
      .returning(ticketSummaryColumns)
    return ticket
  },

  updateTicket: async (id: string, data: UpdateTicketBody) => {
    const [ticket] = await db
      .update(maintenanceTickets)
      .set(data)
      .where(eq(maintenanceTickets.id, id))
      .returning(ticketSummaryColumns)
    if (!ticket) throw new AppError('Ticket not found', 404)
    return ticket
  },

  addWorkLog: async (ticketId: string, data: WorkLogBody) => {
    await ticketStatusGuard(ticketId, ['OPEN', 'IN_PROGRESS', 'ON_HOLD'], 'log work on')
    const [log] = await db
      .insert(maintenanceWorkLogs)
      .values({
        ticketId,
        technicianId: data.technicianId,
        workDone: data.workDone,
        notes: data.notes ?? null,
        sparePartsUsedJson: data.sparePartsUsedJson ?? null,
        startTime: data.startTime ?? new Date(),
        endTime: data.endTime ?? null,
      })
      .returning({
        id: maintenanceWorkLogs.id,
        technicianId: maintenanceWorkLogs.technicianId,
        startTime: maintenanceWorkLogs.startTime,
        endTime: maintenanceWorkLogs.endTime,
        workDone: maintenanceWorkLogs.workDone,
        notes: maintenanceWorkLogs.notes,
      })
    return log
  },

  startTicket: async (id: string) => {
    const t = await ticketStatusGuard(id, ['OPEN', 'ON_HOLD'], 'start')
    const [ticket] = await db
      .update(maintenanceTickets)
      .set({ status: 'IN_PROGRESS' })
      .where(eq(maintenanceTickets.id, id))
      .returning(ticketSummaryColumns)
    await db.update(machines).set({ currentStatus: 'MAINTENANCE' }).where(eq(machines.id, t.machineId))
    return ticket
  },

  resolveTicket: async (id: string, resolution: string) => {
    const t = await ticketStatusGuard(id, ['OPEN', 'IN_PROGRESS', 'ON_HOLD'], 'resolve')
    const [ticket] = await db
      .update(maintenanceTickets)
      .set({ status: 'RESOLVED', resolution })
      .where(eq(maintenanceTickets.id, id))
      .returning(ticketSummaryColumns)
    await db.update(machines).set({ currentStatus: 'IDLE' }).where(eq(machines.id, t.machineId))
    return ticket
  },

  closeTicket: async (id: string) => {
    await ticketStatusGuard(id, ['RESOLVED'], 'close')
    const [ticket] = await db
      .update(maintenanceTickets)
      .set({ status: 'CLOSED' })
      .where(eq(maintenanceTickets.id, id))
      .returning(ticketSummaryColumns)
    return ticket
  },

  // ── PM schedules ────────────────────────────────────────────────────────────

  listPmSchedules: async (params: ListPmQuery) => {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 50
    const offset = (page - 1) * pageSize

    const conditions = [eq(machinePmSchedules.isActive, true)]
    if (params.machineId) conditions.push(eq(machinePmSchedules.machineId, params.machineId))

    const now = new Date()
    const weekAhead = new Date(now.getTime() + 7 * DAY_MS)

    const [schedules, [agg]] = await Promise.all([
      db
        .select({ ...pmColumns, machineName: machines.name, machineCode: machines.code })
        .from(machinePmSchedules)
        .leftJoin(machines, eq(machinePmSchedules.machineId, machines.id))
        .where(and(...conditions))
        .limit(pageSize)
        .offset(offset)
        .orderBy(machinePmSchedules.nextDueAt),
      db
        .select({
          total: count(),
          overdue: sql<number>`COUNT(*) FILTER (WHERE ${lt(machinePmSchedules.nextDueAt, now)})::int`,
          dueThisWeek: sql<number>`COUNT(*) FILTER (WHERE ${gte(machinePmSchedules.nextDueAt, now)} AND ${lte(machinePmSchedules.nextDueAt, weekAhead)})::int`,
        })
        .from(machinePmSchedules)
        .where(and(...conditions)),
    ])

    return {
      items: schedules.map(s => ({ ...s, ...pmDue(s.nextDueAt) })),
      total: Number(agg.total),
      page,
      pageSize,
      summary: { total: Number(agg.total), overdue: Number(agg.overdue), dueThisWeek: Number(agg.dueThisWeek) },
    }
  },

  getOverduePmSchedules: async () => {
    const rows = await db
      .select({ ...pmColumns, machineName: machines.name, machineCode: machines.code })
      .from(machinePmSchedules)
      .leftJoin(machines, eq(machinePmSchedules.machineId, machines.id))
      .where(and(eq(machinePmSchedules.isActive, true), lte(machinePmSchedules.nextDueAt, new Date())))
      .orderBy(machinePmSchedules.nextDueAt)
    return rows.map(s => ({ ...s, ...pmDue(s.nextDueAt) }))
  },

  getPmSchedule: async (id: string) => {
    const [schedule] = await db
      .select({ ...pmColumns, machineName: machines.name, machineCode: machines.code })
      .from(machinePmSchedules)
      .leftJoin(machines, eq(machinePmSchedules.machineId, machines.id))
      .where(eq(machinePmSchedules.id, id))
      .limit(1)
    if (!schedule) throw new AppError('PM schedule not found', 404)
    return { ...schedule, ...pmDue(schedule.nextDueAt) }
  },

  createPmSchedule: async (data: CreatePmBody) => {
    const [schedule] = await db
      .insert(machinePmSchedules)
      .values({ ...data, nextDueAt: data.nextDueAt ?? null, isActive: true })
      .returning(pmColumns)
    return schedule
  },

  updatePmSchedule: async (id: string, data: UpdatePmBody) => {
    const [schedule] = await db
      .update(machinePmSchedules)
      .set(data)
      .where(eq(machinePmSchedules.id, id))
      .returning(pmColumns)
    if (!schedule) throw new AppError('PM schedule not found', 404)
    return schedule
  },

  deletePmSchedule: async (id: string) => {
    const [schedule] = await db
      .update(machinePmSchedules)
      .set({ isActive: false })
      .where(eq(machinePmSchedules.id, id))
      .returning({ id: machinePmSchedules.id })
    if (!schedule) throw new AppError('PM schedule not found', 404)
  },

  completePm: async (scheduleId: string) => {
    const [schedule] = await db
      .select({ frequencyDays: machinePmSchedules.frequencyDays, isActive: machinePmSchedules.isActive })
      .from(machinePmSchedules)
      .where(eq(machinePmSchedules.id, scheduleId))
      .limit(1)
    if (!schedule || !schedule.isActive) throw new AppError('PM schedule not found', 404)

    const now = new Date()
    const [updated] = await db
      .update(machinePmSchedules)
      .set({ lastDoneAt: now, nextDueAt: addDays(now, schedule.frequencyDays) })
      .where(eq(machinePmSchedules.id, scheduleId))
      .returning(pmColumns)
    return { ...updated, ...pmDue(updated.nextDueAt) }
  },

  // ── Spare parts ─────────────────────────────────────────────────────────────

  listSpareParts: async (params: ListSparePartsQuery) => {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const scope: SQL[] = [eq(spareParts.isActive, true)]
    if (params.machineId) scope.push(eq(spareParts.machineId, params.machineId))
    if (params.search) {
      const s = `%${params.search}%`
      scope.push(or(ilike(spareParts.name, s), ilike(spareParts.code, s), ilike(spareParts.partNo, s))!)
    }
    const conditions = params.lowStock ? [...scope, lowStockSql] : scope

    const [parts, [agg]] = await Promise.all([
      db
        .select(sparePartColumns)
        .from(spareParts)
        .where(and(...conditions))
        .orderBy(spareParts.name)
        .limit(pageSize)
        .offset(offset),
      db
        .select({
          total: count(),
          lowStock: sql<number>`COUNT(*) FILTER (WHERE ${lowStockSql})::int`,
          totalValue: sql<string>`COALESCE(SUM(${spareParts.quantity} * COALESCE(${spareParts.unitCost}, 0)), 0)`,
        })
        .from(spareParts)
        .where(and(...conditions)),
    ])

    return {
      items: parts.map(withStock),
      total: Number(agg.total),
      page,
      pageSize,
      summary: {
        totalParts: Number(agg.total),
        lowStock: Number(agg.lowStock),
        totalValue: round(Number(agg.totalValue)),
      },
    }
  },

  getSparePart: async (id: string) => {
    const [part] = await db.select(sparePartColumns).from(spareParts).where(eq(spareParts.id, id)).limit(1)
    if (!part) throw new AppError('Spare part not found', 404)
    return withStock(part)
  },

  createSparePart: async (data: CreateSparePartBody) => {
    const [part] = await db.insert(spareParts).values(data).returning(sparePartColumns)
    return withStock(part)
  },

  updateSparePart: async (id: string, data: UpdateSparePartBody) => {
    const { code, ...rest } = data
    const [part] = await db
      .update(spareParts)
      .set(code ? { ...rest, code } : rest)
      .where(eq(spareParts.id, id))
      .returning(sparePartColumns)
    if (!part) throw new AppError('Spare part not found', 404)
    return withStock(part)
  },

  deleteSparePart: async (id: string) => {
    const [part] = await db
      .update(spareParts)
      .set({ isActive: false })
      .where(eq(spareParts.id, id))
      .returning({ id: spareParts.id })
    if (!part) throw new AppError('Spare part not found', 404)
  },

  adjustSparePartQty: async (id: string, quantity: number, type: 'ADD' | 'CONSUME', _reason?: string | null, createdBy?: string) => {
    const part = await findSparePart(id)
    const updated = await moveStock(id, type === 'ADD' ? quantity : -quantity)

    await db.insert(sparePartTransactions).values({
      sparePartId: id,
      txnType: type === 'ADD' ? 'PURCHASE' : 'ADJUSTMENT',
      qty: String(quantity),
      unitCost: part.unitCost,
      txnDate: new Date(),
      createdBy,
    })

    return withStock(updated)
  },

  issueSparePart: async (id: string, ticketId: string, qty: number, createdBy: string) => {
    const part = await findSparePart(id)
    const [ticket] = await db
      .select({ id: maintenanceTickets.id })
      .from(maintenanceTickets)
      .where(eq(maintenanceTickets.id, ticketId))
      .limit(1)
    if (!ticket) throw new AppError('Maintenance ticket not found', 404)

    const updated = await moveStock(id, -qty)

    const [txn] = await db
      .insert(sparePartTransactions)
      .values({
        sparePartId: id,
        maintenanceTicketId: ticketId,
        txnType: 'ISSUE',
        qty: String(qty),
        unitCost: part.unitCost,
        txnDate: new Date(),
        createdBy,
      })
      .returning({
        id: sparePartTransactions.id,
        sparePartId: sparePartTransactions.sparePartId,
        maintenanceTicketId: sparePartTransactions.maintenanceTicketId,
        txnType: sparePartTransactions.txnType,
        qty: sparePartTransactions.qty,
        unitCost: sparePartTransactions.unitCost,
        txnDate: sparePartTransactions.txnDate,
      })
    return { ...txn, remainingQty: Number(updated.quantity) }
  },

  getLowStockSpareParts: async () => {
    const parts = await db
      .select(sparePartColumns)
      .from(spareParts)
      .where(and(eq(spareParts.isActive, true), lowStockSql))
      .orderBy(spareParts.name)
    return parts.map(withStock)
  },

  // ── History ─────────────────────────────────────────────────────────────────

  getMachineMaintenanceHistory: async (machineId: string) => {
    const [tickets, pmSchedules] = await Promise.all([
      db
        .select({
          id: maintenanceTickets.id,
          ticketNo: maintenanceTickets.ticketNo,
          ticketType: maintenanceTickets.ticketType,
          priority: maintenanceTickets.priority,
          status: maintenanceTickets.status,
          description: maintenanceTickets.description,
          resolution: maintenanceTickets.resolution,
          reportedAt: maintenanceTickets.reportedAt,
          createdAt: maintenanceTickets.createdAt,
        })
        .from(maintenanceTickets)
        .where(eq(maintenanceTickets.machineId, machineId))
        .orderBy(desc(maintenanceTickets.createdAt))
        .limit(50),
      db
        .select(pmColumns)
        .from(machinePmSchedules)
        .where(eq(machinePmSchedules.machineId, machineId)),
    ])
    return { tickets, pmSchedules: pmSchedules.map(s => ({ ...s, ...pmDue(s.nextDueAt) })) }
  },
}

