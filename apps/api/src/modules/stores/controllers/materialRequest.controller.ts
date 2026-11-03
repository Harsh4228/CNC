import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
// Material requests: the operator asks for material for one of their tasks → stores / admin sees it, may change
// the material, quantity or lot, and issues it (stock comes out of the lot, FIFO by default) or rejects it.
import { Request, Response, NextFunction } from 'express'
import { and, asc, count, desc, eq, ilike, notInArray, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { db } from '@/config/database'
import {
  materialRequests, materials, materialLots, workOrders, jobCards, operations, items, itemBom, lotTasks, machines,
  employees, users,
} from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import { success, paginated } from '@/utils/response'
import { hasPermission } from '@/modules/access/rolePermissions'
import { resolveEmployeeId } from '@/modules/shopfloor/shopfloorOps'
import type { CreateMaterialRequestInput, IssueMaterialRequestInput, MaterialRequestListQuery } from '../stores.validation'
import { pageOf, whereOf, availableQtySql } from '../stores.helpers'
import { issueStock } from '../issueStock'

const issuedMaterial = alias(materials, 'issued_material')
const decider = alias(users, 'decider')

/** Stores / admin: sees and decides every request. Everyone else: only their own. */
const isStores = (req: Request) => hasPermission(req.user?.role, 'stores.requests')
/** Planners may raise a request for any operator's task */
const isSupervisor = (req: Request) => hasPermission(req.user?.role, 'production.edit')

const rowSelect = {
  id: materialRequests.id,
  requestNo: materialRequests.requestNo,
  status: materialRequests.status,
  reason: materialRequests.reason,
  notes: materialRequests.notes,
  qtyRequested: materialRequests.qtyRequested,
  qtyIssued: materialRequests.qtyIssued,
  requestedAt: materialRequests.requestedAt,
  decidedAt: materialRequests.decidedAt,
  decisionNote: materialRequests.decisionNote,
  taskId: materialRequests.taskId,
  jobCardId: materialRequests.jobCardId,
  material: { id: materials.id, code: materials.code, name: materials.name, unit: materials.unit },
  issuedMaterial: { id: issuedMaterial.id, code: issuedMaterial.code, name: issuedMaterial.name, unit: issuedMaterial.unit },
  lotNo: materialLots.lotNo,
  woId: materialRequests.woId,
  woNo: workOrders.woNo,
  itemCode: items.code,
  itemName: items.name,
  operationName: operations.name,
  taskNo: lotTasks.taskNo,
  sequence: jobCards.sequence,
  machineCode: machines.code,
  requestedBy: employees.name,
  decidedBy: decider.username,
  /** What stock there is now of the requested material (for the stores screen) */
  available: sql<string>`(select ${availableQtySql} from ${materialLots} where ${materialLots.materialId} = ${materialRequests.materialId})`,
}

const baseQuery = () => db
  .select(rowSelect)
  .from(materialRequests)
  .innerJoin(materials, eq(materialRequests.materialId, materials.id))
  .leftJoin(issuedMaterial, eq(materialRequests.issuedMaterialId, issuedMaterial.id))
  .leftJoin(materialLots, eq(materialRequests.issuedLotId, materialLots.id))
  .innerJoin(workOrders, eq(materialRequests.woId, workOrders.id))
  .leftJoin(items, eq(workOrders.itemId, items.id))
  .innerJoin(jobCards, eq(materialRequests.jobCardId, jobCards.id))
  .leftJoin(operations, eq(jobCards.operationId, operations.id))
  .leftJoin(lotTasks, eq(materialRequests.taskId, lotTasks.id))
  .leftJoin(machines, eq(lotTasks.machineId, machines.id))
  .leftJoin(employees, eq(materialRequests.requestedByEmployee, employees.id))
  .leftJoin(decider, eq(materialRequests.decidedBy, decider.id))

const getRow = async (id: string) => {
  const [row] = await baseQuery().where(eq(materialRequests.id, id)).limit(1)
  return row
}

/** Lock a request that must still be pending */
const lockPending = async (tx: Parameters<Parameters<typeof db.transaction>[0]>[0], id: string) => {
  const [r] = await tx.select().from(materialRequests).where(eq(materialRequests.id, id)).for('update').limit(1)
  if (!r) throw new AppError('Material request not found', 404)
  if (r.status !== 'PENDING') throw new AppError(`${r.requestNo} is already ${r.status.toLowerCase()}`, 409)
  return r
}

export const materialRequestController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(materialRequests, ['id', 'requestNo', 'status', 'reason', 'notes', 'qtyRequested', 'qtyIssued', 'requestedAt', 'decidedAt', 'decisionNote', 'taskId', 'jobCardId', 'woId']), materialRequests.id)
      const q = req.query as unknown as MaterialRequestListQuery
      const { page, pageSize, offset } = pageOf(q, 50)
      const mineOnly = q.mine || !isStores(req)
      const where = tq.whereWith(whereOf([
        q.status ? eq(materialRequests.status, q.status) : undefined,
        mineOnly ? eq(materialRequests.requestedBy, req.user!.userId) : undefined,
        q.search ? or(
          ilike(materialRequests.requestNo, `%${q.search}%`), ilike(materials.name, `%${q.search}%`), ilike(materials.code, `%${q.search}%`),
          ilike(workOrders.woNo, `%${q.search}%`), ilike(employees.name, `%${q.search}%`),
        ) : undefined,
      ]))
      const rows = await baseQuery().where(where)
        // Pending first (oldest first — first come, first served), then the rest newest first
        .orderBy(...tq.orderBy(sql`case when ${materialRequests.status} = 'PENDING' then 0 else 1 end`,
          sql`case when ${materialRequests.status} = 'PENDING' then ${materialRequests.requestedAt} end asc`,
          desc(materialRequests.requestedAt)))
        .limit(pageSize).offset(offset)
      const [{ total }] = await db.select({ total: count() }).from(materialRequests)
        .innerJoin(materials, eq(materialRequests.materialId, materials.id))
        .innerJoin(workOrders, eq(materialRequests.woId, workOrders.id))
        .leftJoin(employees, eq(materialRequests.requestedByEmployee, employees.id))
        .where(where)
      paginated(res, rows, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  /** Counts per status (the stores menu badge, the operator's summary tiles) */
  summary: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const mineOnly = req.query.mine === 'true' || !isStores(req)
      const rows = await db.select({ status: materialRequests.status, n: count() }).from(materialRequests)
        .where(mineOnly ? eq(materialRequests.requestedBy, req.user!.userId) : undefined)
        .groupBy(materialRequests.status)
      const out = { PENDING: 0, ISSUED: 0, REJECTED: 0, CANCELLED: 0 }
      for (const r of rows) out[r.status] = Number(r.n)
      success(res, out)
    } catch (err) { next(err) }
  },

  /**
   * The materials to pick from for a task: the job's bill of materials first (with the quantity it needs), then
   * other active materials from the master (search by name / code). Each with the stock available now.
   */
  materials: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { taskId, search } = req.query as { taskId?: string; search?: string }
      const stock = db.select({ materialId: materialLots.materialId, available: availableQtySql.as('available') })
        .from(materialLots).groupBy(materialLots.materialId).as('stock')

      let bom: { id: string; code: string; name: string; unit: string; materialType: string; available: string; qtyPerPiece: string; suggestedQty: number }[] = []
      if (taskId) {
        const [t] = await db.select({ itemId: workOrders.itemId, plannedQty: lotTasks.plannedQty })
          .from(lotTasks).innerJoin(workOrders, eq(lotTasks.woId, workOrders.id)).where(eq(lotTasks.id, taskId)).limit(1)
        if (t) {
          const rows = await db.select({
            id: materials.id, code: materials.code, name: materials.name, unit: materials.unit, materialType: materials.materialType,
            available: sql<string>`coalesce(${stock.available}, 0)`, qtyPerPiece: itemBom.quantityPerPiece,
          }).from(itemBom)
            .innerJoin(materials, eq(itemBom.materialId, materials.id))
            .leftJoin(stock, eq(stock.materialId, materials.id))
            .where(and(eq(itemBom.itemId, t.itemId), eq(materials.isActive, true)))
            .orderBy(asc(materials.name))
          bom = rows.map((r) => ({ ...r, suggestedQty: Math.round(Number(r.qtyPerPiece) * t.plannedQty * 1000) / 1000 }))
        }
      }
      const bomIds = bom.map((b) => b.id)
      const others = await db.select({
        id: materials.id, code: materials.code, name: materials.name, unit: materials.unit, materialType: materials.materialType,
        available: sql<string>`coalesce(${stock.available}, 0)`,
      }).from(materials)
        .leftJoin(stock, eq(stock.materialId, materials.id))
        .where(and(
          eq(materials.isActive, true),
          bomIds.length ? notInArray(materials.id, bomIds) : undefined,
          search ? or(ilike(materials.name, `%${search}%`), ilike(materials.code, `%${search}%`)) : undefined,
        ))
        // In-stock materials first
        .orderBy(sql`coalesce(${stock.available}, 0) = 0`, asc(materials.name))
        .limit(40)
      success(res, { forJob: bom, others })
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CreateMaterialRequestInput
      const userId = req.user!.userId
      const employeeId = await resolveEmployeeId(userId)
      const [task] = await db.select({ id: lotTasks.id, taskNo: lotTasks.taskNo, status: lotTasks.status, operatorId: lotTasks.operatorId, jobCardId: lotTasks.jobCardId, woId: lotTasks.woId })
        .from(lotTasks).where(eq(lotTasks.id, data.taskId)).limit(1)
      if (!task) throw new AppError('Job not found', 404)
      if (task.status === 'DONE' || task.status === 'CANCELLED') throw new AppError(`${task.taskNo} is ${task.status === 'DONE' ? 'finished' : 'cancelled'} — material cannot be requested for it`, 400)
      if (!isSupervisor(req) && !isStores(req)) {
        if (!employeeId) throw new AppError('Your user account is not linked to an employee record', 400)
        if (task.operatorId !== employeeId) throw new AppError(`${task.taskNo} is not one of your jobs`, 403)
      }
      const [mat] = await db.select({ id: materials.id, isActive: materials.isActive }).from(materials).where(eq(materials.id, data.materialId)).limit(1)
      if (!mat || !mat.isActive) throw new AppError('Material not found', 404)

      const created = await db.transaction(async (tx) => {
        const requestNo = await generateNumber('MATERIAL_REQUEST', tx)
        const [row] = await tx.insert(materialRequests).values({
          requestNo,
          taskId: task.id,
          jobCardId: task.jobCardId,
          woId: task.woId,
          materialId: data.materialId,
          qtyRequested: String(data.qty),
          reason: data.reason,
          notes: data.notes ?? null,
          requestedBy: userId,
          requestedByEmployee: employeeId,
        }).returning({ id: materialRequests.id })
        return row
      })
      success(res, await getRow(created.id), 'Request sent to stores', 201)
    } catch (err) { next(err) }
  },

  /** Stores issues the request — possibly changed (material / quantity / lot); the stock comes out now. */
  issue: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as IssueMaterialRequestInput
      const userId = req.user!.userId
      await db.transaction(async (tx) => {
        const r = await lockPending(tx, req.params.id)
        const materialId = data.materialId ?? r.materialId
        const issued = await issueStock(tx, { jobCardId: r.jobCardId, materialId, materialLotId: data.materialLotId ?? null, qty: data.qty, issuedBy: userId })
        await tx.update(materialRequests).set({
          status: 'ISSUED',
          issuedMaterialId: materialId,
          qtyIssued: String(data.qty),
          issuedLotId: issued.materialLotId,
          issueId: issued.id,
          decidedBy: userId,
          decidedAt: new Date(),
          decisionNote: data.note ?? null,
        }).where(eq(materialRequests.id, r.id))
      })
      success(res, await getRow(req.params.id), 'Material issued — stock updated')
    } catch (err) { next(err) }
  },

  reject: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { note } = req.body as { note: string }
      await db.transaction(async (tx) => {
        const r = await lockPending(tx, req.params.id)
        await tx.update(materialRequests).set({ status: 'REJECTED', decidedBy: req.user!.userId, decidedAt: new Date(), decisionNote: note })
          .where(eq(materialRequests.id, r.id))
      })
      success(res, await getRow(req.params.id), 'Request rejected')
    } catch (err) { next(err) }
  },

  /** The requester takes back a request that is still pending */
  cancel: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await db.transaction(async (tx) => {
        const r = await lockPending(tx, req.params.id)
        if (r.requestedBy !== req.user!.userId && !isStores(req)) throw new AppError('Only the person who asked can cancel this request', 403)
        await tx.update(materialRequests).set({ status: 'CANCELLED', decidedBy: req.user!.userId, decidedAt: new Date() })
          .where(eq(materialRequests.id, r.id))
      })
      success(res, await getRow(req.params.id), 'Request cancelled')
    } catch (err) { next(err) }
  },
}
