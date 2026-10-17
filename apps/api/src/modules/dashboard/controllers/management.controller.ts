import { Request, Response, NextFunction } from 'express'
import { eq, and, count, asc, gte, lte, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { workOrders, jobCards, maintenanceTickets, materials, materialLots, items } from '@/db/schema'
import { success } from '@/utils/response'
import { canSeeCosts } from '@/utils/visibility'
import {
  DAY_MS, PERFORMANCE_PLACEHOLDER, OPEN_WO, startOfToday, machineStatusCounts, outstandingAmount,
} from '../dashboard.helpers'

export const managementController = {
  // Money KPIs (receivables / overdue) are computed only for roles with costing.view
  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      /** `includeCosts` = caller holds costing.view; money KPIs are not even computed otherwise. */
      const includeCosts = canSeeCosts(req.user?.role)
      const todayStart = startOfToday()
      const in2Days = new Date(Date.now() + 2 * DAY_MS)

      const [[activeWo], [atRisk], machineStatus, [dispatched], [breakdowns], lowStockRows, receivables] = await Promise.all([
        db.select({ total: count() }).from(workOrders).where(sql`${workOrders.status} IN ('RELEASED', 'IN_PROGRESS')`),
        db.select({ total: count() }).from(workOrders).where(and(lte(workOrders.dueDate, in2Days), OPEN_WO)),
        machineStatusCounts(),
        db.select({ total: count() }).from(jobCards).where(and(eq(jobCards.status, 'COMPLETED'), gte(jobCards.completedAt, todayStart))),
        db.select({ total: count() }).from(maintenanceTickets).where(and(eq(maintenanceTickets.ticketType, 'BREAKDOWN'), gte(maintenanceTickets.createdAt, todayStart))),
        // Materials at or below minimum stock — one grouped query instead of one query per material
        db
          .select({ id: materials.id })
          .from(materials)
          .leftJoin(materialLots, and(eq(materialLots.materialId, materials.id), eq(materialLots.status, 'AVAILABLE')))
          .where(and(eq(materials.isActive, true), sql`${materials.minStockQty} IS NOT NULL AND ${materials.minStockQty} > 0`))
          .groupBy(materials.id, materials.minStockQty)
          .having(sql`coalesce(sum(${materialLots.qtyAvailable}), 0) <= ${materials.minStockQty}`),
        includeCosts ? outstandingAmount() : Promise.resolve(null),
      ])

      success(res, {
        activeWorkOrders: Number(activeWo.total),
        atRiskWorkOrders: Number(atRisk.total),
        machineOEE: {
          availability: machineStatus.utilizationPct,
          quality: 95, // Placeholder - would compute from piece logs
          performance: PERFORMANCE_PLACEHOLDER,
        },
        dispatchedToday: Number(dispatched.total),
        ...(receivables && { pendingInvoicesAmount: receivables.amount, pendingInvoicesCount: receivables.count }),
        breakdownsToday: Number(breakdowns.total),
        lowStockMaterials: lowStockRows.length,
        machineStatus,
      })
    } catch (err) { next(err) }
  },

  deliveryRisk: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const now = new Date()
      const rows = await db
        .select({
          id: workOrders.id,
          woNo: workOrders.woNo,
          itemCode: items.code,
          itemName: items.name,
          qty: workOrders.qty,
          qtyCompleted: workOrders.qtyCompleted,
          dueDate: workOrders.dueDate,
          status: workOrders.status,
          priority: workOrders.priority,
        })
        .from(workOrders)
        .leftJoin(items, eq(workOrders.itemId, items.id))
        .where(and(lte(workOrders.dueDate, new Date(Date.now() + 5 * DAY_MS)), OPEN_WO))
        .orderBy(asc(workOrders.dueDate))

      success(res, rows.map(wo => ({
        ...wo,
        daysUntilDue: wo.dueDate ? Math.ceil((wo.dueDate.getTime() - now.getTime()) / DAY_MS) : null,
        progressPct: Number(wo.qty) > 0 ? Math.round((Number(wo.qtyCompleted) / Number(wo.qty)) * 100) : 0,
        isOverdue: wo.dueDate ? wo.dueDate < now : false,
      })))
    } catch (err) { next(err) }
  },
}
