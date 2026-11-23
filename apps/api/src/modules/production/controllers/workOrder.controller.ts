import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { versionsForSteps } from '@/modules/engineering/ncProgramVersions'
import { workTypeOf } from '@/modules/master/stepWork'
// Work orders: list (with KPI summary), detail, create (optionally from a Sales Order line), update, release
// (operations + 1 lot + 1 task per operation, one transaction), hold, cancel, job cards and time analysis.
// Resume and finished goods are task actions (task.controller.ts).
import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, asc, sql, ilike, or, inArray, notInArray, lt, lte, gte, ne, isNull, SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  workOrders, jobCards, itemRoutings, routingOperations, machines, employees, items, salesOrders, soItems, operations, customers,
  productionLots, productionPieces, lotTasks, jobTimeLogs,
  materialIssues,
} from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { generateJobCardQR } from '@/utils/qrcode'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { canSeeCosts } from '@/utils/visibility'
import { emitToRoom } from '@/sockets'
import { assertItemsReleased } from '@/modules/master/itemRelease'
import { issuedQtyForWo, stockToPlan } from '@/modules/stores/itemStockLedger'
import { workOrderMaterial } from '@/modules/stores/workOrderMaterial'
import { inspectionSheet, workOrderSetups } from '@/modules/quality/inspectionSheet'
import { addOperation, finishAfter, holdOperation, restoreOperation, skipOperations, type AddOperationInput } from '../routeChanges'
import { issueItemToWo } from '@/modules/stores/controllers/itemStock.controller'
import { syncSalesOrderStatus } from '@/modules/sales/salesOrderStatus'
import { closeOpenDowntime } from '@/modules/shopfloor/shopfloorOps'
import { workOrderTimeAnalysis } from '@/modules/shopfloor/pieceTracking'
import { TERMINAL_TASK } from '../taskRules'
import {
  MAX_LOT_PIECES, announce, lockWorkOrder, closeTaskActivity, refreshMachine, recomputeWorkOrder, workOrderMode, createLotTasks,
  type TaskOp,
} from '../taskEngine'
import { OPEN_WO_STATUSES, CLOSED_WO_STATUSES, DAY_MS, pctOf, isWoOverdue, jcProgress, where, type WoStatus } from '../production.helpers'
import type { CreateWorkOrderBody, UpdateWorkOrderBody, ListWorkOrdersQuery } from '../production.validation'

/** The kind of a routing step (machine / in-house / outside), copied onto its job card */
const stepKind = (s: { workType?: string | null; isExternal?: boolean | null; operationType?: string | null }) => workTypeOf(s, s.operationType)

const CLOSED_WO: WoStatus[] = ['COMPLETED', 'CLOSED', 'CANCELLED']

/** A lot number names one lot only: not taken by another work order or an existing production lot (any case). */
const assertLotNoFree = async (tx: Pick<typeof db, 'select'>, lotNo: string, exceptWoId?: string) => {
  const [wo] = await tx.select({ woNo: workOrders.woNo }).from(workOrders)
    .where(and(sql`lower(${workOrders.lotNo}) = lower(${lotNo})`, exceptWoId ? ne(workOrders.id, exceptWoId) : undefined)).limit(1)
  if (wo) throw new AppError(`Lot number ${lotNo} is already used by ${wo.woNo} — enter another one`, 409)
  const [lot] = await tx.select({ lotNo: productionLots.lotNo }).from(productionLots)
    .where(sql`lower(${productionLots.lotNo}) = lower(${lotNo})`).limit(1)
  if (lot) throw new AppError(`Lot number ${lotNo} already exists — enter another one`, 409)
}

export const workOrderController = {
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
        conditions.push(or(ilike(workOrders.woNo, s), ilike(items.name, s), ilike(items.code, s))!)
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
          soNo: salesOrders.soNo,
          customerName: customers.name,
        })
        .from(workOrders)
        .leftJoin(items, eq(workOrders.itemId, items.id))
        .leftJoin(salesOrders, eq(workOrders.soId, salesOrders.id))
        .leftJoin(customers, eq(salesOrders.customerId, customers.id))
        .where(tq.whereWith(where(conditions)))
        .limit(pageSize)
        .offset(offset)
        .orderBy(...tq.orderBy(desc(workOrders.createdAt)))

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
        item: wo.itemName ? { id: wo.itemId, name: wo.itemName, code: wo.itemCode } : null,
        customer: wo.customerId ? { id: wo.customerId, name: wo.customerName } : null,
        jobCards: enrichedJobCards,
      })
    } catch (err) { next(err) }
  },

  /**
   * New work order. From a Sales Order line (`soItemId`): item and SO come from the line; qty (line qty − qty
   * already on its work orders) and due date (line / SO delivery date) too, unless given.
   */
  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data: CreateWorkOrderBody = req.body
      const createdBy: string = req.user!.userId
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

      const { operations: opRows, fromItemLotId, ...woData } = data

      const result = await db.transaction(async (tx) => {
        if (woData.lotNo) await assertLotNoFree(tx, woData.lotNo)
        const woNo = await generateNumber('WORK_ORDER', tx)
        const [wo] = await tx
          .insert(workOrders)
          .values({ ...woData, itemId, qty, soId, dueDate, woNo, createdBy })
          .returning({ id: workOrders.id, woNo: workOrders.woNo, status: workOrders.status, soItemId: workOrders.soItemId, lotNo: workOrders.lotNo })
        // Made from Item Stock: the pieces leave stock now and show as in production on that stock lot
        if (fromItemLotId) await issueItemToWo(tx, { lotId: fromItemLotId, woId: wo.id, qty: Number(qty) }, createdBy)

        // If manager provided operations on the form, create job cards immediately (no separate release needed)
        if (opRows && opRows.length > 0) {
          const sorted = [...opRows].sort((a, b) => a.sequence - b.sequence)
          // Each operation's kind: its routing step's when picked from the routing, else from the operation type
          const formTypes = new Map((await tx.select({ id: operations.id, type: operations.operationType }).from(operations)
            .where(inArray(operations.id, sorted.map(o => o.operationId)))).map(r => [r.id, r.type] as const))
          const stepKinds = new Map((await tx.select({ id: routingOperations.id, workType: routingOperations.workType }).from(routingOperations)
            .where(inArray(routingOperations.id, sorted.flatMap(o => (o.routingOperationId ? [o.routingOperationId] : []))))).map(r => [r.id, r.workType] as const))
          const formKind = (o: (typeof sorted)[number]) =>
            workTypeOf({ workType: o.isExternal ? 'OUTSIDE' : (o.routingOperationId ? stepKinds.get(o.routingOperationId) : null), isExternal: o.isExternal }, formTypes.get(o.operationId))
          const createdJcs: { id: string; jcNo: string; sequence: number }[] = []
          for (let i = 0; i < sorted.length; i++) {
            const op = sorted[i]
            const jcNo = await generateNumber('JOB_CARD', tx)
            const qrCode = await generateJobCardQR(jcNo)
            const [jc] = await tx.insert(jobCards).values({
              jcNo,
              woId: wo.id,
              operationId: op.operationId,
              routingOperationId: op.routingOperationId ?? null,
              sequence: i + 1,           // re-sequence 1,2,3… in the manager's chosen order
              plannedQty: qty,
              status: 'PENDING',
              workType: formKind(op),
              isExternal: formKind(op) === 'OUTSIDE',
              vendorId: op.vendorId ?? null,
              qrCode,
            }).returning({ id: jobCards.id, jcNo: jobCards.jcNo, sequence: jobCards.sequence })
            createdJcs.push(jc)
          }
          return { ...wo, jobCards: createdJcs }
        }

        return { ...wo, jobCards: [] }
      })

      success(res, result, 'Work order created', 201)
    } catch (err) { next(err) }
  },

  /** GET /work-orders/stock-to-plan?itemId=&soId= — item stock behind a new work order (shown on the form). */
  /** The bar of a work order whose item starts from bar: needed and issued so far. */
  material: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await workOrderMaterial(db, req.params.id))
    } catch (err) { next(err) }
  },

  stockToPlan: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { itemId, soId } = req.query as { itemId: string; soId?: string }
      success(res, await stockToPlan(db, itemId, soId || null))
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const data: UpdateWorkOrderBody = req.body
      const [current] = await db.select({ status: workOrders.status, itemId: workOrders.itemId, qty: workOrders.qty, soId: workOrders.soId })
        .from(workOrders).where(eq(workOrders.id, id)).limit(1)
      if (!current) throw new AppError('Work order not found', 404)
      if (data.lotNo !== undefined) {
        const [w] = await db.select({ lotNo: workOrders.lotNo }).from(workOrders).where(eq(workOrders.id, id)).limit(1)
        if ((data.lotNo ?? null) !== (w?.lotNo ?? null)) {
          if (current.status !== 'PLANNED') throw new AppError('The lot number can only be changed before release — its pieces carry it', 422)
          if (data.lotNo) await assertLotNoFree(db, data.lotNo, id)
        }
      }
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
      success(res, wo, 'Work order updated')
    } catch (err) { next(err) }
  },

  /**
   * Release (PLANNED → RELEASED): the operations (job cards) of the active approved routing, 1 lot = the whole
   * quantity with its pieces, and per operation 1 task holding every piece. One transaction, work order locked.
   */
  release: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const woId = req.params.id
      const userId: string | null = req.user?.userId ?? null
      const result = await db.transaction(async (tx) => {
        const wo = await lockWorkOrder(tx, woId)
        if (wo.status !== 'PLANNED') throw new AppError(`Work order ${wo.woNo} is ${wo.status} — only a PLANNED work order can be released`, 400)
        await assertItemsReleased([wo.itemId], 'release the work order')
        // What it is made from must be issued before it can start: the bar of an item that starts from bar,
        // otherwise the incoming item (from the vendor or the customer)
        const bar = await workOrderMaterial(tx, wo.id)
        if (bar.startFrom === 'BAR') {
          if (!bar.material || bar.needed === null) {
            throw new AppError(`${bar.itemCode} starts from bar: set its raw material and input weight first (Item → Details)`, 422)
          }
          if (bar.issued + 1e-9 < bar.needed) {
            throw new AppError(`Issue the bar to ${wo.woNo} before releasing it: ${bar.issued} of ${bar.needed} ${bar.material.unit} of ${bar.material.code} issued (Work order → Issued vs made)`, 422)
          }
        } else {
          const issued = await issuedQtyForWo(tx, wo.id)
          if (issued + 1e-9 < Number(wo.qty)) {
            throw new AppError(`Issue the item to ${wo.woNo} before releasing it: ${issued} of ${Number(wo.qty)} issued (Stores → Item Stock → Issue)`, 422)
          }
        }

        const qty = Number(wo.qty)
        if (!Number.isInteger(qty) || qty < 1) throw new AppError('The work order quantity must be a whole number of pieces to release it', 422)
        if (qty > MAX_LOT_PIECES) throw new AppError(`A work order released in one lot holds at most ${MAX_LOT_PIECES} pieces — split it into several work orders`, 422)

        // ── Step 1: resolve job cards ─────────────────────────────────────────
        // If manager already created job cards at WO-creation time, reuse them.
        // Otherwise fall back to pulling from the item's approved routing (classic path).
        const existingJcs = await tx
          .select({
            id: jobCards.id, jcNo: jobCards.jcNo, sequence: jobCards.sequence, status: jobCards.status,
            isExternal: jobCards.isExternal, vendorId: jobCards.vendorId,
            routingOperationId: jobCards.routingOperationId, ncProgramVersionId: jobCards.ncProgramVersionId,
            operationType: operations.operationType,
            firstOffQty: routingOperations.firstOffQty,
            settingApprovalRequired: routingOperations.settingApprovalRequired,
          })
          .from(jobCards)
          .leftJoin(operations, eq(jobCards.operationId, operations.id))
          .leftJoin(routingOperations, eq(jobCards.routingOperationId, routingOperations.id))
          .where(eq(jobCards.woId, wo.id))
          .orderBy(asc(jobCards.sequence))

        const createdJobCards: { id: string; jcNo: string; sequence: number; status: string }[] = []
        const ops: TaskOp[] = []

        if (existingJcs.length > 0) {
          // Manager already defined the operations at creation — use them as-is. The NC version each routing step
          // runs is fixed now, at release (a draft sent for prove-out before the released one), as on the classic path.
          const stepPrograms = await versionsForSteps(tx, existingJcs.flatMap(j => (j.routingOperationId ? [j.routingOperationId] : [])))
          for (const jc of existingJcs) {
            const program = jc.routingOperationId ? stepPrograms.get(jc.routingOperationId) : undefined
            if (program && !jc.ncProgramVersionId) {
              await tx.update(jobCards).set({ ncProgramVersionId: program.versionId }).where(eq(jobCards.id, jc.id))
            }
          }
          for (const jc of existingJcs) {
            createdJobCards.push({ id: jc.id, jcNo: jc.jcNo, sequence: jc.sequence, status: jc.status })
            ops.push({
              jobCardId: jc.id, sequence: jc.sequence,
              isExternal: jc.isExternal, vendorId: jc.vendorId,
              operationType: jc.operationType,
              firstOffQty: jc.firstOffQty, settingApprovalRequired: jc.settingApprovalRequired,
            })
          }
        } else {
          // Classic path: pull from the item's approved routing
          const [routing] = await tx
            .select({ id: itemRoutings.id, approvedAt: itemRoutings.approvedAt, needsReview: itemRoutings.needsReview })
            .from(itemRoutings)
            .where(and(eq(itemRoutings.itemId, wo.itemId), eq(itemRoutings.isActive, true)))
            .limit(1)
          if (!routing) throw new AppError('No active routing found for item — either add operations when creating the work order, or set up a routing in Engineering', 404)
          if (!routing.approvedAt) throw new AppError('The routing of this item is not approved yet', 422)
          if (routing.needsReview) throw new AppError('The routing must be reviewed first (the drawing changed)', 422)

          const steps = await tx
            .select({
              id: routingOperations.id, operationId: routingOperations.operationId, sequence: routingOperations.sequence,
              isExternal: routingOperations.isExternal, workType: routingOperations.workType, vendorId: routingOperations.vendorId, operationType: operations.operationType,
              firstOffQty: routingOperations.firstOffQty, settingApprovalRequired: routingOperations.settingApprovalRequired,
            })
            .from(routingOperations)
            .leftJoin(operations, eq(routingOperations.operationId, operations.id))
            .where(eq(routingOperations.routingId, routing.id))
            .orderBy(asc(routingOperations.sequence))
          if (!steps.length) throw new AppError('Active routing has no operations', 400)

          // The NC version each step runs (a draft sent for prove-out before the released one), kept on the job card
          const stepPrograms = await versionsForSteps(tx, steps.map(s => s.id))

          for (const step of steps) {
            const jcNo = await generateNumber('JOB_CARD', tx)
            const qrCode = await generateJobCardQR(jcNo)
            const ncProgramVersionId = stepPrograms.get(step.id)?.versionId ?? null
            const [jc] = await tx.insert(jobCards).values({
              jcNo, woId: wo.id, operationId: step.operationId, routingOperationId: step.id, sequence: step.sequence,
              plannedQty: wo.qty, status: 'PENDING', workType: stepKind(step), isExternal: stepKind(step) === 'OUTSIDE', vendorId: step.vendorId ?? null, qrCode,
              ncProgramVersionId,
            }).returning({ id: jobCards.id, jcNo: jobCards.jcNo, sequence: jobCards.sequence, status: jobCards.status })
            createdJobCards.push(jc)
            ops.push({ jobCardId: jc.id, sequence: step.sequence, workType: stepKind(step), isExternal: stepKind(step) === 'OUTSIDE', vendorId: step.vendorId ?? null, operationType: step.operationType, firstOffQty: step.firstOffQty, settingApprovalRequired: step.settingApprovalRequired })
          }
        }

        // 1 lot = the whole work order, pieces 1…qty
        const lotNo = wo.lotNo ?? await generateNumber('PRODUCTION_LOT', tx)
        // The bar's lot goes with the pieces: its heat number traces them (several lots: the first one issued)
        const [barLot] = await tx.select({ id: materialIssues.materialLotId }).from(materialIssues)
          .where(eq(materialIssues.woId, wo.id)).orderBy(asc(materialIssues.issuedAt)).limit(1)
        const [lot] = await tx.insert(productionLots).values({ lotNo, woId: wo.id, qty, materialLotId: barLot?.id ?? null, createdBy: userId })
          .returning({ id: productionLots.id, lotNo: productionLots.lotNo, qty: productionLots.qty })
        const pieceRows = Array.from({ length: qty }, (_, i) => ({
          lotId: lot.id, pieceNo: i + 1, serialNo: `${lotNo}-${String(i + 1).padStart(3, '0')}`,
        }))
        const pieceIds: string[] = []
        for (let i = 0; i < pieceRows.length; i += 500) {
          const inserted = await tx.insert(productionPieces).values(pieceRows.slice(i, i + 500)).returning({ id: productionPieces.id })
          pieceIds.push(...inserted.map(p => p.id))
        }

        const tasks = await createLotTasks(tx, wo.id, lot.id, pieceIds, ops)
        await tx.update(workOrders).set({ status: 'RELEASED' }).where(eq(workOrders.id, wo.id))
        const [woSo] = await tx.select({ soId: workOrders.soId }).from(workOrders).where(eq(workOrders.id, wo.id)).limit(1)
        await syncSalesOrderStatus(tx, woSo?.soId)

        return {
          workOrder: { id: wo.id, woNo: wo.woNo, status: 'RELEASED' as const },
          jobCards: createdJobCards,
          lot,
          tasks,
        }
      })
      emitToRoom('production', 'work-order-released', { woId, jcCount: result.jobCards.length })
      announce('tasks-changed', { woId })
      success(res, result, 'Work order released with its tasks')
    } catch (err) { next(err) }
  },

  /** Cancel: the open tasks are cancelled (running timers and downtime end, machines freed). */
  cancel: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const woId = req.params.id
      const reason: string | null | undefined = req.body.reason
      const updated = await db.transaction(async (tx) => {
        const wo = await lockWorkOrder(tx, woId)
        if (CLOSED_WO.includes(wo.status)) throw new AppError(`Cannot cancel a work order in ${wo.status} status`, 400)
        const now = new Date()
        const cancelled = await tx.update(lotTasks).set({ status: 'CANCELLED', updatedAt: now })
          .where(and(eq(lotTasks.woId, woId), notInArray(lotTasks.status, TERMINAL_TASK)))
          .returning({ id: lotTasks.id, jobCardId: lotTasks.jobCardId, machineId: lotTasks.machineId })
        for (const t of cancelled) {
          await closeTaskActivity(tx, t.id, 'STOP', now)
          if (t.machineId) await closeOpenDowntime(t.jobCardId, tx, t.machineId)
        }
        const [row] = await tx.update(workOrders)
          .set({ status: 'CANCELLED', notes: reason ? `${wo.notes ?? ''}\nCancelled: ${reason}`.trim() : wo.notes })
          .where(eq(workOrders.id, woId))
          .returning({ id: workOrders.id, woNo: workOrders.woNo, status: workOrders.status })
        for (const m of new Set(cancelled.map(t => t.machineId))) await refreshMachine(tx, m)
        if (cancelled.length) await recomputeWorkOrder(tx, woId)
        return { ...row, cancelledTasks: cancelled.length }
      })
      emitToRoom('dashboard', 'wo-cancelled', { workOrderId: woId })
      announce('work-order-changed', { woId, status: 'CANCELLED' })
      success(res, updated, 'Work order cancelled')
    } catch (err) { next(err) }
  },

  hold: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const woId = req.params.id
      const updated = await db.transaction(async (tx) => {
        const wo = await lockWorkOrder(tx, woId)
        if (CLOSED_WO.includes(wo.status)) throw new AppError(`Cannot hold a work order in ${wo.status} status`, 400)
        if (wo.status === 'ON_HOLD') throw new AppError(`Work order ${wo.woNo} is already on hold`, 400)
        const [row] = await tx.update(workOrders).set({ status: 'ON_HOLD' }).where(eq(workOrders.id, woId))
          .returning({ id: workOrders.id, woNo: workOrders.woNo, status: workOrders.status })
        // Running timers stop with the hold (no time is booked while it lasts); task statuses stay as they are
        const timed = await tx.selectDistinct({ taskId: jobTimeLogs.taskId, machineId: lotTasks.machineId }).from(jobTimeLogs)
          .innerJoin(lotTasks, eq(jobTimeLogs.taskId, lotTasks.id))
          .where(and(eq(lotTasks.woId, woId), isNull(jobTimeLogs.endedAt)))
        const now = new Date()
        for (const t of timed) if (t.taskId) await closeTaskActivity(tx, t.taskId, 'HOLD', now)
        return { row, timed }
      })
      for (const t of updated.timed) {
        announce('task-activity', { taskId: t.taskId, woId, machineId: t.machineId, activity: null, pieceId: null, clientId: null })
      }
      announce('work-order-changed', { woId, status: updated.row.status })
      success(res, updated.row, 'Work order put on hold')
    } catch (err) { next(err) }
  },

  jobCards: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const woId = req.params.id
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
      success(res, rows.map(jc => ({ ...jc, ...jcProgress(jc) })))
    } catch (err) { next(err) }
  },

  // Actual time per operation vs plan (costs only for roles that may see them)
  timeAnalysis: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const analysis = await workOrderTimeAnalysis(req.params.id)
      if (!canSeeCosts(req.user?.role)) {
        analysis.operations = analysis.operations.map((o) => {
          const { ratePerHour: _r, actualCost: _a, actualCostPerPiece: _ap, plannedCostPerPiece: _pp, ...rest } = o as Record<string, unknown>
          return rest as typeof o
        })
      }
      success(res, analysis)
    } catch (err) { next(err) }
  },
}
