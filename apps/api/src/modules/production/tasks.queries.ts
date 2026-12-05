// Read models of task-based production (docs/production-tasks.md §4): work order board, pieces matrix, machine
// queues, the operator's queue, task detail and the QC first-off list. TaskSummary is the one card shape all of
// them use. Piece states come from taskRules.classifyPiece (same rule as the actions).
import { drawingRevOf } from '@/modules/master/master.types'
import { findPrimaryRevision } from '@/modules/engineering/drawingLinks'
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, ne, or, sql, type SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  workOrders, jobCards, routingOperations, operations, machines, employees, vendors, users, items, salesOrders, productionLots, productionPieces, pieceOperations, lotTasks, jobTimeLogs, jobCardLogs, employeeCertifications,
  operationTools, operationGauges, tools, gauges, settingApprovals, cuttingInserts, ncProgramVersions,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { listLots } from '@/modules/shopfloor/pieceTracking'
import { classifyPiece, addToCounts, emptyCounts, type StateCounts, type PieceOpStatus, type PieceTrackStatus, type TaskPieceState } from './taskRules'
import { taskPieces, workOrderMode, finishedGoodsSummary, taskTrial, highestPocketSql } from './taskEngine'
import { pieceLockReason, trialMessage } from './trialBatch'

const LIVE_WO = ['RELEASED', 'IN_PROGRESS'] as const
const ACTIVE = ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'PAUSED'] as const
const ON_MACHINE = ['ASSIGNED', 'IN_PROGRESS', 'PAUSED'] as const
const DAY_MS = 24 * 60 * 60 * 1000

const priorityRank = sql`CASE ${workOrders.priority} WHEN 'URGENT' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'NORMAL' THEN 2 ELSE 3 END`
const ids = (values: string[]) => sql.join(values.map(v => sql`${v}`), sql`, `)

// ── TaskSummary ──────────────────────────────────────────────────────────────

const summaryColumns = {
  id: lotTasks.id, taskNo: lotTasks.taskNo, woId: lotTasks.woId, woNo: workOrders.woNo, woStatus: workOrders.status,
  itemCode: items.code, itemName: items.name, lotId: lotTasks.lotId, lotNo: productionLots.lotNo,
  operationId: lotTasks.jobCardId, sequence: lotTasks.sequence, operationName: operations.name, machineType: routingOperations.machineType,
  machineId: lotTasks.machineId, machineCode: machines.code, machineName: machines.name,
  operatorId: lotTasks.operatorId, operatorName: employees.name,
  status: lotTasks.status, queueRank: lotTasks.queueRank, plannedQty: lotTasks.plannedQty, qtyOk: lotTasks.qtyOk,
  qtyRejected: lotTasks.qtyRejected, qtyRework: lotTasks.qtyRework, firstOffStatus: lotTasks.firstOffStatus,
  isExternal: lotTasks.isExternal, vendorId: lotTasks.vendorId, vendorName: vendors.name, workType: jobCards.workType, vendorDays: routingOperations.vendorDays, heldAt: jobCards.heldAt, holdReason: jobCards.holdReason,
  dueDate: workOrders.dueDate, priority: workOrders.priority, startedAt: lotTasks.startedAt, completedAt: lotTasks.completedAt,
  pocketsNeeded: highestPocketSql(sql`"job_cards"."routing_operation_id"`),
}

/** Pieces per state for each task (one grouped query; classified with the same rule as the actions). */
const stateCounts = async (taskIds: string[]) => {
  const out = new Map<string, StateCounts>()
  if (!taskIds.length) return out
  const rows = await db.execute<{
    taskId: string; opStatus: PieceOpStatus; pieceStatus: PieceTrackStatus; prevStatus: PieceOpStatus | null; hasPrev: boolean; n: number
  }>(sql`
    SELECT r.task_id AS "taskId", r.op_status AS "opStatus", r.piece_status AS "pieceStatus", r.prev_status AS "prevStatus",
           r.has_prev AS "hasPrev", count(*)::int AS n
    FROM (
      SELECT po.task_id, po.status AS op_status, pp.status AS piece_status, prev.status AS prev_status,
             (pj.id IS NOT NULL) AS has_prev
      FROM piece_operations po
      JOIN production_pieces pp ON pp.id = po.piece_id
      JOIN job_cards jc ON jc.id = po.job_card_id
      LEFT JOIN LATERAL (
        SELECT j2.id FROM job_cards j2 WHERE j2.wo_id = jc.wo_id AND j2.sequence < jc.sequence AND j2.skipped_at IS NULL ORDER BY j2.sequence DESC LIMIT 1
      ) pj ON true
      LEFT JOIN piece_operations prev ON prev.piece_id = po.piece_id AND prev.job_card_id = pj.id
      WHERE po.task_id IN (${ids(taskIds)})
    ) r
    GROUP BY 1, 2, 3, 4, 5`)
  for (const r of rows) {
    const c = out.get(r.taskId) ?? emptyCounts()
    addToCounts(c, classifyPiece(r), Number(r.n))
    out.set(r.taskId, c)
  }
  return out
}

type SummaryRow = Awaited<ReturnType<typeof summaryRows>>[number]

const summaryRows = (where: SQL | undefined, orderBy: SQL[], limit?: number) => {
  const q = db
    .select(summaryColumns)
    .from(lotTasks)
    .innerJoin(workOrders, eq(lotTasks.woId, workOrders.id))
    .innerJoin(jobCards, eq(lotTasks.jobCardId, jobCards.id))
    .leftJoin(items, eq(workOrders.itemId, items.id))
    .leftJoin(productionLots, eq(lotTasks.lotId, productionLots.id))
    .leftJoin(operations, eq(jobCards.operationId, operations.id))
    .leftJoin(routingOperations, eq(jobCards.routingOperationId, routingOperations.id))
    .leftJoin(machines, eq(lotTasks.machineId, machines.id))
    .leftJoin(employees, eq(lotTasks.operatorId, employees.id))
    .leftJoin(vendors, eq(lotTasks.vendorId, vendors.id))
    .where(where)
    .orderBy(...orderBy)
  return limit ? q.limit(limit) : q
}

const toSummary = (r: SummaryRow, c: StateCounts = emptyCounts()) => ({
  id: r.id, taskNo: r.taskNo, woId: r.woId, woNo: r.woNo, woStatus: r.woStatus, itemCode: r.itemCode, itemName: r.itemName,
  lotId: r.lotId, lotNo: r.lotNo, operationId: r.operationId, sequence: r.sequence, operationName: r.operationName,
  machineType: r.machineType,
  machine: r.machineId ? { id: r.machineId, code: r.machineCode, name: r.machineName } : null,
  operator: r.operatorId ? { id: r.operatorId, name: r.operatorName } : null,
  status: r.status, queueRank: r.queueRank, plannedQty: r.plannedQty, qtyOk: r.qtyOk, qtyRejected: r.qtyRejected,
  qtyRework: r.qtyRework, readyQty: c.ready, waitingQty: c.waiting, inProcessQty: c.inProcess, atVendorQty: c.atVendor,
  firstOffStatus: r.firstOffStatus, isExternal: r.isExternal,
  /** MACHINE | MANUAL (in-house, no machine) | OUTSIDE (vendor) */
  workType: r.workType,
  /** Outside work: days the vendor usually takes */
  vendorDays: r.vendorDays,
  /** The operation is held on this work order: nothing new starts (the reason shows on the tablet) */
  heldAt: r.heldAt, holdReason: r.holdReason,
  vendor: r.vendorId ? { id: r.vendorId, name: r.vendorName } : null,
  dueDate: r.dueDate, priority: r.priority, startedAt: r.startedAt, completedAt: r.completedAt,
  /** Highest tool pocket the setup uses: a machine needs at least this many pockets */
  pocketsNeeded: r.pocketsNeeded,
})
export type TaskSummary = ReturnType<typeof toSummary>

/** TaskSummary cards for the tasks matching `where`. */
export const loadSummaries = async (where: SQL | undefined, orderBy: SQL[], limit?: number) => {
  const rows = await summaryRows(where, orderBy, limit)
  const counts = await stateCounts(rows.map(r => r.id))
  return rows.map(r => toSummary(r, counts.get(r.id)))
}

const byQueue = [asc(lotTasks.queueRank), asc(lotTasks.createdAt), asc(lotTasks.id)]
const byUrgency = [priorityRank, asc(workOrders.dueDate), asc(lotTasks.sequence), asc(lotTasks.createdAt)]

// ── Work order board / pieces matrix ─────────────────────────────────────────

const loadWorkOrder = async (woId: string) => {
  const [wo] = await db
    .select({
      id: workOrders.id, woNo: workOrders.woNo, qty: workOrders.qty, qtyCompleted: workOrders.qtyCompleted,
      qtyRejected: workOrders.qtyRejected, status: workOrders.status, priority: workOrders.priority,
      startDate: workOrders.startDate, dueDate: workOrders.dueDate, notes: workOrders.notes,
      soId: workOrders.soId, soItemId: workOrders.soItemId, soNo: salesOrders.soNo,
      itemId: workOrders.itemId, itemCode: items.code, itemName: items.name, drawingNo: items.drawingNo,
      customerPartNo: items.customerPartNo, drawingRev: drawingRevOf(items.id),
      customerId: vendors.id, customerName: vendors.name,
    })
    .from(workOrders)
    .leftJoin(items, eq(workOrders.itemId, items.id))
    .leftJoin(salesOrders, eq(workOrders.soId, salesOrders.id))
    .leftJoin(vendors, eq(salesOrders.customerId, vendors.id))
    .where(eq(workOrders.id, woId))
    .limit(1)
  if (!wo) throw new AppError('Work order not found', 404)
  const qty = Number(wo.qty ?? 0)
  const done = Number(wo.qtyCompleted ?? 0)
  return {
    id: wo.id, woNo: wo.woNo, qty: wo.qty, qtyCompleted: wo.qtyCompleted, qtyRejected: wo.qtyRejected,
    progressPct: qty > 0 ? Math.round((done / qty) * 100) : 0,
    status: wo.status, priority: wo.priority, startDate: wo.startDate, dueDate: wo.dueDate, notes: wo.notes,
    soItemId: wo.soItemId,
    salesOrder: wo.soId ? { id: wo.soId, soNo: wo.soNo } : null,
    customer: wo.customerId ? { id: wo.customerId, name: wo.customerName } : null,
    item: { id: wo.itemId, code: wo.itemCode, name: wo.itemName, drawingNo: wo.drawingNo, customerPartNo: wo.customerPartNo, drawingRev: wo.drawingRev },
  }
}

const operationsOf = (woId: string) =>
  db.select({
    id: jobCards.id, jcNo: jobCards.jcNo, sequence: jobCards.sequence, status: jobCards.status, isExternal: jobCards.isExternal, workType: jobCards.workType,
    skippedAt: jobCards.skippedAt, skipReason: jobCards.skipReason, heldAt: jobCards.heldAt, holdReason: jobCards.holdReason,
    plannedQty: jobCards.plannedQty, goodQty: jobCards.goodQty, rejectQty: jobCards.rejectQty,
    name: operations.name, machineType: routingOperations.machineType,
  })
    .from(jobCards)
    .leftJoin(operations, eq(jobCards.operationId, operations.id))
    .leftJoin(routingOperations, eq(jobCards.routingOperationId, routingOperations.id))
    .where(eq(jobCards.woId, woId))
    .orderBy(asc(jobCards.sequence))

const pieceTotals = async (woId: string) => {
  const [p] = await db
    .select({
      total: sql<number>`count(*)::int`,
      ok: sql<number>`count(*) FILTER (WHERE ${productionPieces.status} = 'OK')::int`,
      rejected: sql<number>`count(*) FILTER (WHERE ${productionPieces.status} IN ('REJECTED', 'SCRAPPED'))::int`,
      returned: sql<number>`count(*) FILTER (WHERE ${productionPieces.status} = 'RETURNED')::int`,
    })
    .from(productionPieces)
    .innerJoin(productionLots, eq(productionPieces.lotId, productionLots.id))
    .where(eq(productionLots.woId, woId))
  const total = Number(p?.total ?? 0)
  const ok = Number(p?.ok ?? 0)
  const rejected = Number(p?.rejected ?? 0)
  /** Sent back to the customer part-way (return challan) */
  const returned = Number(p?.returned ?? 0)
  return { total, ok, rejected, returned, open: Math.max(0, total - ok - rejected - returned) }
}

/** Board: per operation (stepper order) its totals and task cards. Legacy work orders: job-card totals, no tasks. */
export const workOrderBoard = async (woId: string) => {
  const wo = await loadWorkOrder(woId)
  const mode = await workOrderMode(woId)
  const [cards, lots, pieces, tasks] = await Promise.all([
    operationsOf(woId),
    listLots(woId),
    pieceTotals(woId),
    mode === 'tasks'
      ? loadSummaries(eq(lotTasks.woId, woId), [asc(lotTasks.sequence), ...byQueue])
      : Promise.resolve([] as TaskSummary[]),
  ])
  const operationsOut = cards.map((c) => {
    const own = tasks.filter(t => t.operationId === c.id)
    const totals = mode === 'tasks'
      ? own.reduce((s, t) => ({
        planned: s.planned + t.plannedQty, ok: s.ok + t.qtyOk, rejected: s.rejected + t.qtyRejected, rework: s.rework + t.qtyRework,
        ready: s.ready + t.readyQty, waiting: s.waiting + t.waitingQty, inProcess: s.inProcess + t.inProcessQty, atVendor: s.atVendor + t.atVendorQty,
      }), emptyCounts())
      : { ...emptyCounts(), planned: Number(c.plannedQty ?? 0), ok: Number(c.goodQty ?? 0), rejected: Number(c.rejectQty ?? 0) }
    return {
      id: c.id, jcNo: c.jcNo, sequence: c.sequence, name: c.name, machineType: c.workType === 'MACHINE' ? c.machineType : null, isExternal: c.isExternal,
      workType: c.workType,
      /** Skipped on this work order (out of the route) / held (nothing new starts there) */
      skippedAt: c.skippedAt, skipReason: c.skipReason, heldAt: c.heldAt, holdReason: c.holdReason,
      status: c.status, totals, tasks: own,
    }
  })
  return {
    wo, mode, lots, operations: operationsOut, pieces,
    finishedGoods: mode === 'tasks' ? await finishedGoodsSummary(woId) : null,
  }
}

/** Pieces matrix: every serial × operation with its state there and the task holding it. */
export const workOrderPieces = async (woId: string) => {
  await loadWorkOrder(woId)
  const mode = await workOrderMode(woId)
  // Skipped operations are out of the route: the matrix shows the operations the pieces go through
  const cards = (await operationsOf(woId)).filter(c => !c.skippedAt)
  const pieces = await db
    .select({
      id: productionPieces.id, serialNo: productionPieces.serialNo, pieceNo: productionPieces.pieceNo, status: productionPieces.status,
      lotId: productionPieces.lotId, lotNo: productionLots.lotNo, rejectReason: productionPieces.rejectReason,
    })
    .from(productionPieces)
    .innerJoin(productionLots, eq(productionPieces.lotId, productionLots.id))
    .where(eq(productionLots.woId, woId))
    .orderBy(asc(productionLots.createdAt), asc(productionPieces.pieceNo))
  const opRows = cards.length && pieces.length
    ? await db
      .select({ pieceId: pieceOperations.pieceId, jobCardId: pieceOperations.jobCardId, status: pieceOperations.status, taskId: pieceOperations.taskId, taskNo: lotTasks.taskNo })
      .from(pieceOperations)
      .leftJoin(lotTasks, eq(pieceOperations.taskId, lotTasks.id))
      .where(inArray(pieceOperations.jobCardId, cards.map(c => c.id)))
    : []
  const byKey = new Map(opRows.map(o => [`${o.pieceId}:${o.jobCardId}`, o]))
  return {
    mode,
    operations: cards.map(c => ({ id: c.id, sequence: c.sequence, name: c.name, isExternal: c.isExternal })),
    pieces: pieces.map((p) => {
      const ops: Record<string, { state: TaskPieceState; taskId: string | null; taskNo: string | null }> = {}
      cards.forEach((c, i) => {
        const here = byKey.get(`${p.id}:${c.id}`)
        const prev = i > 0 ? byKey.get(`${p.id}:${cards[i - 1].id}`) : undefined
        // No row (older work orders): not started there
        const state = classifyPiece({ opStatus: here?.status ?? 'QUEUED', pieceStatus: p.status, prevStatus: prev?.status ?? null, hasPrev: i > 0 })
        ops[c.id] = { state, taskId: here?.taskId ?? null, taskNo: here?.taskNo ?? null }
      })
      return { id: p.id, serialNo: p.serialNo, pieceNo: p.pieceNo, lotId: p.lotId, lotNo: p.lotNo, status: p.status, rejectReason: p.rejectReason, ops }
    }),
  }
}

// ── Machine queues ───────────────────────────────────────────────────────────

const machineColumns = {
  id: machines.id, code: machines.code, name: machines.name, machineType: machines.machineType, status: machines.currentStatus,
  /** Tool pockets (turret / magazine); null = not set */
  pockets: machines.toolMagazineCapacity,
}

/** One queue per active machine (ordered tasks) + OPEN tasks without a machine. */
export const machineQueues = async (machineType?: string | null) => {
  const ms = await db.select(machineColumns).from(machines)
    .where(and(eq(machines.isActive, true), machineType ? sql`${machines.machineType} = ${machineType}` : undefined))
    .orderBy(asc(machines.code))
  const [queued, unassigned] = await Promise.all([
    ms.length
      ? loadSummaries(and(
        inArray(lotTasks.machineId, ms.map(m => m.id)),
        inArray(lotTasks.status, [...ON_MACHINE]),
        inArray(workOrders.status, [...LIVE_WO, 'ON_HOLD']),
      ), byQueue)
      : Promise.resolve([] as TaskSummary[]),
    // Only machine work waits for a machine; in-house and outside work never goes in a machine queue
    loadSummaries(and(
      eq(lotTasks.status, 'OPEN'),
      isNull(lotTasks.machineId),
      eq(jobCards.workType, 'MACHINE'),
      inArray(workOrders.status, [...LIVE_WO]),
      machineType ? or(eq(routingOperations.machineType, machineType), isNull(routingOperations.machineType)) : undefined,
    ), byUrgency, 500),
  ])
  return {
    machines: ms.map(m => ({ machine: m, tasks: queued.filter(t => t.machine?.id === m.id) })),
    unassigned,
  }
}

// ── Operator ─────────────────────────────────────────────────────────────────

/** Machine types the operator has run (last 90 days) or is certified for. */
const operatorMachineTypes = async (operatorId: string) => {
  const since = new Date(Date.now() - 90 * DAY_MS)
  const [ran, ranCards, certified] = await Promise.all([
    db.selectDistinct({ t: machines.machineType }).from(jobTimeLogs).innerJoin(machines, eq(jobTimeLogs.machineId, machines.id))
      .where(and(eq(jobTimeLogs.operatorId, operatorId), gte(jobTimeLogs.startedAt, since))),
    db.selectDistinct({ t: machines.machineType }).from(jobCardLogs).innerJoin(machines, eq(jobCardLogs.machineId, machines.id))
      .where(and(eq(jobCardLogs.operatorId, operatorId), gte(jobCardLogs.timestamp, since))),
    db.selectDistinct({ t: machines.machineType }).from(employeeCertifications).innerJoin(machines, eq(employeeCertifications.machineId, machines.id))
      .where(and(eq(employeeCertifications.employeeId, operatorId), or(isNull(employeeCertifications.expiryDate), gte(employeeCertifications.expiryDate, new Date())))),
  ])
  return [...new Set([...ran, ...ranCards, ...certified].map(r => r.t))]
}

/**
 * "My work": per machine the tasks assigned to me first, then the other tasks queued on my machines (machines of
 * my tasks or where I booked time in the last 12 h); `canTake` = OPEN tasks of machine types I have run / am
 * certified for (all OPEN tasks when unknown), max 50.
 */
export const myQueue = async (operatorId: string, atMachineId?: string) => {
  // Independent reads together (the tablet polls this): my tasks, machines I booked time on, my machine types
  const [mine, recent, types] = await Promise.all([
    loadSummaries(and(
      eq(lotTasks.operatorId, operatorId),
      inArray(lotTasks.status, [...ACTIVE]),
      inArray(workOrders.status, [...LIVE_WO, 'ON_HOLD']),
    ), [sql`CASE ${lotTasks.status} WHEN 'IN_PROGRESS' THEN 0 WHEN 'PAUSED' THEN 1 ELSE 2 END`, ...byQueue]),
    db.selectDistinct({ machineId: jobTimeLogs.machineId }).from(jobTimeLogs)
      .where(and(eq(jobTimeLogs.operatorId, operatorId), gte(jobTimeLogs.startedAt, new Date(Date.now() - DAY_MS / 2)), isNotNull(jobTimeLogs.machineId))),
    operatorMachineTypes(operatorId),
  ])
  const machineIds = [...new Set([atMachineId, ...mine.map(t => t.machine?.id), ...recent.map(r => r.machineId)].filter((x): x is string => !!x))]

  const [ms, others, canTake] = await Promise.all([
    machineIds.length ? db.select(machineColumns).from(machines).where(inArray(machines.id, machineIds)).orderBy(asc(machines.code)) : Promise.resolve([]),
    machineIds.length
      ? loadSummaries(and(
        inArray(lotTasks.machineId, machineIds),
        inArray(lotTasks.status, [...ON_MACHINE]),
        // Free on my machines — and a job paused there by someone else (left by the last shift): whoever runs the
        // machine now can see it and continue it (take over)
        // and on the machine this tablet is signed in at: every job of the machine, whoever began it
        or(isNull(lotTasks.operatorId), and(eq(lotTasks.status, 'PAUSED'), ne(lotTasks.operatorId, operatorId)),
          atMachineId ? and(eq(lotTasks.machineId, atMachineId), ne(lotTasks.operatorId, operatorId)) : undefined),
        inArray(workOrders.status, [...LIVE_WO]),
      ), byQueue)
      : Promise.resolve([] as TaskSummary[]),
    loadSummaries(and(
      eq(lotTasks.status, 'OPEN'),
      isNull(lotTasks.machineId),
      isNull(lotTasks.operatorId),
      inArray(workOrders.status, [...LIVE_WO]),
      // Machine work of the machine types I run; in-house work (no machine) is open to every operator
      or(
        and(eq(jobCards.workType, 'MACHINE'), types.length ? or(inArray(routingOperations.machineType, types), isNull(routingOperations.machineType)) : undefined),
        eq(jobCards.workType, 'MANUAL'),
      ),
    ), byUrgency, 50),
  ])

  // The machine this tablet is signed in at first, then the others
  const ordered = atMachineId ? [...ms.filter(m => m.id === atMachineId), ...ms.filter(m => m.id !== atMachineId)] : ms
  const groups: { machine: (typeof ms)[number] | null; tasks: TaskSummary[] }[] = ordered.map(m => ({
    machine: m,
    tasks: [...mine.filter(t => t.machine?.id === m.id), ...others.filter(t => t.machine?.id === m.id)],
  }))
  const unplaced = mine.filter(t => !t.machine)
  if (unplaced.length) groups.push({ machine: null, tasks: unplaced })
  return { machines: groups, canTake }
}

/** Login → display name (its employee, else the username). */
const userName = async (userId: string | null) => {
  if (!userId) return null
  const [u] = await db.select({ username: users.username, name: employees.name }).from(users)
    .leftJoin(employees, eq(users.employeeId, employees.id)).where(eq(users.id, userId)).limit(1)
  return u ? { id: userId, name: u.name ?? u.username } : null
}

/** Everything the operator's task screen shows. */
export const taskDetail = async (taskId: string) => {
  const [task] = await db.select().from(lotTasks).where(eq(lotTasks.id, taskId)).limit(1)
  if (!task) throw new AppError('Task not found', 404)
  // One round of parallel queries (each costs a database round trip): only tools / gauges wait for the operation
  const opQuery = db.select({
      id: jobCards.id, jcNo: jobCards.jcNo, sequence: jobCards.sequence, status: jobCards.status, routingOperationId: jobCards.routingOperationId,
      name: operations.name, operationType: operations.operationType, machineType: routingOperations.machineType,
      setupTimeMin: routingOperations.setupTimeMin, cycleTimeMin: routingOperations.cycleTimeMin,
      loadUnloadTimeMin: routingOperations.loadUnloadTimeMin, unloadTimeMin: routingOperations.unloadTimeMin, measureTimeMin: routingOperations.measureTimeMin, qtyCheckEvery: routingOperations.qtyCheckEvery, usualBatch: routingOperations.usualBatch,
      drawingFile: routingOperations.drawingFile, setupSheetFile: routingOperations.setupSheetFile, fixturePhotoFile: routingOperations.fixturePhotoFile,
      workInstructions: routingOperations.workInstructions, ncProgramRef: routingOperations.ncProgramRef,
      fixtureCode: routingOperations.fixtureCode, spindleRpm: routingOperations.spindleRpm,
      cuttingSpeedMmin: routingOperations.cuttingSpeedMmin, feedMmRev: routingOperations.feedMmRev,
      depthOfCutMm: routingOperations.depthOfCutMm, coolantType: routingOperations.coolantType,
      surfaceFinishRa: routingOperations.surfaceFinishRa, qualityCheckType: routingOperations.qualityCheckType,
      inspectionFrequency: routingOperations.inspectionFrequency, notes: routingOperations.notes,
      // The NC program version this job card runs; a DRAFT is a prove-out run (dry run, single block, first-off proves it)
      ncVersion: ncProgramVersions.version, ncVersionStatus: ncProgramVersions.status,
    })
      .from(jobCards)
      .leftJoin(operations, eq(jobCards.operationId, operations.id))
      .leftJoin(routingOperations, eq(jobCards.routingOperationId, routingOperations.id))
      .leftJoin(ncProgramVersions, eq(jobCards.ncProgramVersionId, ncProgramVersions.id))
      .where(eq(jobCards.id, task.jobCardId))
      .limit(1)
      .then((r) => r)   // a real promise: the query runs once though it is awaited twice
  const opToolsGauges = opQuery.then(([op]) => Promise.all([
    op?.routingOperationId
      ? db.select({
        code: tools.code, name: tools.name, toolType: tools.toolType, specification: tools.specification, quantity: operationTools.quantity,
        toolPosition: operationTools.toolPosition, insertGrade: operationTools.insertGrade, lifeRemaining: tools.currentLifeRemaining,
        insertCode: cuttingInserts.code, insertSpec: cuttingInserts.grade,
      }).from(operationTools).innerJoin(tools, eq(operationTools.toolId, tools.id))
        .leftJoin(cuttingInserts, eq(operationTools.insertId, cuttingInserts.id))
        .where(eq(operationTools.routingOperationId, op.routingOperationId))
        .then(rows => rows.map(({ insertCode, insertSpec, ...t }) => ({
          ...t,
          // The insert picked on the routing; older steps only have free text
          insertGrade: insertCode ? [insertCode, insertSpec].filter(Boolean).join(' ') : t.insertGrade,
        })))
      : Promise.resolve([]),
    op?.routingOperationId
      ? db.select({
        parameter: operationGauges.parameter, nominalMm: operationGauges.nominalMm, tolerancePlusMm: operationGauges.tolerancePlusMm,
        toleranceMinusMm: operationGauges.toleranceMinusMm, unit: operationGauges.unit, checkFrequency: operationGauges.checkFrequency,
        gaugeCode: gauges.code, gaugeName: gauges.name, notes: operationGauges.notes,
      }).from(operationGauges).leftJoin(gauges, eq(operationGauges.gaugeId, gauges.id)).where(eq(operationGauges.routingOperationId, op.routingOperationId))
      : Promise.resolve([]),
  ]))
  const woQuery = loadWorkOrder(task.woId)
  const [[summary], wo, [op], [opTools, opGauges], pieces, timeline, decidedBy, firstOffPiece, reusedFrom, partDrawing, approvalRows] = await Promise.all([
    loadSummaries(eq(lotTasks.id, taskId), byQueue),
    woQuery,
    opQuery,
    opToolsGauges,
    taskPieces(db, task),
    taskTimeline(taskId),
    userName(task.firstOffBy),
    task.firstOffPieceId
      ? db.select({ id: productionPieces.id, serialNo: productionPieces.serialNo, pieceNo: productionPieces.pieceNo })
        .from(productionPieces).where(eq(productionPieces.id, task.firstOffPieceId)).limit(1).then(r => r[0] ?? null)
      : Promise.resolve(null),
    task.firstOffReusedFrom
      ? db.select({ id: lotTasks.id, taskNo: lotTasks.taskNo }).from(lotTasks).where(eq(lotTasks.id, task.firstOffReusedFrom)).limit(1).then(r => r[0] ?? null)
      : Promise.resolve(null),
    // The part's own drawing and 3D model: the operator opens them unless the step has its own drawing
    woQuery.then(w => findPrimaryRevision(db, w.item.id)),
    task.settingApprovalId
      ? db.select({ id: settingApprovals.id, approvalNo: settingApprovals.approvalNo, status: settingApprovals.status, rejectionReason: settingApprovals.rejectionReason })
        .from(settingApprovals).where(eq(settingApprovals.id, task.settingApprovalId)).limit(1)
      : Promise.resolve([]),
  ])

  const counts = pieces.reduce((c, p) => addToCounts(c, p.state), emptyCounts())
  const trial = taskTrial(task, pieces)
  const [approval] = approvalRows

  return {
    mode: 'tasks' as const,
    task: {
      ...summary,
      notes: task.notes, assignedAt: task.assignedAt, challanNo: task.challanNo, sentAt: task.sentAt, sentQty: task.sentQty,
      expectedReturn: task.expectedReturn, receivedAt: task.receivedAt,
    },
    wo,
    item: wo.item,
    operation: op ? {
      ...op, drawingNo: wo.item.drawingNo, tools: opTools, gauges: opGauges,
      partDrawingFile: partDrawing?.filePath ?? null, partModelFile: partDrawing?.modelFilePath ?? null,
    } : null,
    firstOff: {
      status: task.firstOffStatus,
      piece: firstOffPiece,
      requestedAt: task.firstOffRequestedAt,
      by: decidedBy,
      at: task.firstOffAt,
      note: task.firstOffNote,
      reusedFrom,
      /** Pieces may be recorded OK */
      cleared: ['APPROVED', 'OVERRIDDEN', 'REUSED', 'NOT_REQUIRED'].includes(task.firstOffStatus),
    },
    /** Trial batch: the first N pieces need setting approval before the others can be made */
    trial: {
      status: trial.status, qty: trial.qty, made: trial.made, lockedCount: trial.lockedCount, canSend: trial.canSend,
      pieceIds: trial.pieceIds,
      message: trialMessage(trial, { rejectedNote: approval?.rejectionReason ?? task.firstOffNote }),
      approval: approval ?? null,
    },
    pieces: pieces.map(p => ({
      id: p.pieceId, serialNo: p.serialNo, pieceNo: p.pieceNo, lotId: p.lotId, state: p.state,
      /** Why the piece cannot be worked on yet (null = it can) */
      lockedReason: pieceLockReason({ trial, pieceId: p.pieceId }),
      inTrial: trial.pieceIds.includes(p.pieceId),
      startedAt: p.opStatus === 'QUEUED' ? null : p.startedAt, completedAt: p.completedAt, rejectReason: p.rejectReason,
    })),
    counts: { ...counts, total: pieces.length, rejectedEarlier: pieces.filter(p => p.state === 'REJECTED_EARLIER').length },
    timeline,
  }
}

/** The task's time: the running activity, minutes per activity and the latest logs (task screen; timer answers). */
export const taskTimeline = async (taskId: string) => {
  // Called on every timer tap and poll: totals come from SQL sums, only the latest logs (+ the running one) are loaded
  const logColumns = {
    id: jobTimeLogs.id, activity: jobTimeLogs.activity, label: jobTimeLogs.label, startedAt: jobTimeLogs.startedAt, endedAt: jobTimeLogs.endedAt,
    durationSec: jobTimeLogs.durationSec, pieceId: jobTimeLogs.pieceId, serialNo: productionPieces.serialNo,
    operatorName: employees.name,
  }
  const logsWhere = (where: SQL | undefined, limit?: number) => {
    const q = db.select(logColumns)
      .from(jobTimeLogs)
      .leftJoin(productionPieces, eq(jobTimeLogs.pieceId, productionPieces.id))
      .leftJoin(employees, eq(jobTimeLogs.operatorId, employees.id))
      .where(where)
      .orderBy(desc(jobTimeLogs.startedAt))
    return limit ? q.limit(limit) : q
  }
  const [logs, running, closed] = await Promise.all([
    logsWhere(eq(jobTimeLogs.taskId, taskId), 30),
    logsWhere(and(eq(jobTimeLogs.taskId, taskId), isNull(jobTimeLogs.endedAt))),
    db.select({
      activity: jobTimeLogs.activity,
      sec: sql<string>`coalesce(sum(coalesce(${jobTimeLogs.durationSec}, 0)), 0)`,
      lastStart: sql<string>`max(${jobTimeLogs.startedAt})`.mapWith(jobTimeLogs.startedAt),
    }).from(jobTimeLogs)
      .where(and(eq(jobTimeLogs.taskId, taskId), isNotNull(jobTimeLogs.endedAt)))
      .groupBy(jobTimeLogs.activity),
  ])

  const now = Date.now()
  const secOf = (l: { endedAt: Date | null; durationSec: string | null; startedAt: Date }) =>
    (l.endedAt ? Number(l.durationSec ?? 0) : Math.max(0, (now - l.startedAt.getTime()) / 1000))
  // Activities in the order of their latest log (newest first), as when every log was summed here
  const parts = [
    ...closed.map(c => ({ activity: c.activity, sec: Number(c.sec ?? 0), lastStart: new Date(c.lastStart).getTime() })),
    ...running.map(r => ({ activity: r.activity, sec: secOf(r), lastStart: r.startedAt.getTime() })),
  ]
  const latest = new Map<string, number>()
  for (const p of parts) latest.set(p.activity, Math.max(latest.get(p.activity) ?? -Infinity, p.lastStart))
  const byActivity: Record<string, number> = {}
  for (const a of [...latest.keys()].sort((x, y) => latest.get(y)! - latest.get(x)!)) byActivity[a] = 0
  for (const p of parts) byActivity[p.activity] += p.sec
  const current = running[0] ?? null
  return {
    current: current ? { id: current.id, activity: current.activity, label: current.label, startedAt: current.startedAt, pieceId: current.pieceId, serialNo: current.serialNo } : null,
    minutesByActivity: Object.fromEntries(Object.entries(byActivity).map(([a, s]) => [a, +(s / 60).toFixed(2)])),
    totalMin: +(Object.values(byActivity).reduce((s, v) => s + v, 0) / 60).toFixed(2),
    recent: logs.map(l => ({
      id: l.id, activity: l.activity, label: l.label, startedAt: l.startedAt, endedAt: l.endedAt, seconds: +secOf(l).toFixed(1),
      serialNo: l.serialNo, operatorName: l.operatorName, running: !l.endedAt,
    })),
  }
}

// ── QC ───────────────────────────────────────────────────────────────────────

/** Tasks waiting for a first-off decision (oldest request first), with what QC needs to inspect. */
export const firstOffRequests = async () => {
  const rows = await db
    .select({
      id: lotTasks.id, requestedAt: lotTasks.firstOffRequestedAt, pieceId: lotTasks.firstOffPieceId,
      trialQty: lotTasks.trialQty, settingApprovalId: lotTasks.settingApprovalId, approvalNo: settingApprovals.approvalNo,
      serialNo: productionPieces.serialNo, pieceNo: productionPieces.pieceNo,
      jcNo: jobCards.jcNo, routingOperationId: jobCards.routingOperationId, itemId: workOrders.itemId, drawingNo: items.drawingNo,
    })
    .from(lotTasks)
    .innerJoin(jobCards, eq(lotTasks.jobCardId, jobCards.id))
    .innerJoin(workOrders, eq(lotTasks.woId, workOrders.id))
    .leftJoin(items, eq(workOrders.itemId, items.id))
    .leftJoin(productionPieces, eq(lotTasks.firstOffPieceId, productionPieces.id))
    .leftJoin(settingApprovals, eq(lotTasks.settingApprovalId, settingApprovals.id))
    .where(and(eq(lotTasks.firstOffStatus, 'REQUESTED'), inArray(lotTasks.status, [...ACTIVE])))
    .orderBy(asc(lotTasks.firstOffRequestedAt))
  if (!rows.length) return []
  const summaries = await loadSummaries(inArray(lotTasks.id, rows.map(r => r.id)), byQueue)
  return rows.map((r) => {
    const s = summaries.find(x => x.id === r.id)!
    return {
      ...s,
      requestedAt: r.requestedAt,
      piece: r.pieceId ? { id: r.pieceId, serialNo: r.serialNo, pieceNo: r.pieceNo } : null,
      jcNo: r.jcNo, itemId: r.itemId, drawingNo: r.drawingNo, routingOperationId: r.routingOperationId,
      trialQty: r.trialQty, settingApprovalId: r.settingApprovalId, approvalNo: r.approvalNo,
    }
  })
}
