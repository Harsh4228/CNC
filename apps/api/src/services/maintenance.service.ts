import { eq, and, count, desc, lt, lte, ilike } from 'drizzle-orm'
import { db } from '../config/database'
import {
  maintenanceTickets, maintenanceWorkLogs, spareParts, sparePartTransactions,
  machinePmSchedules, machines, employees
} from '../db/schema'
import { generateNumber } from '../utils/numberSequence'
import { AppError } from '../middleware/errorHandler'
import { toDate } from '../utils/dateUtils'
import { addDays } from 'date-fns'

export const maintenanceService = {
  async listTickets(params: { page?: number; pageSize?: number; status?: string; machineId?: string; search?: string }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const conditions = []
    if (params.status) conditions.push(eq(maintenanceTickets.status, params.status as typeof maintenanceTickets.$inferSelect['status']))
    if (params.machineId) conditions.push(eq(maintenanceTickets.machineId, params.machineId))
    if (params.search) conditions.push(ilike(maintenanceTickets.ticketNo, `%${params.search}%`))

    const tickets = await db
      .select({
        id: maintenanceTickets.id,
        ticketNo: maintenanceTickets.ticketNo,
        machineId: maintenanceTickets.machineId,
        ticketType: maintenanceTickets.ticketType,
        reportedBy: maintenanceTickets.reportedBy,
        reportedAt: maintenanceTickets.reportedAt,
        assignedTo: maintenanceTickets.assignedTo,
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
      .where(conditions.length ? and(...conditions) : undefined)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(maintenanceTickets.createdAt))

    const [{ total }] = await db
      .select({ total: count() })
      .from(maintenanceTickets)
      .where(conditions.length ? and(...conditions) : undefined)

    return { items: tickets, total: Number(total), page, pageSize }
  },

  async getTicket(id: string) {
    const [ticket] = await db.select().from(maintenanceTickets).where(eq(maintenanceTickets.id, id)).limit(1)
    if (!ticket) throw new AppError('Maintenance ticket not found', 404)
    const workLogs = await db.select().from(maintenanceWorkLogs).where(eq(maintenanceWorkLogs.ticketId, id))
    return { ...ticket, workLogs }
  },

  async createTicket(data: typeof maintenanceTickets.$inferInsert) {
    const ticketNo = await generateNumber('MAINTENANCE')
    const [ticket] = await db.insert(maintenanceTickets).values({ ...data, ticketNo }).returning()
    return ticket
  },

  async updateTicket(id: string, data: Partial<typeof maintenanceTickets.$inferInsert>) {
    const [ticket] = await db.update(maintenanceTickets).set(data).where(eq(maintenanceTickets.id, id)).returning()
    if (!ticket) throw new AppError('Ticket not found', 404)
    return ticket
  },

  async addWorkLog(ticketId: string, data: typeof maintenanceWorkLogs.$inferInsert) {
    const [log] = await db.insert(maintenanceWorkLogs).values({
      ...data,
      ticketId,
      startTime: toDate(data.startTime) ?? new Date(),
      endTime: toDate(data.endTime) ?? null,
    }).returning()
    return log
  },

  async resolveTicket(id: string, resolution: string) {
    const [ticket] = await db
      .update(maintenanceTickets)
      .set({ status: 'RESOLVED', resolution })
      .where(eq(maintenanceTickets.id, id))
      .returning()

    if (ticket) {
      await db.update(machines).set({ currentStatus: 'IDLE' }).where(eq(machines.id, ticket.machineId))
    }
    return ticket
  },

  async startTicket(id: string) {
    const [ticket] = await db
      .update(maintenanceTickets)
      .set({ status: 'IN_PROGRESS' })
      .where(eq(maintenanceTickets.id, id))
      .returning()
    if (!ticket) throw new AppError('Ticket not found', 404)
    await db.update(machines).set({ currentStatus: 'MAINTENANCE' }).where(eq(machines.id, ticket.machineId))
    return ticket
  },

  async closeTicket(id: string) {
    const [ticket] = await db
      .update(maintenanceTickets)
      .set({ status: 'CLOSED' })
      .where(eq(maintenanceTickets.id, id))
      .returning()
    return ticket
  },

  async createPmSchedule(data: { machineId: string; pmType: string; frequencyDays: number; nextDueAt?: string }) {
    const [schedule] = await db
      .insert(machinePmSchedules)
      .values({
        machineId: data.machineId,
        pmType: data.pmType,
        frequencyDays: data.frequencyDays,
        nextDueAt: data.nextDueAt ? new Date(data.nextDueAt) : null,
        isActive: true,
      })
      .returning()
    return schedule
  },

  async getPmSchedule(id: string) {
    const [schedule] = await db.select().from(machinePmSchedules).where(eq(machinePmSchedules.id, id)).limit(1)
    if (!schedule) throw new AppError('PM schedule not found', 404)
    return schedule
  },

  async updatePmSchedule(id: string, data: Partial<typeof machinePmSchedules.$inferInsert>) {
    const [schedule] = await db
      .update(machinePmSchedules)
      .set(data)
      .where(eq(machinePmSchedules.id, id))
      .returning()
    if (!schedule) throw new AppError('PM schedule not found', 404)
    return schedule
  },

  async deletePmSchedule(id: string) {
    const [schedule] = await db
      .update(machinePmSchedules)
      .set({ isActive: false })
      .where(eq(machinePmSchedules.id, id))
      .returning()
    if (!schedule) throw new AppError('PM schedule not found', 404)
  },

  async listPmSchedules(params?: { page?: number; pageSize?: number; machineId?: string }) {
    const page = params?.page ?? 1
    const pageSize = params?.pageSize ?? 50
    const offset = (page - 1) * pageSize

    const conditions = [eq(machinePmSchedules.isActive, true)]
    if (params?.machineId) conditions.push(eq(machinePmSchedules.machineId, params.machineId))

    const schedules = await db
      .select({
        id: machinePmSchedules.id,
        machineId: machinePmSchedules.machineId,
        pmType: machinePmSchedules.pmType,
        frequencyDays: machinePmSchedules.frequencyDays,
        lastDoneAt: machinePmSchedules.lastDoneAt,
        nextDueAt: machinePmSchedules.nextDueAt,
        isActive: machinePmSchedules.isActive,
        machineName: machines.name,
        machineCode: machines.code,
      })
      .from(machinePmSchedules)
      .leftJoin(machines, eq(machinePmSchedules.machineId, machines.id))
      .where(and(...conditions))
      .limit(pageSize)
      .offset(offset)
      .orderBy(machinePmSchedules.nextDueAt)

    const [{ total }] = await db
      .select({ total: count() })
      .from(machinePmSchedules)
      .where(and(...conditions))

    const now = new Date()
    const items = schedules.map(s => ({
      ...s,
      isOverdue: s.nextDueAt ? s.nextDueAt < now : false,
      daysUntilDue: s.nextDueAt
        ? Math.ceil((s.nextDueAt.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
        : null,
    }))

    return { items, total: Number(total), page, pageSize }
  },

  async getOverduePmSchedules() {
    const now = new Date()
    return db
      .select()
      .from(machinePmSchedules)
      .where(and(eq(machinePmSchedules.isActive, true), lte(machinePmSchedules.nextDueAt, now)))
  },

  async completePm(scheduleId: string) {
    const [schedule] = await db.select().from(machinePmSchedules).where(eq(machinePmSchedules.id, scheduleId)).limit(1)
    if (!schedule) throw new AppError('PM schedule not found', 404)

    const now = new Date()
    const nextDue = addDays(now, schedule.frequencyDays)

    const [updated] = await db
      .update(machinePmSchedules)
      .set({ lastDoneAt: now, nextDueAt: nextDue })
      .where(eq(machinePmSchedules.id, scheduleId))
      .returning()

    return updated
  },

  // SPARE PARTS
  async listSpareParts(params: { page?: number; pageSize?: number }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize
    const parts = await db.select().from(spareParts).where(eq(spareParts.isActive, true)).limit(pageSize).offset(offset)
    const [{ total }] = await db.select({ total: count() }).from(spareParts)
    return { items: parts, total: Number(total), page, pageSize }
  },

  async getSparePart(id: string) {
    const [part] = await db.select().from(spareParts).where(eq(spareParts.id, id)).limit(1)
    if (!part) throw new AppError('Spare part not found', 404)
    return part
  },

  async createSparePart(data: typeof spareParts.$inferInsert) {
    const [part] = await db.insert(spareParts).values(data).returning()
    return part
  },

  async updateSparePart(id: string, data: Partial<typeof spareParts.$inferInsert>) {
    const [part] = await db.update(spareParts).set(data).where(eq(spareParts.id, id)).returning()
    if (!part) throw new AppError('Spare part not found', 404)
    return part
  },

  async deleteSparePart(id: string) {
    const [part] = await db.update(spareParts).set({ isActive: false }).where(eq(spareParts.id, id)).returning()
    if (!part) throw new AppError('Spare part not found', 404)
  },

  async adjustSparePartQty(id: string, quantity: number, type: 'ADD' | 'CONSUME', reason?: string, createdBy?: string) {
    const [part] = await db.select().from(spareParts).where(eq(spareParts.id, id)).limit(1)
    if (!part) throw new AppError('Spare part not found', 404)

    const currentQty = Number(part.quantity)
    let newQty: number
    let txnType: 'PURCHASE' | 'ISSUE' | 'ADJUSTMENT'

    if (type === 'ADD') {
      newQty = currentQty + quantity
      txnType = 'PURCHASE'
    } else {
      if (currentQty < quantity) throw new AppError('Insufficient stock', 400)
      newQty = currentQty - quantity
      txnType = 'ADJUSTMENT'
    }

    const [updated] = await db
      .update(spareParts)
      .set({ quantity: String(newQty) })
      .where(eq(spareParts.id, id))
      .returning()

    await db.insert(sparePartTransactions).values({
      sparePartId: id,
      txnType,
      qty: String(quantity),
      unitCost: part.unitCost,
      txnDate: new Date(),
      createdBy,
    })

    return updated
  },

  async issueSparePart(id: string, ticketId: string, qty: number, createdBy: string) {
    const [part] = await db.select().from(spareParts).where(eq(spareParts.id, id)).limit(1)
    if (!part) throw new AppError('Spare part not found', 404)
    if (Number(part.quantity) < qty) throw new AppError('Insufficient spare part quantity', 400)

    const newQty = Number(part.quantity) - qty
    await db.update(spareParts).set({ quantity: String(newQty) }).where(eq(spareParts.id, id))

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
      .returning()
    return txn
  },

  async getLowStockSpareParts() {
    const parts = await db.select().from(spareParts).where(eq(spareParts.isActive, true))
    return parts.filter(p => p.minQuantity && Number(p.quantity) <= Number(p.minQuantity))
  },

  async getMachineMaintenanceHistory(machineId: string) {
    const ticketHistory = await db
      .select()
      .from(maintenanceTickets)
      .where(eq(maintenanceTickets.machineId, machineId))
      .orderBy(desc(maintenanceTickets.createdAt))
      .limit(50)

    const pmHistory = await db
      .select()
      .from(machinePmSchedules)
      .where(eq(machinePmSchedules.machineId, machineId))

    return { tickets: ticketHistory, pmSchedules: pmHistory }
  },
}
