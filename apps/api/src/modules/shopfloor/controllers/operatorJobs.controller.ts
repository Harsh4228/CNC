// HTTP handlers for the operator job lists: available jobs, my jobs, today history and summary.
import { Request, Response, NextFunction } from 'express'
import { eq, and, desc, sql, gte, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { jobCards, pieceLogs, machines, items, operations, workOrders } from '@/db/schema'
import { success } from '@/utils/response'
import { resolveListOperator } from '../actor'
import { withCurrent, jobListQuery } from '../jobLists'
import { dayWindow, withProgress } from '../shopfloor.helpers'
import { hasTasksSql } from '../shopfloorOps'

export const operatorJobsController = {
  getAvailableJobs: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db
        .select({
          id: jobCards.id,
          jcNo: jobCards.jcNo,
          status: jobCards.status,
          plannedQty: jobCards.plannedQty,
          goodQty: jobCards.goodQty,
          machineId: jobCards.machineId,
          operatorId: jobCards.operatorId,
          sequence: jobCards.sequence,
          machineName: machines.name,
          machineCode: machines.code,
          operationName: operations.name,
          itemName: items.name,
          itemCode: items.code,
          woNo: workOrders.woNo,
          priority: workOrders.priority,
          dueDate: workOrders.dueDate,
        })
        .from(jobCards)
        .leftJoin(machines, eq(jobCards.machineId, machines.id))
        .leftJoin(operations, eq(jobCards.operationId, operations.id))
        .leftJoin(workOrders, eq(jobCards.woId, workOrders.id))
        .leftJoin(items, eq(workOrders.itemId, items.id))
        // Outsourced steps are handled by subcontracting, never on a shop-floor machine
        // Task-based operations are listed as tasks (my-queue), not as job cards
        .where(and(inArray(jobCards.status, ['PENDING', 'ASSIGNED']), eq(jobCards.isExternal, false), sql`NOT ${hasTasksSql}`))
        .orderBy(jobCards.createdAt)
      success(res, await withCurrent(rows.map(withProgress)))
    } catch (err) { next(err) }
  },

  getMyJobs: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const operatorId = await resolveListOperator(req)
      if (!operatorId) return success(res, [])
      const rows = await jobListQuery().where(and(
        eq(jobCards.operatorId, operatorId),
        inArray(jobCards.status, ['PENDING', 'ASSIGNED', 'IN_PROGRESS', 'PAUSED']),
        eq(jobCards.isExternal, false),
      ))
      success(res, await withCurrent(rows.map(withProgress)))
    } catch (err) { next(err) }
  },

  getMyHistory: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const operatorId = await resolveListOperator(req)
      if (!operatorId) return success(res, [])
      const { start } = dayWindow()
      const rows = await jobListQuery()
        .where(and(
          eq(jobCards.operatorId, operatorId),
          eq(jobCards.status, 'COMPLETED'),
          gte(jobCards.completedAt, start),
        ))
        .orderBy(desc(jobCards.completedAt))
      success(res, rows.map(withProgress))
    } catch (err) { next(err) }
  },

  /** Operator's own output today (from piece logs) — drives the OperatorHome stat tiles. */
  getMySummary: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const operatorId = await resolveListOperator(req)
      if (!operatorId) return success(res, { goodQty: 0, rejectQty: 0, totalQty: 0, yieldPct: 0, completedToday: 0 })
      const { start } = dayWindow()
      const [[pieces], [done]] = await Promise.all([
        db
          .select({
            goodQty: sql<string>`COALESCE(SUM(${pieceLogs.goodQty}), 0)`,
            rejectQty: sql<string>`COALESCE(SUM(${pieceLogs.rejectQty}), 0)`,
          })
          .from(pieceLogs)
          .where(and(eq(pieceLogs.operatorId, operatorId), gte(pieceLogs.loggedAt, start))),
        db
          .select({ count: sql<number>`COUNT(*)::int` })
          .from(jobCards)
          .where(and(eq(jobCards.operatorId, operatorId), eq(jobCards.status, 'COMPLETED'), gte(jobCards.completedAt, start))),
      ])
      const goodQty = Number(pieces?.goodQty ?? 0)
      const rejectQty = Number(pieces?.rejectQty ?? 0)
      const totalQty = goodQty + rejectQty
      success(res, {
        goodQty,
        rejectQty,
        totalQty,
        yieldPct: totalQty > 0 ? Math.round((goodQty / totalQty) * 100) : 0,
        completedToday: Number(done?.count ?? 0),
      })
    } catch (err) { next(err) }
  },
}
