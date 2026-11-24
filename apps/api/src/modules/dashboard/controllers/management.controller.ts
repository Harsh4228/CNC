import { Request, Response, NextFunction } from 'express'
import { eq, and, count, asc, gte, lt, lte, sql, isNull, isNotNull, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  workOrders, maintenanceTickets, items, machines, pieceOperations, downtimeLogs, dispatchNotes, lotTasks, jobCards,
  materialRequests, ncr, customers,
} from '@/db/schema'
import { success } from '@/utils/response'
import { canSeeCosts } from '@/utils/visibility'
import { DAY_MS, OPEN_WO, startOfToday, machineStatusCounts, outstandingAmount, pct } from '../dashboard.helpers'
import { maybeTenant } from '@/platform/context'
import { connectionStatus } from '@/modules/machineConnect/machineConnect.service'

/** Machines (of `ids`) that report RUNNING themselves right now — machine connection module only. */
const runningByOwnReport = async (ids: string[]) => {
  if (!ids.length || !maybeTenant()?.modules.has('machine_connect')) return new Set<string>()
  const status = await connectionStatus(ids)
  return new Set([...status.entries()].filter(([, s]) => s.connected && s.reporting && s.state === 'RUNNING').map(([id]) => id))
}

export const managementController = {
  /**
   * The management dashboard, all real figures (one parallel batch of grouped queries):
   *   - work orders: active, overdue, due within 2 days
   *   - machines: running / idle / down now
   *   - today: piece results at every operation (OK / rejected → rejection %), downtime minutes, breakdown
   *     tickets, pieces dispatched
   *   - needs attention: overdue orders, machines down, outside work late back, held operations, material
   *     requests waiting, NCRs without a disposition
   * Money KPIs (receivables) are computed only for roles with costing.view.
   */
  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const includeCosts = canSeeCosts(req.user?.role)
      const now = new Date()
      const todayStart = startOfToday()
      // Raw SQL fragments take the date as text (timestamps are stored without a zone, like the column values)
      const todayIso = todayStart.toISOString().replace('T', ' ').replace('Z', '')
      const in2Days = new Date(now.getTime() + 2 * DAY_MS)

      const [
        [activeWo], [overdueWo], [dueSoon], machineStatus, [pieces], [downtime], [breakdowns], [dispatched],
        downMachines, [vendorLate], [held], [requests], [openNcr], receivables, [staleStops],
      ] = await Promise.all([
        db.select({ total: count() }).from(workOrders).where(sql`${workOrders.status} IN ('RELEASED', 'IN_PROGRESS')`),
        db.select({ total: count() }).from(workOrders).where(and(lt(workOrders.dueDate, now), OPEN_WO)),
        db.select({ total: count() }).from(workOrders).where(and(gte(workOrders.dueDate, now), lte(workOrders.dueDate, in2Days), OPEN_WO)),
        machineStatusCounts(),
        // Results recorded today at any operation
        db.select({
          ok: sql<number>`count(*) filter (where ${pieceOperations.status} = 'OK')::int`,
          rejected: sql<number>`count(*) filter (where ${pieceOperations.status} = 'REJECTED')::int`,
          rework: sql<number>`count(*) filter (where ${pieceOperations.status} = 'REWORK')::int`,
        }).from(pieceOperations).where(gte(pieceOperations.completedAt, todayStart)),
        // Downtime today: closed stops + the time of stops still open
        db.select({
          minutes: sql<string>`coalesce(sum(case when ${downtimeLogs.endTime} is null
            then extract(epoch from (now() - greatest(${downtimeLogs.startTime}, ${todayIso}::timestamp))) / 60
            else ${downtimeLogs.durationMin} end), 0)`,
          open: sql<number>`count(*) filter (where ${downtimeLogs.endTime} is null)::int`,
        }).from(downtimeLogs).where(sql`${downtimeLogs.startTime} >= ${todayIso}::timestamp or ${downtimeLogs.endTime} is null`),
        db.select({ total: count() }).from(maintenanceTickets).where(and(eq(maintenanceTickets.ticketType, 'BREAKDOWN'), gte(maintenanceTickets.createdAt, todayStart))),
        db.select({ qty: sql<string>`coalesce(sum(${dispatchNotes.totalQty}), 0)`, notes: count() }).from(dispatchNotes)
          .where(and(inArray(dispatchNotes.status, ['DISPATCHED', 'DELIVERED']), gte(dispatchNotes.dispatchDate, todayStart))),
        db.select({ id: machines.id, code: machines.code }).from(machines)
          .where(and(eq(machines.isActive, true), inArray(machines.currentStatus, ['BREAKDOWN', 'MAINTENANCE']))).orderBy(asc(machines.code)),
        // Outside work late back: pieces still at the vendor after the expected return date
        db.select({ total: sql<number>`count(distinct ${lotTasks.id})::int` }).from(lotTasks)
          .innerJoin(pieceOperations, and(eq(pieceOperations.taskId, lotTasks.id), eq(pieceOperations.status, 'AT_VENDOR')))
          .where(and(eq(lotTasks.isExternal, true), lt(lotTasks.expectedReturn, now))),
        db.select({ total: count() }).from(jobCards).innerJoin(workOrders, eq(jobCards.woId, workOrders.id))
          .where(and(isNotNull(jobCards.heldAt), isNull(jobCards.skippedAt), OPEN_WO)),
        db.select({ total: count() }).from(materialRequests).where(eq(materialRequests.status, 'PENDING')),
        db.select({ total: count() }).from(ncr).where(isNull(ncr.disposition)),
        includeCosts ? outstandingAmount() : Promise.resolve(null),
        // Machines stopped for more than 12 h (work starting on a machine closes its stops, so these are real)
        db.select({ total: count() }).from(downtimeLogs)
          .where(and(isNull(downtimeLogs.endTime), lt(downtimeLogs.startTime, new Date(now.getTime() - 12 * 3600 * 1000)))),
      ])

      const ok = Number(pieces?.ok ?? 0)
      const rejected = Number(pieces?.rejected ?? 0)
      // Machine connection: a machine marked down that reports RUNNING itself is not "down" — it runs while its
      // breakdown ticket is still open (same rule as the Live Board), so it is listed under "check" instead
      const reportedRunning = await runningByOwnReport(downMachines.map(m => m.id))
      const stillDown = downMachines.filter(m => !reportedRunning.has(m.id))
      const runningWhileDown = downMachines.filter(m => reportedRunning.has(m.id))
      const attention = [
        { key: 'overdue', label: 'Work orders past their due date', count: Number(overdueWo.total), to: '/production/work-orders', tone: 'red' },
        { key: 'down', label: stillDown.length ? `Machines down: ${stillDown.map(m => m.code).join(', ')}` : 'Machines down', count: stillDown.length, to: '/production/live', tone: 'red' },
        {
          key: 'runningWhileDown', count: runningWhileDown.length, to: '/maintenance/tickets', tone: 'amber',
          label: `Running, but a breakdown ticket is still open: ${runningWhileDown.map(m => m.code).join(', ')}`,
        },
        { key: 'vendor', label: 'Outside work late back from the vendor', count: Number(vendorLate?.total ?? 0), to: '/production/work-orders', tone: 'amber' },
        { key: 'staleStops', label: 'Machines stopped for over 12 h', count: Number(staleStops?.total ?? 0), to: '/production/live', tone: 'amber' },
        { key: 'held', label: 'Operations on hold', count: Number(held.total), to: '/production/work-orders', tone: 'amber' },
        { key: 'requests', label: 'Material requests waiting', count: Number(requests.total), to: '/stores/requests', tone: 'amber' },
        { key: 'ncr', label: 'NCRs without a disposition', count: Number(openNcr.total), to: '/quality/ncr', tone: 'amber' },
      ].filter(a => a.count > 0)

      success(res, {
        activeWorkOrders: Number(activeWo.total),
        overdueWorkOrders: Number(overdueWo.total),
        atRiskWorkOrders: Number(dueSoon.total),
        machineStatus,
        today: {
          okPieces: ok,
          rejectedPieces: rejected,
          reworkPieces: Number(pieces?.rework ?? 0),
          rejectionPct: pct(rejected, ok + rejected),
          downtimeMin: Math.round(Number(downtime?.minutes ?? 0)),
          openStops: Number(downtime?.open ?? 0),
          breakdowns: Number(breakdowns.total),
          dispatchedQty: Number(dispatched?.qty ?? 0),
          dispatchNotes: Number(dispatched?.notes ?? 0),
        },
        attention,
        ...(receivables && { pendingInvoicesAmount: receivables.amount, pendingInvoicesCount: receivables.count }),
        // Kept for older screens
        dispatchedToday: Number(dispatched?.qty ?? 0),
        breakdownsToday: Number(breakdowns.total),
      })
    } catch (err) { next(err) }
  },

  /** Open work orders due within 5 days (or overdue), soonest first, with item, customer and progress */
  deliveryRisk: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const now = new Date()
      const rows = await db
        .select({
          id: workOrders.id,
          woNo: workOrders.woNo,
          itemCode: items.code,
          itemName: items.name,
          customer: customers.name,
          qty: workOrders.qty,
          qtyCompleted: workOrders.qtyCompleted,
          dueDate: workOrders.dueDate,
          status: workOrders.status,
          priority: workOrders.priority,
        })
        .from(workOrders)
        .leftJoin(items, eq(workOrders.itemId, items.id))
        .leftJoin(customers, eq(items.customerId, customers.id))
        .where(and(lte(workOrders.dueDate, new Date(Date.now() + 5 * DAY_MS)), OPEN_WO))
        .orderBy(asc(workOrders.dueDate))
        .limit(50)

      success(res, rows.map(wo => ({
        ...wo,
        daysUntilDue: wo.dueDate ? Math.ceil((wo.dueDate.getTime() - now.getTime()) / DAY_MS) : null,
        progressPct: Number(wo.qty) > 0 ? Math.round((Number(wo.qtyCompleted) / Number(wo.qty)) * 100) : 0,
        isOverdue: wo.dueDate ? wo.dueDate < now : false,
      })))
    } catch (err) { next(err) }
  },
}
