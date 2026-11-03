// Live machine board: one snapshot per active machine — current task, open downtime, today's totals.
// GET /production/live → MachineLiveSnapshot[]
import { Request, Response, NextFunction, RequestHandler } from 'express'
import { and, asc, eq, gte, inArray, isNull, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  machines, employees, items, workOrders, jobCards, operations,
  lotTasks, downtimeLogs,
} from '@/db/schema'
import { success } from '@/utils/response'
import { startOfToday } from '@/modules/dashboard/dashboard.helpers'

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

    // 2. Current IN_PROGRESS lot task per machine (only one should be running per machine)
    const runningTasks = await db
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
    const openDowntimes = await db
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
    const todayTotals = await db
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
      }
    })

    success(res, snapshots)
  }),
}
