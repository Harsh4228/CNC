import { Request, Response, NextFunction } from 'express'
import { eq, and, count, asc, gte, lte, lt, sql, inArray, SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import { workOrders, jobCards, invoices, pieceLogs, salesOrders, customers, items, operations } from '@/db/schema'
import { success } from '@/utils/response'
import { canSeeCosts } from '@/utils/visibility'
import { DAY_MS, OPEN_WO, startOfToday, machineStatusCounts, outstandingAmount } from '../dashboard.helpers'
import type { RiskLevel } from '../dashboard.types'

export const ownerController = {
  // Money KPIs (receivables / overdue) are computed only for roles with costing.view
  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const includeCosts = canSeeCosts(req.user?.role)
      const now = new Date()
      const todayStart = startOfToday()
      const tomorrowEnd = new Date(todayStart.getTime() + 2 * DAY_MS)

      const [machineStatus, [todayProduction], [pendingDeliveries], overdue, outstanding] = await Promise.all([
        machineStatusCounts(),
        db.select({ good: sql<string>`coalesce(sum(${pieceLogs.goodQty}), 0)` }).from(pieceLogs).where(gte(pieceLogs.loggedAt, todayStart)),
        db.select({ total: count() }).from(workOrders).where(and(lte(workOrders.dueDate, tomorrowEnd), OPEN_WO)),
        includeCosts ? outstandingAmount(lt(invoices.dueDate, now)) : Promise.resolve(null),
        includeCosts ? outstandingAmount() : Promise.resolve(null),
      ])

      success(res, {
        machines: machineStatus,
        todayProduction: Number(todayProduction?.good ?? 0),
        pendingDeliveries: Number(pendingDeliveries.total),
        ...(overdue && { overdueInvoicesAmount: overdue.amount, overdueInvoicesCount: overdue.count }),
        ...(outstanding && { outstandingReceivables: outstanding.amount }),
      })
    } catch (err) { next(err) }
  },

  orderPipeline: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { customerId, risk } = req.query as { customerId?: string; risk?: RiskLevel }
      const now = new Date()

      const conditions: SQL[] = [sql`${workOrders.status} IN ('RELEASED', 'IN_PROGRESS')`]
      if (customerId) conditions.push(eq(salesOrders.customerId, customerId))

      const woRows = await db
        .select({
          id: workOrders.id,
          woNo: workOrders.woNo,
          qty: workOrders.qty,
          qtyCompleted: workOrders.qtyCompleted,
          dueDate: workOrders.dueDate,
          itemCode: items.code,
          itemName: items.name,
          customerName: customers.name,
          soNo: salesOrders.soNo,
        })
        .from(workOrders)
        .leftJoin(items, eq(workOrders.itemId, items.id))
        .leftJoin(salesOrders, eq(workOrders.soId, salesOrders.id))
        .leftJoin(customers, eq(salesOrders.customerId, customers.id))
        .where(and(...conditions))
        .orderBy(asc(workOrders.dueDate))

      // Batch fetch in-progress job cards to get current operation per WO
      const woIds = woRows.map(wo => wo.id)
      const currentOpMap = new Map<string, string>()
      if (woIds.length > 0) {
        const jcRows = await db
          .select({ woId: jobCards.woId, operationName: operations.name })
          .from(jobCards)
          .leftJoin(operations, eq(jobCards.operationId, operations.id))
          .where(and(inArray(jobCards.woId, woIds), eq(jobCards.status, 'IN_PROGRESS')))
        jcRows.forEach(jc => {
          if (jc.woId && !currentOpMap.has(jc.woId)) currentOpMap.set(jc.woId, jc.operationName ?? '')
        })
      }

      const allOrders = woRows.map(wo => {
        const qty = Number(wo.qty)
        const completedQty = Number(wo.qtyCompleted)
        const daysRemaining = wo.dueDate ? Math.ceil((wo.dueDate.getTime() - now.getTime()) / DAY_MS) : 999
        const riskLevel: RiskLevel =
          daysRemaining <= 2 ? 'HIGH' : daysRemaining <= 5 ? 'MEDIUM' : 'LOW'

        return {
          id: wo.id,
          woNo: wo.woNo,
          soNo: wo.soNo ?? '',
          itemCode: wo.itemCode ?? '',
          itemName: wo.itemName ?? '',
          customerName: wo.customerName ?? '',
          qty,
          completedQty,
          dueDate: wo.dueDate?.toISOString() ?? '',
          currentOperation: currentOpMap.get(wo.id) ?? '',
          completionPct: qty > 0 ? Math.round((completedQty / qty) * 100) : 0,
          riskLevel,
          daysRemaining,
        }
      })
      const orders = risk ? allOrders.filter(o => o.riskLevel === risk) : allOrders

      success(res, {
        orders,
        summary: {
          totalActive: orders.length,
          highRisk: orders.filter(o => o.riskLevel === 'HIGH').length,
          atRisk: orders.filter(o => o.riskLevel === 'MEDIUM').length,
          onTrack: orders.filter(o => o.riskLevel === 'LOW').length,
        },
      })
    } catch (err) { next(err) }
  },
}
