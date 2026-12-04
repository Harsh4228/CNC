// Work orders: inspection sheet, step changes, list and detail.
import { drawingRevOf } from '@/modules/master/master.types'
import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, count, desc, asc, sql, ilike, or, inArray, notInArray, lt, lte, gte, SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import { workOrders, jobCards, machines, employees, items, salesOrders, operations, vendors } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { inspectionSheet, workOrderSetups } from '@/modules/quality/inspectionSheet'
import { addOperation, finishAfter, holdOperation, restoreOperation, skipOperations, type AddOperationInput } from '../../routeChanges'
import { workOrderMode } from '../../taskEngine'
import { OPEN_WO_STATUSES, CLOSED_WO_STATUSES, DAY_MS, pctOf, isWoOverdue, jcProgress, where } from '../../production.helpers'
import type { ListWorkOrdersQuery } from '../../production.validation'

/** Running first, then released / on hold / planned, then completed, cancelled last */
const statusRank = sql`case ${workOrders.status} when 'IN_PROGRESS' then 0 when 'RELEASED' then 1 when 'ON_HOLD' then 2 when 'PLANNED' then 3 when 'COMPLETED' then 4 else 5 end`

export const readHandlers = {
  /**
   * GET /work-orders/:id/inspection-sheet?jobCardId=|routingOperationId=&pieces=5|all|final
   * setting approval (first N pieces) or in-process (all pieces) of a setup, or the final inspection of the work order
   */
  inspectionSheet: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { jobCardId, routingOperationId, pieces } = req.query as unknown as { jobCardId?: string; routingOperationId?: string; pieces: number | 'all' | 'final' }
      const kind = pieces === 'final' ? 'final' : pieces === 'all' ? 'all' : 'setting'
      success(res, await inspectionSheet(req.params.id, { jobCardId, routingOperationId }, kind, kind === 'setting' ? Number(pieces) : 0))
    } catch (err) { next(err) }
  },

  // ── Route changes of a released work order (this order only) ──
  /** POST /work-orders/:id/operations/skip { jobCardIds, reason } */
  skipOperations: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const b = req.body as { jobCardIds: string[]; reason: string }
      const r = await skipOperations(req.params.id, b.jobCardIds, b.reason, req.user?.userId ?? null)
      success(res, r, `Skipped ${r.skipped.join(', ')}`)
    } catch (err) { next(err) }
  },
  /** POST /work-orders/:id/operations/finish-after { jobCardId, reason } — every later operation skipped */
  finishAfter: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const b = req.body as { jobCardId: string; reason: string }
      success(res, await finishAfter(req.params.id, b.jobCardId, b.reason, req.user?.userId ?? null), 'Later operations skipped')
    } catch (err) { next(err) }
  },
  /** POST /work-orders/:id/operations/:jobCardId/restore */
  restoreOperation: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await restoreOperation(req.params.id, req.params.jobCardId), 'Operation restored')
    } catch (err) { next(err) }
  },
  /** POST /work-orders/:id/operations { operationId, afterJobCardId, workType, vendorId } */
  addOperation: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await addOperation(req.params.id, req.body as AddOperationInput), 'Operation added', 201)
    } catch (err) { next(err) }
  },
  /** POST /work-orders/:id/operations/:jobCardId/hold { reason } · …/release-hold */
  holdOperation: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await holdOperation(req.params.id, req.params.jobCardId, true, (req.body as { reason?: string })?.reason ?? null), 'Operation on hold')
    } catch (err) { next(err) }
  },
  releaseOperation: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await holdOperation(req.params.id, req.params.jobCardId, false, null), 'Operation released')
    } catch (err) { next(err) }
  },

  /** GET /work-orders/:id/quality-setups — the setups the quality reports are made for (job cards, or routing steps before release) */
  qualitySetups: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await workOrderSetups(req.params.id))
    } catch (err) { next(err) }
  },

  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, {
        ...tableColumns(workOrders, ['id', 'woNo', 'soId', 'soItemId', 'qty', 'qtyCompleted', 'qtyRejected', 'startDate', 'dueDate', 'priority', 'status']),
        itemName: items.name, itemCode: items.code, 'item.name': items.name, 'item.code': items.code,
      }, workOrders.id)
      const params = req.query as unknown as ListWorkOrdersQuery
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
        // Lot number too (the work order's own, or any of its production lots) and the customer part no.
        conditions.push(or(ilike(workOrders.woNo, s), ilike(items.name, s), ilike(items.code, s), ilike(workOrders.lotNo, s), ilike(items.customerPartNo, s),
          sql`exists (select 1 from production_lots pl where pl.wo_id = ${workOrders.id} and pl.lot_no ilike ${s})`)!)
      }

      const woList = await db
        .select({
          id: workOrders.id,
          woNo: workOrders.woNo,
          lotNo: sql<string | null>`coalesce((select pl.lot_no from production_lots pl where pl.wo_id = ${workOrders.id} order by pl.created_at limit 1), ${workOrders.lotNo})`,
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
          customerPartNo: items.customerPartNo,
          drawingNo: items.drawingNo,
          drawingRev: drawingRevOf(items.id),
          soNo: salesOrders.soNo,
          customerName: vendors.name,
        })
        .from(workOrders)
        .leftJoin(items, eq(workOrders.itemId, items.id))
        .leftJoin(salesOrders, eq(workOrders.soId, salesOrders.id))
        .leftJoin(vendors, eq(salesOrders.customerId, vendors.id))
        .where(tq.whereWith(where(conditions)))
        .limit(pageSize)
        .offset(offset)
        // One item's work orders (Work Orders → item): running first, then open, then finished — newest first in each
        .orderBy(...tq.orderBy(...(params.itemId ? [asc(statusRank), desc(workOrders.createdAt)] : [desc(workOrders.createdAt)])))

      const enriched = woList.map(wo => ({
        ...wo,
        item: wo.itemName ? { name: wo.itemName, code: wo.itemCode, customerPartNo: wo.customerPartNo, drawingNo: wo.drawingNo, drawingRev: wo.drawingRev } : null,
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
        .where(tq.whereWith(where(conditions)))

      const r = {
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
      // Same shape as paginated() plus the KPI summary
      success(res, { ...r, limit: r.pageSize, totalPages: Math.ceil(r.total / r.pageSize) })
    } catch (err) { next(err) }
  },

  /** GET /work-orders/by-item — the items that have work orders (same filters), with counts; running ones first */
  byItem: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const params = req.query as unknown as ListWorkOrdersQuery
      const page = params.page ?? 1
      const pageSize = params.pageSize ?? 20
      const conditions: SQL[] = []
      if (params.status) conditions.push(eq(workOrders.status, params.status))
      if (params.search) {
        const s = `%${params.search}%`
        conditions.push(or(ilike(workOrders.woNo, s), ilike(items.name, s), ilike(items.code, s), ilike(workOrders.lotNo, s), ilike(items.customerPartNo, s),
          sql`exists (select 1 from production_lots pl where pl.wo_id = ${workOrders.id} and pl.lot_no ilike ${s})`)!)
      }
      const running = sql<number>`count(*) filter (where ${workOrders.status} = 'IN_PROGRESS')::int`
      const open = sql<number>`count(*) filter (where ${inArray(workOrders.status, OPEN_WO_STATUSES)})::int`
      const last = sql<Date>`max(${workOrders.createdAt})`.mapWith(workOrders.createdAt)
      const now = new Date()
      const rows = await db
        .select({
          itemId: items.id, name: items.name, code: items.code, customerPartNo: items.customerPartNo, drawingNo: items.drawingNo,
          drawingRev: drawingRevOf(items.id),
          total: sql<number>`count(*)::int`, running, open,
          completed: sql<number>`count(*) filter (where ${workOrders.status} = 'COMPLETED')::int`,
          overdue: sql<number>`count(*) filter (where ${lt(workOrders.dueDate, now)} and ${notInArray(workOrders.status, CLOSED_WO_STATUSES)})::int`,
          // Pieces on the open work orders: ordered and made OK so far
          openQty: sql<string>`coalesce(sum(${workOrders.qty}) filter (where ${inArray(workOrders.status, OPEN_WO_STATUSES)}), 0)`,
          openDone: sql<string>`coalesce(sum(${workOrders.qtyCompleted}) filter (where ${inArray(workOrders.status, OPEN_WO_STATUSES)}), 0)`,
          nextDue: sql<Date | null>`min(${workOrders.dueDate}) filter (where ${notInArray(workOrders.status, CLOSED_WO_STATUSES)})`.mapWith(workOrders.dueDate),
          lastAt: last,
        })
        .from(workOrders)
        .innerJoin(items, eq(workOrders.itemId, items.id))
        .where(where(conditions))
        .groupBy(items.id)
        .orderBy(desc(running), desc(open), desc(last))
        .limit(pageSize)
        .offset((page - 1) * pageSize)
      const [{ total }] = await db.select({ total: sql<number>`count(distinct ${workOrders.itemId})::int` })
        .from(workOrders).innerJoin(items, eq(workOrders.itemId, items.id)).where(where(conditions))
      success(res, { items: rows, total: Number(total), page, pageSize, totalPages: Math.max(1, Math.ceil(Number(total) / pageSize)) })
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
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
          customerPartNo: items.customerPartNo,
          drawingNo: items.drawingNo,
          drawingRev: drawingRevOf(items.id),
          customerId: vendors.id,
          customerName: vendors.name,
        })
        .from(workOrders)
        .leftJoin(items, eq(workOrders.itemId, items.id))
        .leftJoin(salesOrders, eq(workOrders.soId, salesOrders.id))
        .leftJoin(vendors, eq(salesOrders.customerId, vendors.id))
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
      const mode = await workOrderMode(id)
      // Task-based: pieces rejected at any operation (recomputeWorkOrder) — the same number as the list and board
      const qtyRejected = mode === 'tasks' || !jcRows.length
        ? Number(wo.qtyRejected ?? 0)
        : lastOpCards.reduce((sum, jc) => sum + Number(jc.rejectQty ?? 0), 0)
      const qty = Number(wo.qty ?? 0)

      success(res, {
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
        item: wo.itemName ? { id: wo.itemId, name: wo.itemName, code: wo.itemCode, customerPartNo: wo.customerPartNo, drawingNo: wo.drawingNo, drawingRev: wo.drawingRev } : null,
        customer: wo.customerId ? { id: wo.customerId, name: wo.customerName } : null,
        jobCards: enrichedJobCards,
      })
    } catch (err) { next(err) }
  },
}
