// Live machine board: one snapshot per active machine — current task, open downtime, today's totals.
// GET /production/live → MachineLiveSnapshot[]
import { Request, Response, NextFunction, RequestHandler } from 'express'
import { and, asc, eq, gte, inArray, isNull, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { alias } from 'drizzle-orm/pg-core'
import {
  machines, employees, items, workOrders, jobCards, operations,
  lotTasks, downtimeLogs, jobTimeLogs, pieceOperations, productionPieces, maintenanceTickets,
} from '@/db/schema'
import { claimsOf } from '@/modules/shopfloor/pieceClaims'
import { success } from '@/utils/response'
import { startOfToday } from '@/modules/dashboard/dashboard.helpers'
import { maybeTenant } from '@/platform/context'
import { connectionStatus } from '@/modules/machineConnect/machineConnect.service'

const handle = (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  async (req: Request, res: Response, next: NextFunction) => {
    try { await fn(req, res) } catch (err) { next(err) }
  }

export const liveController = {
  getLiveBoard: handle(async (_req, res) => {
    const today = startOfToday()

    // 1. All active machines ordered by code
    const allMachines = await db
      .select({
        id: machines.id,
        code: machines.code,
        name: machines.name,
        machineType: machines.machineType,
        currentStatus: machines.currentStatus,
      })
      .from(machines)
      .where(eq(machines.isActive, true))
      .orderBy(asc(machines.code))

    if (!allMachines.length) {
      success(res, [])
      return
    }

    const machineIds = allMachines.map((m) => m.id)

    // 2–4 side by side (each round trip to the database costs ~70 ms)
    // 2. Current IN_PROGRESS lot task per machine (only one should be running per machine)
    const runningQuery = db
      .select({
        machineId: lotTasks.machineId,
        taskId: lotTasks.id,
        woNo: workOrders.woNo,
        itemName: items.name,
        operationName: operations.name,
        operatorName: employees.name,
        qtyOk: lotTasks.qtyOk,
        qtyRejected: lotTasks.qtyRejected,
        plannedQty: lotTasks.plannedQty,
        startedAt: lotTasks.startedAt,
      })
      .from(lotTasks)
      .innerJoin(workOrders, eq(lotTasks.woId, workOrders.id))
      .leftJoin(jobCards, eq(lotTasks.jobCardId, jobCards.id))
      .leftJoin(operations, eq(jobCards.operationId, operations.id))
      .leftJoin(items, eq(workOrders.itemId, items.id))
      .leftJoin(employees, eq(lotTasks.operatorId, employees.id))
      .where(
        and(
          eq(lotTasks.status, 'IN_PROGRESS'),
          inArray(lotTasks.machineId, machineIds),
        ),
      )

    // 3. Open downtime per machine (end_time IS NULL)
    const downtimeQuery = db
      .select({
        machineId: downtimeLogs.machineId,
        reasonCategory: downtimeLogs.reasonCategory,
        startTime: downtimeLogs.startTime,
      })
      .from(downtimeLogs)
      .where(
        and(
          isNull(downtimeLogs.endTime),
          inArray(downtimeLogs.machineId, machineIds),
        ),
      )

    // 4. Today's totals from lot_tasks: sum qtyOk and qtyRejected for tasks started today on each machine
    const totalsQuery = db
      .select({
        machineId: lotTasks.machineId,
        todayGoodQty: sql<string>`coalesce(sum(${lotTasks.qtyOk}), 0)`,
        todayRejectQty: sql<string>`coalesce(sum(${lotTasks.qtyRejected}), 0)`,
      })
      .from(lotTasks)
      .where(
        and(
          inArray(lotTasks.machineId, machineIds),
          gte(lotTasks.startedAt, today),
        ),
      )
      .groupBy(lotTasks.machineId)

    // What the machines report themselves (machine connection module only)
    const signalsQuery = maybeTenant()?.modules.has('machine_connect') ? connectionStatus(machineIds) : Promise.resolve(null)
    // Open breakdown ticket per machine: the board names it when the machine is marked BREAKDOWN
    const ticketsQuery = db
      .select({ id: maintenanceTickets.id, ticketNo: maintenanceTickets.ticketNo, machineId: maintenanceTickets.machineId, reportedAt: maintenanceTickets.reportedAt })
      .from(maintenanceTickets)
      .where(and(
        inArray(maintenanceTickets.machineId, machineIds),
        eq(maintenanceTickets.ticketType, 'BREAKDOWN'),
        inArray(maintenanceTickets.status, ['OPEN', 'IN_PROGRESS', 'ON_HOLD']),
      ))
      .orderBy(asc(maintenanceTickets.reportedAt))
    const [runningTasks, openDowntimes, todayTotals, signals, openTickets] = await Promise.all([runningQuery, downtimeQuery, totalsQuery, signalsQuery, ticketsQuery])
    // Oldest open ticket per machine (the list is oldest first: keep the first one seen)
    const ticketByMachine = new Map<string, typeof openTickets[number]>()
    for (const t of openTickets) if (!ticketByMachine.has(t.machineId)) ticketByMachine.set(t.machineId, t)

    // 5. Piece level for the running tasks: the timer running now (what, which piece, by whom) and the pieces in process
    const taskIds = runningTasks.map(t => t.taskId)
    const timerOperator = alias(employees, 'timer_operator')
    const [timers, inProcess] = taskIds.length ? await Promise.all([
      db.select({
        taskId: jobTimeLogs.taskId, activity: jobTimeLogs.activity, label: jobTimeLogs.label, startedAt: jobTimeLogs.startedAt,
        pieceNo: productionPieces.pieceNo, serialNo: productionPieces.serialNo, operatorName: timerOperator.name,
      }).from(jobTimeLogs)
        .leftJoin(productionPieces, eq(jobTimeLogs.pieceId, productionPieces.id))
        .leftJoin(timerOperator, eq(jobTimeLogs.operatorId, timerOperator.id))
        .where(and(inArray(jobTimeLogs.taskId, taskIds), isNull(jobTimeLogs.endedAt))),
      db.select({ taskId: pieceOperations.taskId, pieceId: productionPieces.id, pieceNo: productionPieces.pieceNo })
        .from(pieceOperations).innerJoin(productionPieces, eq(pieceOperations.pieceId, productionPieces.id))
        .where(and(inArray(pieceOperations.taskId, taskIds), eq(pieceOperations.status, 'IN_PROCESS'))),
    ]) : [[], []]
    // Pieces open on a tablet right now (measuring / recording): their numbers
    const claimed = taskIds.flatMap(tid => Object.entries(claimsOf(tid)).map(([pieceId, c]) => ({ taskId: tid, pieceId, name: c.name })))
    const claimedNos = claimed.length
      ? await db.select({ id: productionPieces.id, pieceNo: productionPieces.pieceNo }).from(productionPieces).where(inArray(productionPieces.id, claimed.map(c => c.pieceId)))
      : []

    // Build maps for O(1) lookups
    const taskByMachine = new Map(runningTasks.map((t) => [t.machineId, t]))
    const downtimeByMachine = new Map(openDowntimes.map((d) => [d.machineId, d]))
    const totalsMap = new Map(todayTotals.map((t) => [t.machineId, t]))

    const now = Date.now()

    const snapshots = allMachines.map((m) => {
      const task = taskByMachine.get(m.id) ?? null
      const downtime = downtimeByMachine.get(m.id) ?? null
      const totals = totalsMap.get(m.id)

      return {
        machineId: m.id,
        code: m.code,
        name: m.name,
        machineType: m.machineType,
        currentStatus: m.currentStatus,
        currentTask: task
          ? {
            taskId: task.taskId,
            woNo: task.woNo,
            itemName: task.itemName ?? '',
            operationName: task.operationName ?? '',
            operatorName: task.operatorName ?? null,
            qtyOk: Number(task.qtyOk ?? 0),
            qtyRejected: Number(task.qtyRejected ?? 0),
            plannedQty: Number(task.plannedQty ?? 0),
            startedAt: task.startedAt?.toISOString() ?? null,
            /** What is being timed now on the machine: activity, piece, who, since when */
            timer: (() => {
              const t = timers.find(x => x.taskId === task.taskId)
              return t ? {
                activity: t.activity, label: t.label, startedAt: t.startedAt.toISOString(),
                pieceNo: t.pieceNo ?? null, serialNo: t.serialNo ?? null, operatorName: t.operatorName ?? null,
              } : null
            })(),
            /** Pieces in process at this job (numbers) */
            piecesInProcess: inProcess.filter(x => x.taskId === task.taskId).map(x => x.pieceNo).sort((a, b) => a - b),
            /** Pieces open on a tablet now: number + who */
            piecesOpen: claimed.filter(c => c.taskId === task.taskId)
              .map(c => ({ pieceNo: claimedNos.find(n => n.id === c.pieceId)?.pieceNo ?? null, name: c.name })),
          }
          : null,
        downtime: downtime
          ? {
            reasonCategory: downtime.reasonCategory,
            startTime: downtime.startTime.toISOString(),
            durationMin: Math.round((now - downtime.startTime.getTime()) / 60_000),
          }
          : null,
        todayGoodQty: Number(totals?.todayGoodQty ?? 0),
        todayRejectQty: Number(totals?.todayRejectQty ?? 0),
        /** The machine's own report (null: no machine connection, or this machine has no connector key) */
        signal: (() => {
          const s = signals?.get(m.id)
          return s?.connected ? s : null
        })(),
        /** The breakdown ticket still open on this machine (oldest), if any */
        openBreakdownTicket: (() => {
          const t = ticketByMachine.get(m.id)
          return t ? { id: t.id, ticketNo: t.ticketNo, reportedAt: t.reportedAt.toISOString() } : null
        })(),
      }
    })

    success(res, snapshots)
  }),
}
