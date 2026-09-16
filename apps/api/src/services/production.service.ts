import { eq, and, count, desc, asc, sql, min, max, ilike, or } from 'drizzle-orm'
import { db } from '../config/database'
import {
  workOrders, jobCards, itemRoutings, routingOperations,
  employeeCertifications, machines, employees, items, salesOrders, operations, customers
} from '../db/schema'
import { generateNumber } from '../utils/numberSequence'
import { generateJobCardQR } from '../utils/qrcode'
import { AppError } from '../middleware/errorHandler'
import { emitToRoom } from '../sockets'
import { toDate } from '../utils/dateUtils'

export const productionService = {
  async listWorkOrders(params: { page?: number; pageSize?: number; status?: string; itemId?: string; search?: string }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const conditions = []
    if (params.status) conditions.push(eq(workOrders.status, params.status as typeof workOrders.$inferSelect['status']))
    if (params.itemId) conditions.push(eq(workOrders.itemId, params.itemId))
    if (params.search) {
      const s = `%${params.search}%`
      conditions.push(or(ilike(workOrders.woNo, s), ilike(items.name, s), ilike(items.code, s))!)
    }

    const woList = await db
      .select({
        id: workOrders.id,
        woNo: workOrders.woNo,
        soId: workOrders.soId,
        itemId: workOrders.itemId,
        qty: workOrders.qty,
        qtyCompleted: workOrders.qtyCompleted,
        qtyRejected: workOrders.qtyRejected,
        startDate: workOrders.startDate,
        dueDate: workOrders.dueDate,
        priority: workOrders.priority,
        status: workOrders.status,
        notes: workOrders.notes,
        createdAt: workOrders.createdAt,
        itemName: items.name,
        itemCode: items.code,
        soNo: salesOrders.soNo,
        customerName: customers.name,
      })
      .from(workOrders)
      .leftJoin(items, eq(workOrders.itemId, items.id))
      .leftJoin(salesOrders, eq(workOrders.soId, salesOrders.id))
      .leftJoin(customers, eq(salesOrders.customerId, customers.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(workOrders.createdAt))

    const enriched = woList.map(wo => ({
      ...wo,
      item: wo.itemName ? { name: wo.itemName, code: wo.itemCode } : null,
      customer: wo.customerName ? { name: wo.customerName } : null,
    }))

    const countQuery = db.select({ total: count() }).from(workOrders)
    if (params.search) countQuery.leftJoin(items, eq(workOrders.itemId, items.id))
    const [{ total }] = await countQuery.where(conditions.length ? and(...conditions) : undefined)

    return { items: enriched, total: Number(total), page, pageSize }
  },

  async getWorkOrder(id: string) {
    // Fetch the work order with item and customer (via sales order)
    const [wo] = await db
      .select({
        id: workOrders.id,
        woNo: workOrders.woNo,
        soId: workOrders.soId,
        itemId: workOrders.itemId,
        qty: workOrders.qty,
        qtyCompleted: workOrders.qtyCompleted,
        qtyRejected: workOrders.qtyRejected,
        startDate: workOrders.startDate,
        dueDate: workOrders.dueDate,
        priority: workOrders.priority,
        status: workOrders.status,
        notes: workOrders.notes,
        createdBy: workOrders.createdBy,
        createdAt: workOrders.createdAt,
        // item fields
        itemName: items.name,
        itemCode: items.code,
        // customer fields (via salesOrder)
        customerId: customers.id,
        customerName: customers.name,
      })
      .from(workOrders)
      .leftJoin(items, eq(workOrders.itemId, items.id))
      .leftJoin(salesOrders, eq(workOrders.soId, salesOrders.id))
      .leftJoin(customers, eq(salesOrders.customerId, customers.id))
      .where(eq(workOrders.id, id))
      .limit(1)

    if (!wo) throw new AppError('Work order not found', 404)

    // Fetch job cards with enriched operator, machine, operation data
    const jcRows = await db
      .select({
        id: jobCards.id,
        jcNo: jobCards.jcNo,
        woId: jobCards.woId,
        operationId: jobCards.operationId,
        machineId: jobCards.machineId,
        operatorId: jobCards.operatorId,
        sequence: jobCards.sequence,
        plannedQty: jobCards.plannedQty,
        goodQty: jobCards.goodQty,
        rejectQty: jobCards.rejectQty,
        status: jobCards.status,
        isExternal: jobCards.isExternal,
        startedAt: jobCards.startedAt,
        completedAt: jobCards.completedAt,
        createdAt: jobCards.createdAt,
        // operation
        operationName: operations.name,
        // machine
        machineName: machines.name,
        machineCode: machines.code,
        // operator
        operatorName: employees.name,
      })
      .from(jobCards)
      .leftJoin(operations, eq(jobCards.operationId, operations.id))
      .leftJoin(machines, eq(jobCards.machineId, machines.id))
      .leftJoin(employees, eq(jobCards.operatorId, employees.id))
      .where(eq(jobCards.woId, id))
      .orderBy(asc(jobCards.sequence))

    const enrichedJobCards = jcRows.map(jc => ({
      id: jc.id,
      jcNo: jc.jcNo,
      woId: jc.woId,
      operationId: jc.operationId,
      machineId: jc.machineId,
      operatorId: jc.operatorId,
      sequence: jc.sequence,
      plannedQty: jc.plannedQty,
      goodQty: jc.goodQty,
      rejectQty: jc.rejectQty,
      status: jc.status,
      isExternal: jc.isExternal,
      startedAt: jc.startedAt,
      completedAt: jc.completedAt,
      createdAt: jc.createdAt,
      operation: jc.operationName ? { name: jc.operationName } : null,
      machine: jc.machineName ? { name: jc.machineName, code: jc.machineCode } : null,
      operator: jc.operatorName ? { name: jc.operatorName } : null,
    }))

    // Derive actual start/end from job cards
    const actualStart = jcRows.reduce((earliest: Date | null, jc) => {
      if (!jc.startedAt) return earliest
      return earliest === null || jc.startedAt < earliest ? jc.startedAt : earliest
    }, null)

    const actualEnd = jcRows.every(jc => jc.completedAt)
      ? jcRows.reduce((latest: Date | null, jc) => {
          if (!jc.completedAt) return latest
          return latest === null || jc.completedAt > latest ? jc.completedAt : latest
        }, null)
      : null

    // Compute aggregate good/reject qty from job cards of the last sequence
    const maxSeq = jcRows.length ? Math.max(...jcRows.map(jc => jc.sequence)) : 0
    const lastOpCards = jcRows.filter(jc => jc.sequence === maxSeq)
    const goodQty = lastOpCards.reduce((sum, jc) => sum + Number(jc.goodQty ?? 0), 0)
    const rejectQty = lastOpCards.reduce((sum, jc) => sum + Number(jc.rejectQty ?? 0), 0)

    return {
      id: wo.id,
      woNo: wo.woNo,
      soId: wo.soId,
      itemId: wo.itemId,
      plannedQty: wo.qty,
      goodQty: String(goodQty),
      rejectQty: String(rejectQty),
      plannedStart: wo.startDate,
      plannedEnd: wo.dueDate,
      actualStart,
      actualEnd,
      priority: wo.priority,
      status: wo.status,
      notes: wo.notes,
      createdBy: wo.createdBy,
      createdAt: wo.createdAt,
      item: wo.itemName ? { id: wo.itemId, name: wo.itemName, code: wo.itemCode } : null,
      customer: wo.customerId ? { id: wo.customerId, name: wo.customerName } : null,
      jobCards: enrichedJobCards,
    }
  },

  async createWorkOrder(data: typeof workOrders.$inferInsert, createdBy: string) {
    const woNo = await generateNumber('WORK_ORDER')
    const [wo] = await db.insert(workOrders).values({
      ...data,
      woNo,
      createdBy,
      startDate: toDate(data.startDate) ?? null,
      dueDate: toDate(data.dueDate) ?? null,
    }).returning()
    return wo
  },

  async updateWorkOrder(id: string, data: Partial<typeof workOrders.$inferInsert>) {
    const [wo] = await db.update(workOrders).set({
      ...data,
      ...(data.startDate !== undefined && { startDate: toDate(data.startDate) ?? null }),
      ...(data.dueDate !== undefined && { dueDate: toDate(data.dueDate) ?? null }),
    }).where(eq(workOrders.id, id)).returning()
    if (!wo) throw new AppError('Work order not found', 404)
    return wo
  },

  async releaseWorkOrder(id: string) {
    const [wo] = await db.select().from(workOrders).where(eq(workOrders.id, id)).limit(1)
    if (!wo) throw new AppError('Work order not found', 404)
    if (wo.status !== 'PLANNED') throw new AppError('Work order must be in PLANNED status to release', 400)

    // Get item routing
    const [routing] = await db
      .select()
      .from(itemRoutings)
      .where(and(eq(itemRoutings.itemId, wo.itemId), eq(itemRoutings.isActive, true)))
      .limit(1)

    if (!routing) throw new AppError('No active routing found for item', 404)

    const ops = await db
      .select()
      .from(routingOperations)
      .where(eq(routingOperations.routingId, routing.id))
      .orderBy(asc(routingOperations.sequence))

    const createdJobCards = []

    for (const op of ops) {
      const jcNo = await generateNumber('JOB_CARD')
      const qrCode = await generateJobCardQR(jcNo)

      const [jc] = await db
        .insert(jobCards)
        .values({
          jcNo,
          woId: wo.id,
          operationId: op.operationId,
          routingOperationId: op.id,
          sequence: op.sequence,
          plannedQty: wo.qty,
          status: 'PENDING',
          isExternal: op.isExternal,
          vendorId: op.vendorId ?? null,
          qrCode,
        })
        .returning()

      createdJobCards.push(jc)
    }

    await db.update(workOrders).set({ status: 'RELEASED' }).where(eq(workOrders.id, id))

    emitToRoom('production', 'work-order-released', { woId: id, jcCount: createdJobCards.length })

    return { workOrder: { ...wo, status: 'RELEASED' }, jobCards: createdJobCards }
  },

  async getWorkOrderJobCards(woId: string) {
    return db.select().from(jobCards).where(eq(jobCards.woId, woId)).orderBy(asc(jobCards.sequence))
  },

  async listJobCards(params: { page?: number; pageSize?: number; status?: string; machineId?: string; operatorId?: string; search?: string; woId?: string }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const conditions: any[] = []
    if (params.status) conditions.push(eq(jobCards.status, params.status as typeof jobCards.$inferSelect['status']))
    if (params.machineId) conditions.push(eq(jobCards.machineId, params.machineId))
    if (params.operatorId) conditions.push(eq(jobCards.operatorId, params.operatorId))
    if (params.woId) conditions.push(eq(jobCards.woId, params.woId))
    if (params.search) {
      const sc = ilike(jobCards.jcNo, `%${params.search}%`)
      conditions.push(sc)
    }

    const jcList = await db
      .select({
        id: jobCards.id,
        jcNo: jobCards.jcNo,
        woId: jobCards.woId,
        status: jobCards.status,
        plannedQty: jobCards.plannedQty,
        sequence: jobCards.sequence,
        createdAt: jobCards.createdAt,
        itemName: items.name,
        itemCode: items.code,
        operationName: operations.name,
      })
      .from(jobCards)
      .leftJoin(workOrders, eq(jobCards.woId, workOrders.id))
      .leftJoin(items, eq(workOrders.itemId, items.id))
      .leftJoin(operations, eq(jobCards.operationId, operations.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(jobCards.createdAt))

    const [{ total }] = await db
      .select({ total: count() })
      .from(jobCards)
      .where(conditions.length ? and(...conditions) : undefined)

    return { items: jcList, total: Number(total), page, pageSize }
  },

  async getJobCard(id: string) {
    const rows = await db
      .select({
        id: jobCards.id,
        jcNo: jobCards.jcNo,
        status: jobCards.status,
        plannedQty: jobCards.plannedQty,
        goodQty: jobCards.goodQty,
        rejectQty: jobCards.rejectQty,
        startedAt: jobCards.startedAt,
        completedAt: jobCards.completedAt,
        sequence: jobCards.sequence,
        isExternal: jobCards.isExternal,
        materialLotId: jobCards.materialLotId,
        woId: jobCards.woId,
        operationId: jobCards.operationId,
        machineId: jobCards.machineId,
        operatorId: jobCards.operatorId,
        createdAt: jobCards.createdAt,
        qrCode: jobCards.qrCode,
        // workOrder fields
        woNo: workOrders.woNo,
        woStatus: workOrders.status,
        // item fields
        itemId: workOrders.itemId,
        itemName: items.name,
        itemCode: items.code,
        drawingNo: items.drawingNo,
        // routing
        routingOperationId: jobCards.routingOperationId,
        // operation fields
        operationName: operations.name,
        // machine fields
        machineName: machines.name,
        machineCode: machines.code,
        // operator/employee fields
        operatorName: employees.name,
      })
      .from(jobCards)
      .leftJoin(workOrders, eq(jobCards.woId, workOrders.id))
      .leftJoin(items, eq(workOrders.itemId, items.id))
      .leftJoin(operations, eq(jobCards.operationId, operations.id))
      .leftJoin(machines, eq(jobCards.machineId, machines.id))
      .leftJoin(employees, eq(jobCards.operatorId, employees.id))
      .where(eq(jobCards.id, id))
      .limit(1)

    if (!rows.length) throw new AppError('Job card not found', 404)

    const row = rows[0]
    return {
      id: row.id,
      jcNo: row.jcNo,
      status: row.status,
      plannedQty: row.plannedQty,
      goodQty: row.goodQty,
      rejectQty: row.rejectQty,
      startedAt: row.startedAt,
      completedAt: row.completedAt,
      sequence: row.sequence,
      isExternal: row.isExternal,
      materialLotId: row.materialLotId,
      woId: row.woId,
      operationId: row.operationId,
      machineId: row.machineId,
      operatorId: row.operatorId,
      createdAt: row.createdAt,
      qrCode: row.qrCode,
      routingOperationId: row.routingOperationId,
      workOrder: row.woId ? {
        woNo: row.woNo ?? '',
        status: row.woStatus,
        item: row.itemName ? { id: row.itemId, name: row.itemName, code: row.itemCode, drawingNo: row.drawingNo } : null,
      } : null,
      operation: row.operationName ? { name: row.operationName } : null,
      machine: row.machineName ? { name: row.machineName, code: row.machineCode } : null,
      operator: row.operatorName ? { name: row.operatorName } : null,
    }
  },

  async assignJobCard(id: string, machineId: string, operatorId: string) {
    // Validate certifications
    const certs = await db
      .select()
      .from(employeeCertifications)
      .where(and(
        eq(employeeCertifications.employeeId, operatorId),
        eq(employeeCertifications.machineId, machineId)
      ))

    // Soft validation: warn but allow if no cert exists (can be enforced stricter)
    if (certs.length === 0) {
      console.warn(`Warning: Employee ${operatorId} has no certification for machine ${machineId}`)
    }

    const [jc] = await db
      .update(jobCards)
      .set({ machineId, operatorId, status: 'ASSIGNED' })
      .where(eq(jobCards.id, id))
      .returning()

    if (!jc) throw new AppError('Job card not found', 404)
    return jc
  },

  async getScheduling() {
    return db
      .select({
        id: jobCards.id,
        jcNo: jobCards.jcNo,
        machineId: jobCards.machineId,
        operatorId: jobCards.operatorId,
        status: jobCards.status,
        plannedQty: jobCards.plannedQty,
        goodQty: jobCards.goodQty,
        startedAt: jobCards.startedAt,
        completedAt: jobCards.completedAt,
        woId: jobCards.woId,
        sequence: jobCards.sequence,
      })
      .from(jobCards)
      .where(and(
        sql`${jobCards.status} NOT IN ('COMPLETED', 'ON_HOLD')`,
      ))
      .orderBy(asc(jobCards.sequence))
  },

  async getMachineCapacity() {
    const machineList = await db.select().from(machines).where(eq(machines.isActive, true))
    const result = []
    for (const machine of machineList) {
      const assignedJcs = await db
        .select({ count: count() })
        .from(jobCards)
        .where(and(
          eq(jobCards.machineId, machine.id),
          sql`${jobCards.status} NOT IN ('COMPLETED', 'ON_HOLD')`
        ))
      result.push({
        machine: { id: machine.id, code: machine.code, name: machine.name, status: machine.currentStatus },
        assignedJobs: Number(assignedJcs[0].count),
        capacityHours: machine.shiftCapacityHours,
      })
    }
    return result
  },

  async cancelWorkOrder(id: string, reason?: string) {
    const [wo] = await db.select().from(workOrders).where(eq(workOrders.id, id)).limit(1)
    if (!wo) throw new AppError('Work order not found', 404)
    if (['COMPLETED', 'CANCELLED'].includes(wo.status)) {
      throw new AppError(`Cannot cancel a work order in ${wo.status} status`, 400)
    }
    const [updated] = await db
      .update(workOrders)
      .set({ status: 'CANCELLED', notes: reason ? `${wo.notes ?? ''}\nCancelled: ${reason}`.trim() : wo.notes })
      .where(eq(workOrders.id, id))
      .returning()
    emitToRoom('dashboard', 'wo-cancelled', { workOrderId: id })
    return updated
  },

  async holdWorkOrder(id: string) {
    const [wo] = await db.select().from(workOrders).where(eq(workOrders.id, id)).limit(1)
    if (!wo) throw new AppError('Work order not found', 404)
    const [updated] = await db
      .update(workOrders)
      .set({ status: 'ON_HOLD' })
      .where(eq(workOrders.id, id))
      .returning()
    return updated
  },

  async updateJobCard(id: string, data: Partial<typeof jobCards.$inferInsert>) {
    const [jc] = await db.update(jobCards).set(data).where(eq(jobCards.id, id)).returning()
    if (!jc) throw new AppError('Job card not found', 404)
    return jc
  },

  async regenerateQr(id: string) {
    const [jc] = await db.select().from(jobCards).where(eq(jobCards.id, id)).limit(1)
    if (!jc) throw new AppError('Job card not found', 404)
    const qrCode = await generateJobCardQR(jc.jcNo)
    await db.update(jobCards).set({ qrCode }).where(eq(jobCards.id, id))
    return { qrCode }
  },
}
