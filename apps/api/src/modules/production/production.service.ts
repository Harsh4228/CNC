import { eq, and, count, desc, asc, sql, ilike, or, inArray, notInArray, lt, lte, gte, ne, SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  workOrders, jobCards,
  employeeCertifications, machines, employees, items, salesOrders, soItems, operations, customers,
} from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { generateJobCardQR } from '@/utils/qrcode'
import { AppError } from '@/middleware/errorHandler'
import { assertItemsReleased } from '@/modules/master/itemRelease'
import * as taskFlow from './tasks.service'
import type {
  CreateWorkOrderBody, UpdateWorkOrderBody, UpdateJobCardBody, ListWorkOrdersQuery, ListJobCardsQuery,
} from './production.validators'

type WoStatus = typeof workOrders.$inferSelect['status']

const OPEN_WO_STATUSES: WoStatus[] = ['PLANNED', 'RELEASED', 'IN_PROGRESS']
const CLOSED_WO_STATUSES: WoStatus[] = ['COMPLETED', 'CLOSED', 'CANCELLED']
const DAY_MS = 24 * 60 * 60 * 1000

// ── Pure helpers ─────────────────────────────────────────────────────────────

const pctOf = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0)

const isWoOverdue = (dueDate: Date | null, status: WoStatus) =>
  !!dueDate && dueDate.getTime() < Date.now() && !CLOSED_WO_STATUSES.includes(status)

/** Remaining / progress figures for a job card. */
const jcProgress = (jc: { plannedQty: string | null; goodQty: string | null }) => {
  const planned = Number(jc.plannedQty ?? 0)
  const good = Number(jc.goodQty ?? 0)
  return { remainingQty: Math.max(0, planned - good), progressPct: pctOf(good, planned) }
}

const where = (conditions: (SQL | undefined)[]) => (conditions.length ? and(...conditions) : undefined)

export const productionService = {
  // ── Work orders ─────────────────────────────────────────────────────────────

  listWorkOrders: async (params: ListWorkOrdersQuery) => {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const conditions: SQL[] = []
    if (params.status) conditions.push(eq(workOrders.status, params.status))
    if (params.itemId) conditions.push(eq(workOrders.itemId, params.itemId))
    if (params.soId) conditions.push(eq(workOrders.soId, params.soId))
    if (params.soItemId) conditions.push(eq(workOrders.soItemId, params.soItemId))
    if (params.search) {
      const s = `%${params.search}%`
      conditions.push(or(ilike(workOrders.woNo, s), ilike(items.name, s), ilike(items.code, s))!)
    }

    const woList = await db
      .select({
        id: workOrders.id,
        woNo: workOrders.woNo,
        soId: workOrders.soId,
        soItemId: workOrders.soItemId,
        qty: workOrders.qty,
        qtyCompleted: workOrders.qtyCompleted,
        qtyRejected: workOrders.qtyRejected,
        startDate: workOrders.startDate,
        dueDate: workOrders.dueDate,
        priority: workOrders.priority,
        status: workOrders.status,
        itemName: items.name,
        itemCode: items.code,
        soNo: salesOrders.soNo,
        customerName: customers.name,
      })
      .from(workOrders)
      .leftJoin(items, eq(workOrders.itemId, items.id))
      .leftJoin(salesOrders, eq(workOrders.soId, salesOrders.id))
      .leftJoin(customers, eq(salesOrders.customerId, customers.id))
      .where(where(conditions))
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(workOrders.createdAt))

    const enriched = woList.map(wo => ({
      ...wo,
      item: wo.itemName ? { name: wo.itemName, code: wo.itemCode } : null,
      customer: wo.customerName ? { name: wo.customerName } : null,
      salesOrder: wo.soNo ? { soNo: wo.soNo } : null,
      progressPct: pctOf(Number(wo.qtyCompleted ?? 0), Number(wo.qty ?? 0)),
      isOverdue: isWoOverdue(wo.dueDate, wo.status),
    }))

    // Total + KPI counts over every matching WO (not just this page)
    const now = new Date()
    const weekAhead = new Date(now.getTime() + 7 * DAY_MS)
    const [agg] = await db
      .select({
        total: count(),
        open: sql<number>`COUNT(*) FILTER (WHERE ${inArray(workOrders.status, OPEN_WO_STATUSES)})::int`,
        inProgress: sql<number>`COUNT(*) FILTER (WHERE ${eq(workOrders.status, 'IN_PROGRESS')})::int`,
        dueThisWeek: sql<number>`COUNT(*) FILTER (WHERE ${gte(workOrders.dueDate, now)} AND ${lte(workOrders.dueDate, weekAhead)} AND ${notInArray(workOrders.status, CLOSED_WO_STATUSES)})::int`,
        overdue: sql<number>`COUNT(*) FILTER (WHERE ${lt(workOrders.dueDate, now)} AND ${notInArray(workOrders.status, CLOSED_WO_STATUSES)})::int`,
      })
      .from(workOrders)
      .leftJoin(items, eq(workOrders.itemId, items.id))
      .where(where(conditions))

    return {
      items: enriched,
      total: Number(agg.total),
      page,
      pageSize,
      summary: {
        open: Number(agg.open),
        inProgress: Number(agg.inProgress),
        dueThisWeek: Number(agg.dueThisWeek),
        overdue: Number(agg.overdue),
      },
    }
  },

  getWorkOrder: async (id: string) => {
    const [wo] = await db
      .select({
        id: workOrders.id,
        woNo: workOrders.woNo,
        itemId: workOrders.itemId,
        soId: workOrders.soId,
        soItemId: workOrders.soItemId,
        qty: workOrders.qty,
        qtyCompleted: workOrders.qtyCompleted,
        qtyRejected: workOrders.qtyRejected,
        startDate: workOrders.startDate,
        dueDate: workOrders.dueDate,
        priority: workOrders.priority,
        status: workOrders.status,
        itemName: items.name,
        itemCode: items.code,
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

    const jcRows = await db
      .select({
        id: jobCards.id,
        jcNo: jobCards.jcNo,
        sequence: jobCards.sequence,
        plannedQty: jobCards.plannedQty,
        goodQty: jobCards.goodQty,
        rejectQty: jobCards.rejectQty,
        status: jobCards.status,
        startedAt: jobCards.startedAt,
        completedAt: jobCards.completedAt,
        operationName: operations.name,
        machineName: machines.name,
        machineCode: machines.code,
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
      sequence: jc.sequence,
      plannedQty: jc.plannedQty,
      goodQty: jc.goodQty,
      rejectQty: jc.rejectQty,
      status: jc.status,
      startedAt: jc.startedAt,
      completedAt: jc.completedAt,
      ...jcProgress(jc),
      operation: jc.operationName ? { name: jc.operationName } : null,
      machine: jc.machineName ? { name: jc.machineName, code: jc.machineCode } : null,
      operator: jc.operatorName ? { name: jc.operatorName } : null,
    }))

    // Actual start / end derived from job cards
    const starts = jcRows.map(jc => jc.startedAt).filter((d): d is Date => !!d)
    const ends = jcRows.map(jc => jc.completedAt).filter((d): d is Date => !!d)
    const actualStart = starts.length ? new Date(Math.min(...starts.map(d => d.getTime()))) : null
    const actualEnd = jcRows.length && ends.length === jcRows.length
      ? new Date(Math.max(...ends.map(d => d.getTime())))
      : null

    // Output of the WO = good / reject of its last operation
    const maxSeq = jcRows.length ? Math.max(...jcRows.map(jc => jc.sequence)) : 0
    const lastOpCards = jcRows.filter(jc => jc.sequence === maxSeq)
    const qtyCompleted = jcRows.length
      ? lastOpCards.reduce((sum, jc) => sum + Number(jc.goodQty ?? 0), 0)
      : Number(wo.qtyCompleted ?? 0)
    const mode = await taskFlow.workOrderMode(id)
    // Task-based: pieces rejected at any operation (recomputeWorkOrder) — the same number as the list and board
    const qtyRejected = mode === 'tasks' || !jcRows.length
      ? Number(wo.qtyRejected ?? 0)
      : lastOpCards.reduce((sum, jc) => sum + Number(jc.rejectQty ?? 0), 0)
    const qty = Number(wo.qty ?? 0)

    return {
      id: wo.id,
      woNo: wo.woNo,
      /** 'legacy' = released before tasks existed: the job-card screens apply */
      mode,
      soId: wo.soId,
      soItemId: wo.soItemId,
      qty: wo.qty,
      qtyCompleted: String(qtyCompleted),
      qtyRejected: String(qtyRejected),
      remainingQty: Math.max(0, qty - qtyCompleted),
      progressPct: pctOf(qtyCompleted, qty),
      startDate: wo.startDate,
      dueDate: wo.dueDate,
      actualStart,
      actualEnd,
      isOverdue: isWoOverdue(wo.dueDate, wo.status),
      priority: wo.priority,
      status: wo.status,
      item: wo.itemName ? { id: wo.itemId, name: wo.itemName, code: wo.itemCode } : null,
      customer: wo.customerId ? { id: wo.customerId, name: wo.customerName } : null,
      jobCards: enrichedJobCards,
    }
  },

  /**
   * New work order. From a Sales Order line (`soItemId`): item and SO come from the line; qty (line qty − qty
   * already on its work orders) and due date (line / SO delivery date) too, unless given.
   */
  createWorkOrder: async (data: CreateWorkOrderBody, createdBy: string) => {
    let { itemId, qty, soId, dueDate } = data
    if (data.soItemId) {
      const [line] = await db
        .select({
          soId: soItems.soId, itemId: soItems.itemId, qty: soItems.qty, deliveryDate: soItems.deliveryDate,
          soNo: salesOrders.soNo, soStatus: salesOrders.status, soDeliveryDate: salesOrders.deliveryDate,
        })
        .from(soItems)
        .innerJoin(salesOrders, eq(soItems.soId, salesOrders.id))
        .where(eq(soItems.id, data.soItemId))
        .limit(1)
      if (!line) throw new AppError('Sales Order line not found', 404)
      if (line.soStatus === 'CANCELLED' || line.soStatus === 'CLOSED') {
        throw new AppError(`Sales Order ${line.soNo} is ${line.soStatus.toLowerCase()}`, 422)
      }
      if (itemId && itemId !== line.itemId) throw new AppError('The item does not match the Sales Order line', 422)
      if (soId && soId !== line.soId) throw new AppError('The Sales Order does not match the line', 422)
      itemId = line.itemId
      soId = line.soId
      if (!qty) {
        const [{ onWos }] = await db
          .select({ onWos: sql<string>`coalesce(sum(${workOrders.qty}), 0)` })
          .from(workOrders)
          .where(and(eq(workOrders.soItemId, data.soItemId), ne(workOrders.status, 'CANCELLED')))
        const left = Number(line.qty) - Number(onWos)
        if (left <= 0) {
          throw new AppError(`The whole line quantity of ${line.soNo} is already on work orders — enter a quantity to make more`, 422)
        }
        qty = String(left)
      }
      dueDate = dueDate ?? line.deliveryDate ?? line.soDeliveryDate
    }
    if (!itemId || !qty) throw new AppError('Item and quantity are required', 422)
    // Only released items (approved drawing + routing) go into production
    await assertItemsReleased([itemId], 'make them')
    const woNo = await generateNumber('WORK_ORDER')
    const [wo] = await db
      .insert(workOrders)
      .values({ ...data, itemId, qty, soId, dueDate, woNo, createdBy })
      .returning({ id: workOrders.id, woNo: workOrders.woNo, status: workOrders.status, soItemId: workOrders.soItemId })
    return wo
  },

  updateWorkOrder: async (id: string, data: UpdateWorkOrderBody) => {
    const [current] = await db.select({ status: workOrders.status, itemId: workOrders.itemId, qty: workOrders.qty, soId: workOrders.soId })
      .from(workOrders).where(eq(workOrders.id, id)).limit(1)
    if (!current) throw new AppError('Work order not found', 404)
    // After release the operations, lot, pieces and tasks are built from item + qty: they can't change any more
    if (current.status !== 'PLANNED') {
      const changed = (['itemId', 'qty', 'soId'] as const).filter(k => data[k] !== undefined && String(data[k]) !== String(current[k] ?? ''))
      if (changed.length) {
        throw new AppError('Item, quantity and sales order can only be changed before release — create another work order (or a new lot) instead', 422)
      }
    } else if (data.itemId && data.itemId !== current.itemId) {
      await assertItemsReleased([data.itemId], 'make them')
    }
    const [wo] = await db
      .update(workOrders)
      .set(data)
      .where(eq(workOrders.id, id))
      .returning({ id: workOrders.id, woNo: workOrders.woNo, status: workOrders.status })
    return wo
  },

  /** Operations + 1 lot + 1 task per operation, in one transaction (tasks.service.ts). */
  releaseWorkOrder: (id: string, userId: string | null = null) => taskFlow.releaseWorkOrder(id, userId),

  /** Cancels the open tasks too. */
  cancelWorkOrder: (id: string, reason?: string | null) => taskFlow.cancelWorkOrder(id, reason),

  holdWorkOrder: (id: string) => taskFlow.holdWorkOrder(id),

  /** Un-hold: back to RELEASED / IN_PROGRESS (PLANNED if never released). */
  resumeWorkOrder: (id: string) => taskFlow.resumeWorkOrder(id),

  getWorkOrderJobCards: async (woId: string) => {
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
    return rows.map(jc => ({ ...jc, ...jcProgress(jc) }))
  },

  // ── Job cards ───────────────────────────────────────────────────────────────

  listJobCards: async (params: ListJobCardsQuery) => {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const conditions: SQL[] = []
    if (params.status) conditions.push(eq(jobCards.status, params.status))
    if (params.machineId) conditions.push(eq(jobCards.machineId, params.machineId))
    if (params.operatorId) conditions.push(eq(jobCards.operatorId, params.operatorId))
    if (params.woId) conditions.push(eq(jobCards.woId, params.woId))
    if (params.search) conditions.push(ilike(jobCards.jcNo, `%${params.search}%`))

    const rows = await db
      .select({
        id: jobCards.id,
        jcNo: jobCards.jcNo,
        woId: jobCards.woId,
        status: jobCards.status,
        sequence: jobCards.sequence,
        plannedQty: jobCards.plannedQty,
        goodQty: jobCards.goodQty,
        rejectQty: jobCards.rejectQty,
        startedAt: jobCards.startedAt,
        completedAt: jobCards.completedAt,
        woNo: workOrders.woNo,
        itemName: items.name,
        itemCode: items.code,
        operationName: operations.name,
        machineName: machines.name,
        operatorName: employees.name,
      })
      .from(jobCards)
      .leftJoin(workOrders, eq(jobCards.woId, workOrders.id))
      .leftJoin(items, eq(workOrders.itemId, items.id))
      .leftJoin(operations, eq(jobCards.operationId, operations.id))
      .leftJoin(machines, eq(jobCards.machineId, machines.id))
      .leftJoin(employees, eq(jobCards.operatorId, employees.id))
      .where(where(conditions))
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(jobCards.createdAt))

    const jcList = rows.map(jc => ({
      ...jc,
      ...jcProgress(jc),
      workOrder: jc.woNo ? { woNo: jc.woNo, item: jc.itemName ? { name: jc.itemName, code: jc.itemCode } : null } : null,
      operation: jc.operationName ? { name: jc.operationName } : null,
      machine: jc.machineName ? { name: jc.machineName } : null,
      operator: jc.operatorName ? { name: jc.operatorName } : null,
    }))

    const [{ total }] = await db
      .select({ total: count() })
      .from(jobCards)
      .where(where(conditions))

    return { items: jcList, total: Number(total), page, pageSize }
  },

  getJobCard: async (id: string) => {
    const [row] = await db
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
        machineId: jobCards.machineId,
        operatorId: jobCards.operatorId,
        createdAt: jobCards.createdAt,
        qrCode: jobCards.qrCode,
        routingOperationId: jobCards.routingOperationId,
        woNo: workOrders.woNo,
        woStatus: workOrders.status,
        woQty: workOrders.qty,
        itemId: workOrders.itemId,
        itemName: items.name,
        itemCode: items.code,
        drawingNo: items.drawingNo,
        operationName: operations.name,
        machineName: machines.name,
        machineCode: machines.code,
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

    if (!row) throw new AppError('Job card not found', 404)

    return {
      id: row.id,
      jcNo: row.jcNo,
      status: row.status,
      plannedQty: row.plannedQty,
      goodQty: row.goodQty,
      rejectQty: row.rejectQty,
      ...jcProgress(row),
      startedAt: row.startedAt,
      completedAt: row.completedAt,
      sequence: row.sequence,
      isExternal: row.isExternal,
      materialLotId: row.materialLotId,
      woId: row.woId,
      machineId: row.machineId,
      operatorId: row.operatorId,
      createdAt: row.createdAt,
      qrCode: row.qrCode,
      routingOperationId: row.routingOperationId,
      itemName: row.itemName,
      workOrder: row.woId ? {
        woNo: row.woNo ?? '',
        status: row.woStatus,
        qty: row.woQty,
        item: row.itemName ? { id: row.itemId, name: row.itemName, code: row.itemCode, drawingNo: row.drawingNo } : null,
      } : null,
      operation: row.operationName ? { name: row.operationName } : null,
      machine: row.machineName ? { name: row.machineName, code: row.machineCode } : null,
      operator: row.operatorName ? { name: row.operatorName } : null,
    }
  },

  assignJobCard: async (id: string, machineId: string, operatorId: string) => {
    const [current] = await db.select({ status: jobCards.status }).from(jobCards).where(eq(jobCards.id, id)).limit(1)
    if (!current) throw new AppError('Job card not found', 404)
    if (!['PENDING', 'ASSIGNED'].includes(current.status)) {
      throw new AppError(`Cannot reassign a job card in ${current.status} status`, 400)
    }
    if ((await taskFlow.workOrderModeOfJobCard(id)) === 'tasks') {
      throw new AppError('This operation is planned in tasks — assign its tasks on the work order board', 409)
    }

    // Soft validation: warn but allow if no certification exists (can be enforced stricter)
    const [{ certs }] = await db
      .select({ certs: count() })
      .from(employeeCertifications)
      .where(and(eq(employeeCertifications.employeeId, operatorId), eq(employeeCertifications.machineId, machineId)))
    if (Number(certs) === 0) {
      console.warn(`Warning: Employee ${operatorId} has no certification for machine ${machineId}`)
    }

    const [jc] = await db
      .update(jobCards)
      .set({ machineId, operatorId, status: 'ASSIGNED' })
      .where(eq(jobCards.id, id))
      .returning({ id: jobCards.id, jcNo: jobCards.jcNo, status: jobCards.status, machineId: jobCards.machineId, operatorId: jobCards.operatorId })
    return { ...jc, operatorCertified: Number(certs) > 0 }
  },

  updateJobCard: async (id: string, data: UpdateJobCardBody) => {
    // Planned in tasks: machine, operator, quantity and in-house / outsourced live on the tasks — a change here
    // would be ignored by them. Other fields (setup time, material lot, subcontracting dates …) still save.
    if ((await taskFlow.workOrderModeOfJobCard(id)) === 'tasks') {
      const [current] = await db.select({
        machineId: jobCards.machineId, operatorId: jobCards.operatorId, plannedQty: jobCards.plannedQty, isExternal: jobCards.isExternal,
      }).from(jobCards).where(eq(jobCards.id, id)).limit(1)
      if (!current) throw new AppError('Job card not found', 404)
      const changed = (data.machineId !== undefined && (data.machineId ?? null) !== current.machineId)
        || (data.operatorId !== undefined && (data.operatorId ?? null) !== current.operatorId)
        || (data.plannedQty !== undefined && Number(data.plannedQty) !== Number(current.plannedQty))
        || (data.isExternal !== undefined && data.isExternal !== current.isExternal)
      if (changed) {
        throw new AppError('This operation is planned in tasks — change the machine, operator or pieces on its tasks (work order board)', 409)
      }
    }
    const [jc] = await db
      .update(jobCards)
      .set(data)
      .where(eq(jobCards.id, id))
      .returning({ id: jobCards.id, jcNo: jobCards.jcNo, status: jobCards.status })
    if (!jc) throw new AppError('Job card not found', 404)
    return jc
  },

  regenerateQr: async (id: string) => {
    const [jc] = await db.select({ jcNo: jobCards.jcNo }).from(jobCards).where(eq(jobCards.id, id)).limit(1)
    if (!jc) throw new AppError('Job card not found', 404)
    const qrCode = await generateJobCardQR(jc.jcNo)
    await db.update(jobCards).set({ qrCode }).where(eq(jobCards.id, id))
    return { qrCode }
  },

  // ── Scheduling ──────────────────────────────────────────────────────────────

  getScheduling: async () =>
    db
      .select({
        id: jobCards.id,
        jcNo: jobCards.jcNo,
        machineId: jobCards.machineId,
        machineCode: machines.code,
        machineName: machines.name,
        status: jobCards.status,
        startedAt: jobCards.startedAt,
        completedAt: jobCards.completedAt,
        sequence: jobCards.sequence,
      })
      .from(jobCards)
      .leftJoin(machines, eq(jobCards.machineId, machines.id))
      .where(notInArray(jobCards.status, ['COMPLETED', 'ON_HOLD']))
      .orderBy(asc(jobCards.sequence)),

  getMachineCapacity: async () => {
    const rows = await db
      .select({
        id: machines.id,
        code: machines.code,
        name: machines.name,
        status: machines.currentStatus,
        capacityHours: machines.shiftCapacityHours,
        assignedJobs: sql<number>`COUNT(${jobCards.id})::int`,
      })
      .from(machines)
      .leftJoin(jobCards, and(eq(jobCards.machineId, machines.id), notInArray(jobCards.status, ['COMPLETED', 'ON_HOLD'])))
      .where(eq(machines.isActive, true))
      .groupBy(machines.id)
      .orderBy(asc(machines.code))

    return rows.map(m => ({
      machine: { id: m.id, code: m.code, name: m.name, status: m.status },
      assignedJobs: Number(m.assignedJobs),
      capacityHours: m.capacityHours,
    }))
  },
}
