import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
// Job cards (= operations of a batch): list, detail, update, assign machine + operator, QR code.
// Operations planned in tasks change their machine / operator / pieces on the tasks (batch board).
import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, ilike, sql, SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import { workOrders, jobCards, employeeCertifications, machines, employees, items, operations } from '@/db/schema'
import { generateJobCardQR } from '@/utils/qrcode'
import { AppError } from '@/middleware/errorHandler'
import { success, paginated } from '@/utils/response'
import { workOrderModeOfJobCard } from '../taskEngine'
import { jcProgress, where } from '../production.helpers'
import type { UpdateJobCardBody, ListJobCardsQuery } from '../production.validation'

export const jobCardController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(jobCards, ['id', 'jcNo', 'woId', 'status', 'sequence', 'plannedQty', 'goodQty', 'rejectQty', 'startedAt', 'completedAt']), jobCards.id)
      const params = req.query as unknown as ListJobCardsQuery
      const page = params.page ?? 1
      const pageSize = params.pageSize ?? 20
      const offset = (page - 1) * pageSize

      const conditions: SQL[] = []
      if (params.status) conditions.push(eq(jobCards.status, params.status))
      if (params.machineId) conditions.push(eq(jobCards.machineId, params.machineId))
      if (params.operatorId) conditions.push(eq(jobCards.operatorId, params.operatorId))
      if (params.woId) conditions.push(eq(jobCards.woId, params.woId))
      // Work to do only: a batch not released yet (or cancelled) has its job cards, but they are not work yet —
      // they show on that batch's own page (woId) only
      else conditions.push(sql`${jobCards.woId} in (select w.id from work_orders w where w.status not in ('PLANNED', 'CANCELLED'))`)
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
          // Machines and operators are planned on the job card's tasks: theirs when the card itself has none
          machineName: sql<string | null>`coalesce(${machines.name}, (select string_agg(distinct m.name, ', ') from lot_tasks t join machines m on m.id = t.machine_id where t.job_card_id = ${jobCards.id} and t.status <> 'CANCELLED'))`,
          operatorName: sql<string | null>`coalesce(${employees.name}, (select string_agg(distinct e.name, ', ') from lot_tasks t join employees e on e.id = t.operator_id where t.job_card_id = ${jobCards.id} and t.status <> 'CANCELLED'))`,
        })
        .from(jobCards)
        .leftJoin(workOrders, eq(jobCards.woId, workOrders.id))
        .leftJoin(items, eq(workOrders.itemId, items.id))
        .leftJoin(operations, eq(jobCards.operationId, operations.id))
        .leftJoin(machines, eq(jobCards.machineId, machines.id))
        .leftJoin(employees, eq(jobCards.operatorId, employees.id))
        .where(tq.whereWith(where(conditions)))
        .limit(pageSize)
        .offset(offset)
        .orderBy(...tq.orderBy(desc(jobCards.createdAt)))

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
        .where(tq.whereWith(where(conditions)))

      const r = { items: jcList, total: Number(total), page, pageSize }
      paginated(res, r.items, r.total, r.page, r.pageSize)
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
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
          machineName: sql<string | null>`coalesce(${machines.name}, (select string_agg(distinct m.name, ', ') from lot_tasks t join machines m on m.id = t.machine_id where t.job_card_id = ${jobCards.id} and t.status <> 'CANCELLED'))`,
          machineCode: sql<string | null>`coalesce(${machines.code}, (select string_agg(distinct m.code, ', ') from lot_tasks t join machines m on m.id = t.machine_id where t.job_card_id = ${jobCards.id} and t.status <> 'CANCELLED'))`,
          operatorName: sql<string | null>`coalesce(${employees.name}, (select string_agg(distinct e.name, ', ') from lot_tasks t join employees e on e.id = t.operator_id where t.job_card_id = ${jobCards.id} and t.status <> 'CANCELLED'))`,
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

      success(res, {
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
      })
    } catch (err) { next(err) }
  },

  assign: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { machineId, operatorId }: { machineId: string; operatorId: string } = req.body
      const id = req.params.id
      const [current] = await db.select({ status: jobCards.status }).from(jobCards).where(eq(jobCards.id, id)).limit(1)
      if (!current) throw new AppError('Job card not found', 404)
      if (!['PENDING', 'ASSIGNED'].includes(current.status)) {
        throw new AppError(`Cannot reassign a job card in ${current.status} status`, 400)
      }
      if ((await workOrderModeOfJobCard(id)) === 'tasks') {
        throw new AppError('This operation is planned in tasks — assign its tasks on the batch board', 409)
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
      success(res, { ...jc, operatorCertified: Number(certs) > 0 }, 'Job card assigned')
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const data: UpdateJobCardBody = req.body
      // Planned in tasks: machine, operator, quantity and in-house / outsourced live on the tasks — a change here
      // would be ignored by them. Other fields (setup time, material lot, subcontracting dates …) still save.
      if ((await workOrderModeOfJobCard(id)) === 'tasks') {
        const [current] = await db.select({
          machineId: jobCards.machineId, operatorId: jobCards.operatorId, plannedQty: jobCards.plannedQty, isExternal: jobCards.isExternal,
        }).from(jobCards).where(eq(jobCards.id, id)).limit(1)
        if (!current) throw new AppError('Job card not found', 404)
        const changed = (data.machineId !== undefined && (data.machineId ?? null) !== current.machineId)
          || (data.operatorId !== undefined && (data.operatorId ?? null) !== current.operatorId)
          || (data.plannedQty !== undefined && Number(data.plannedQty) !== Number(current.plannedQty))
          || (data.isExternal !== undefined && data.isExternal !== current.isExternal)
        if (changed) {
          throw new AppError('This operation is planned in tasks — change the machine, operator or pieces on its tasks (batch board)', 409)
        }
      }
      const [jc] = await db
        .update(jobCards)
        .set(data)
        .where(eq(jobCards.id, id))
        .returning({ id: jobCards.id, jcNo: jobCards.jcNo, status: jobCards.status })
      if (!jc) throw new AppError('Job card not found', 404)
      success(res, jc, 'Job card updated')
    } catch (err) { next(err) }
  },

  regenerateQr: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [jc] = await db.select({ jcNo: jobCards.jcNo }).from(jobCards).where(eq(jobCards.id, id)).limit(1)
      if (!jc) throw new AppError('Job card not found', 404)
      const qrCode = await generateJobCardQR(jc.jcNo)
      await db.update(jobCards).set({ qrCode }).where(eq(jobCards.id, id))
      success(res, { qrCode }, 'QR code regenerated')
    } catch (err) { next(err) }
  },
}
