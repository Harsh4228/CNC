import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, ilike, or, sql, SQL, ne, inArray } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { db } from '@/config/database'
import {
  maintenanceTickets, maintenanceWorkLogs, sparePartTransactions, machines, employees, downtimeLogs, users,
} from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { redact, RedactRules } from '@/utils/visibility'
import type { ListTicketsQuery, CreateTicketBody, UpdateTicketBody, WorkLogBody } from '../maintenance.validation'
import { ticketSummaryColumns, type TicketStatus } from '../maintenance.types'
import { round, sendPage } from '../maintenance.helpers'

// ── Visibility rules (cost fields → costing.view only) ─────────────────────────
const TICKET_RULES: RedactRules = { cost: ['sparePartsCost'] }

const where = (conditions: SQL[]) => (conditions.length ? and(...conditions) : undefined)

const reporter = alias(employees, 'reporter')
const technician = alias(employees, 'technician')

const resolveEmployeeId = async (userId: string): Promise<string | null> => {
  const [u] = await db.select({ employeeId: users.employeeId }).from(users).where(eq(users.id, userId)).limit(1)
  return u?.employeeId ?? null
}

const ownEmployeeId = async (req: Request) =>
  req.user?.userId ? resolveEmployeeId(req.user.userId) : null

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

export const ticketController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(maintenanceTickets, ['id', 'ticketNo', 'machineId', 'ticketType', 'reportedAt', 'priority', 'status', 'description', 'resolution', 'createdAt']), maintenanceTickets.id)
      const { mine, reportedBy, ...query } = req.query as unknown as ListTicketsQuery
      // Operators only ever see the tickets they reported
      const onlyMine = mine || req.user?.role === 'OPERATOR'
      const reporter = onlyMine ? await ownEmployeeId(req) : reportedBy
      if (onlyMine && !reporter) {
        const pageSize = query.pageSize ?? 20
        return sendPage(res, { items: [], total: 0, page: 1, pageSize, summary: { open: 0, inProgress: 0, resolved: 0, critical: 0 } })
      }
      const params: ListTicketsQuery & { reportedBy?: string } = { ...query, reportedBy: reporter ?? undefined }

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
        .where(tq.whereWith(where(conditions)))
        .limit(pageSize)
        .offset(offset)
        .orderBy(...tq.orderBy(desc(maintenanceTickets.createdAt)))

      const [[{ total }], [agg]] = await Promise.all([
        db.select({ total: count() }).from(maintenanceTickets).where(tq.whereWith(where(conditions))),
        db
          .select({
            open: sql<number>`COUNT(*) FILTER (WHERE ${maintenanceTickets.status} = 'OPEN')::int`,
            inProgress: sql<number>`COUNT(*) FILTER (WHERE ${maintenanceTickets.status} = 'IN_PROGRESS')::int`,
            resolved: sql<number>`COUNT(*) FILTER (WHERE ${maintenanceTickets.status} IN ('RESOLVED', 'CLOSED'))::int`,
            critical: sql<number>`COUNT(*) FILTER (WHERE ${maintenanceTickets.priority} = 'CRITICAL' AND ${maintenanceTickets.status} NOT IN ('RESOLVED', 'CLOSED'))::int`,
          })
          .from(maintenanceTickets)
          .where(tq.whereWith(where(scope))),
      ])

      sendPage(res, {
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
      })
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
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

      const result = {
        ...ticket,
        downtimeMin: ticket.downtimeMin === null ? null : round(Number(ticket.downtimeMin), 1),
        totalWorkMin: workLogs.reduce((s, l) => s + (l.durationMin ?? 0), 0),
        sparePartsCost: round(Number(parts?.sparePartsCost ?? 0)),
        workLogs,
      }
      success(res, redact(req.user?.role, result, TICKET_RULES))
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CreateTicketBody
      const reportedBy = await ownEmployeeId(req)
      const ticketNo = await generateNumber('MAINTENANCE')
      const [ticket] = await db
        .insert(maintenanceTickets)
        .values({ ...data, ticketNo, reportedBy, status: 'OPEN' })
        .returning(ticketSummaryColumns)
      success(res, ticket, 'Maintenance ticket created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as UpdateTicketBody
      const [ticket] = await db
        .update(maintenanceTickets)
        .set(data)
        .where(eq(maintenanceTickets.id, req.params.id))
        .returning(ticketSummaryColumns)
      if (!ticket) throw new AppError('Ticket not found', 404)
      success(res, ticket, 'Ticket updated')
    } catch (err) { next(err) }
  },

  addWorkLog: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ticketId = req.params.id
      const data = req.body as WorkLogBody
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
      success(res, log, 'Work log added', 201)
    } catch (err) { next(err) }
  },

  start: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const t = await ticketStatusGuard(id, ['OPEN', 'ON_HOLD'], 'start')
      const [ticket] = await db
        .update(maintenanceTickets)
        .set({ status: 'IN_PROGRESS' })
        .where(eq(maintenanceTickets.id, id))
        .returning(ticketSummaryColumns)
      await db.update(machines).set({ currentStatus: 'MAINTENANCE' }).where(eq(machines.id, t.machineId))
      success(res, ticket, 'Ticket started')
    } catch (err) { next(err) }
  },

  resolve: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const resolution: string = req.body.resolution
      const t = await ticketStatusGuard(id, ['OPEN', 'IN_PROGRESS', 'ON_HOLD'], 'resolve')
      const { ticket, stillOpen } = await db.transaction(async (tx) => {
        const [row] = await tx
          .update(maintenanceTickets)
          .set({ status: 'RESOLVED', resolution })
          .where(eq(maintenanceTickets.id, id))
          .returning(ticketSummaryColumns)
        // Another ticket still being worked on this machine: it stays down until that one is resolved too
        const [other] = await tx.select({ ticketNo: maintenanceTickets.ticketNo }).from(maintenanceTickets)
          .where(and(
            eq(maintenanceTickets.machineId, t.machineId), ne(maintenanceTickets.id, id),
            inArray(maintenanceTickets.status, ['OPEN', 'IN_PROGRESS', 'ON_HOLD']),
          )).limit(1)
        if (!other) await tx.update(machines).set({ currentStatus: 'IDLE' }).where(eq(machines.id, t.machineId))
        return { ticket: row, stillOpen: other?.ticketNo ?? null }
      })
      success(res, ticket, stillOpen ? `Ticket resolved — the machine stays down: ${stillOpen} is still open` : 'Ticket resolved')
    } catch (err) { next(err) }
  },

  close: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      await ticketStatusGuard(id, ['RESOLVED'], 'close')
      const [ticket] = await db
        .update(maintenanceTickets)
        .set({ status: 'CLOSED' })
        .where(eq(maintenanceTickets.id, id))
        .returning(ticketSummaryColumns)
      success(res, ticket, 'Ticket closed')
    } catch (err) { next(err) }
  },
}
