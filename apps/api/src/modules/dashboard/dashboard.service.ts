import { eq, and, count, asc, gte, lte, lt, sql, inArray, SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  workOrders, jobCards, machines, employees, invoices,
  pieceLogs, downtimeLogs, maintenanceTickets, materials, materialLots,
  machinePmSchedules, salesOrders, customers, items, operations
} from '@/db/schema'

const DAY_MS = 24 * 60 * 60 * 1000
const PERFORMANCE_PLACEHOLDER = 88 // Would compute actual vs ideal cycle time
const OPEN_WO = sql`${workOrders.status} NOT IN ('COMPLETED', 'CLOSED', 'CANCELLED')`
const UNPAID_INVOICE = sql`${invoices.status} IN ('SENT', 'PARTIALLY_PAID', 'OVERDUE')`

const round1 = (n: number) => Math.round(n * 10) / 10
const pct = (part: number, whole: number) => (whole > 0 ? round1((part / whole) * 100) : 0)
const startOfToday = () => {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate())
}

/** Running / idle / breakdown counts for all active machines, in one grouped query. */
const machineStatusCounts = async () => {
  const rows = await db
    .select({ status: machines.currentStatus, total: count() })
    .from(machines)
    .where(eq(machines.isActive, true))
    .groupBy(machines.currentStatus)
  const byStatus = (s: string) => Number(rows.find(r => r.status === s)?.total ?? 0)
  const total = rows.reduce((s, r) => s + Number(r.total), 0)
  const running = byStatus('RUNNING')
  return {
    running,
    idle: byStatus('IDLE'),
    breakdown: byStatus('BREAKDOWN'),
    maintenance: byStatus('MAINTENANCE'),
    total,
    utilizationPct: pct(running, total),
  }
}

/** Sum of (total − paid) over unpaid invoices matching `extra`. */
const outstandingAmount = async (...extra: SQL[]) => {
  const [row] = await db
    .select({
      amount: sql<string>`coalesce(sum(${invoices.totalAmount} - ${invoices.paidAmount}), 0)`,
      total: count(),
    })
    .from(invoices)
    .where(and(UNPAID_INVOICE, ...extra))
  return { amount: Number(row?.amount ?? 0), count: Number(row?.total ?? 0) }
}

/** Availability / quality / OEE for one machine over [from, to], using SQL aggregates. */
const computeOee = async (machineId: string, from: Date, to: Date) => {
  const [[down], [prod]] = await Promise.all([
    db
      .select({ minutes: sql<string>`coalesce(sum(${downtimeLogs.durationMin}), 0)` })
      .from(downtimeLogs)
      .where(and(eq(downtimeLogs.machineId, machineId), gte(downtimeLogs.startTime, from), lte(downtimeLogs.startTime, to))),
    db
      .select({
        good: sql<string>`coalesce(sum(${jobCards.goodQty}), 0)`,
        rejected: sql<string>`coalesce(sum(${jobCards.rejectQty}), 0)`,
      })
      .from(jobCards)
      .where(and(eq(jobCards.machineId, machineId), gte(jobCards.startedAt, from), lte(jobCards.startedAt, to))),
  ])

  const downtimeMin = Number(down?.minutes ?? 0)
  const periodMin = Math.max(1, (to.getTime() - from.getTime()) / 60000)
  const goodPieces = Number(prod?.good ?? 0)
  const rejectPieces = Number(prod?.rejected ?? 0)
  const produced = goodPieces + rejectPieces
  const availability = Math.max(0, ((periodMin - downtimeMin) / periodMin) * 100)
  const quality = produced > 0 ? (goodPieces / produced) * 100 : 100
  const performance = PERFORMANCE_PLACEHOLDER

  return {
    availability: round1(availability),
    quality: round1(quality),
    performance,
    oee: round1((availability * quality * performance) / 10000),
    periodMin,
    downtimeMin,
    goodPieces,
    rejectPieces,
  }
}

const defaultRange = (from?: Date, to?: Date) => ({
  from: from ?? new Date(Date.now() - 7 * DAY_MS),
  to: to ?? new Date(),
})

export const dashboardService = {
  /** `includeCosts` = caller holds costing.view; money KPIs are not even computed otherwise. */
  getManagementDashboard: async (includeCosts: boolean) => {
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

    return {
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
    }
  },

  getOwnerDashboard: async (includeCosts: boolean) => {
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

    return {
      machines: machineStatus,
      todayProduction: Number(todayProduction?.good ?? 0),
      pendingDeliveries: Number(pendingDeliveries.total),
      ...(overdue && { overdueInvoicesAmount: overdue.amount, overdueInvoicesCount: overdue.count }),
      ...(outstanding && { outstandingReceivables: outstanding.amount }),
    }
  },

  getShopFloorStatus: async () => {
    const rows = await db
      .select({
        machineId: machines.id,
        machineCode: machines.code,
        machineName: machines.name,
        machineStatus: machines.currentStatus,
        jobId: jobCards.id,
        jcNo: jobCards.jcNo,
        jobStatus: jobCards.status,
        plannedQty: jobCards.plannedQty,
        goodQty: jobCards.goodQty,
        startedAt: jobCards.startedAt,
        operatorId: employees.id,
        operatorName: employees.name,
      })
      .from(machines)
      .leftJoin(jobCards, and(eq(jobCards.machineId, machines.id), eq(jobCards.status, 'IN_PROGRESS')))
      .leftJoin(employees, eq(jobCards.operatorId, employees.id))
      .where(eq(machines.isActive, true))
      .orderBy(asc(machines.code))

    // One entry per machine (first in-progress job wins)
    const seen = new Set<string>()
    return rows
      .filter(r => !seen.has(r.machineId) && !!seen.add(r.machineId))
      .map(r => ({
        machine: { id: r.machineId, code: r.machineCode, name: r.machineName, status: r.machineStatus },
        currentJob: r.jobId
          ? { id: r.jobId, jcNo: r.jcNo, status: r.jobStatus, plannedQty: r.plannedQty, goodQty: r.goodQty, startedAt: r.startedAt }
          : null,
        operator: r.operatorId ? { id: r.operatorId, name: r.operatorName } : null,
        runningSince: r.startedAt ?? null,
        targetQty: r.plannedQty ?? null,
        actualQty: r.goodQty ?? null,
      }))
  },

  getOEEForMachine: async (machineId: string, fromDate?: Date, toDate?: Date) => {
    const { from, to } = defaultRange(fromDate, toDate)

    const [machine] = await db
      .select({ id: machines.id, code: machines.code, name: machines.name })
      .from(machines)
      .where(eq(machines.id, machineId))
      .limit(1)
    if (!machine) return null

    const o = await computeOee(machineId, from, to)
    return {
      machine,
      period: { from, to },
      availability: o.availability,
      quality: o.quality,
      performance: o.performance,
      oee: o.oee,
      totalDowntimeMin: Math.round(o.downtimeMin),
      totalGoodPieces: o.goodPieces,
      totalRejectedPieces: o.rejectPieces,
    }
  },

  getDeliveryRisk: async () => {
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

    return rows.map(wo => ({
      ...wo,
      daysUntilDue: wo.dueDate ? Math.ceil((wo.dueDate.getTime() - now.getTime()) / DAY_MS) : null,
      progressPct: Number(wo.qty) > 0 ? Math.round((Number(wo.qtyCompleted) / Number(wo.qty)) * 100) : 0,
      isOverdue: wo.dueDate ? wo.dueDate < now : false,
    }))
  },

  getMaintenanceCalendar: async () => {
    const [openTickets, pmSchedules] = await Promise.all([
      db
        .select({
          id: maintenanceTickets.id,
          ticketNo: maintenanceTickets.ticketNo,
          machineId: maintenanceTickets.machineId,
          machineCode: machines.code,
          machineName: machines.name,
          ticketType: maintenanceTickets.ticketType,
          priority: maintenanceTickets.priority,
          status: maintenanceTickets.status,
          description: maintenanceTickets.description,
          reportedAt: maintenanceTickets.reportedAt,
          createdAt: maintenanceTickets.createdAt,
        })
        .from(maintenanceTickets)
        .leftJoin(machines, eq(maintenanceTickets.machineId, machines.id))
        .where(sql`${maintenanceTickets.status} IN ('OPEN', 'IN_PROGRESS')`)
        .orderBy(asc(maintenanceTickets.createdAt)),
      db
        .select({
          id: machinePmSchedules.id,
          machineId: machinePmSchedules.machineId,
          machineCode: machines.code,
          machineName: machines.name,
          pmType: machinePmSchedules.pmType,
          frequencyDays: machinePmSchedules.frequencyDays,
          lastDoneAt: machinePmSchedules.lastDoneAt,
          nextDueAt: machinePmSchedules.nextDueAt,
        })
        .from(machinePmSchedules)
        .leftJoin(machines, eq(machinePmSchedules.machineId, machines.id))
        .where(eq(machinePmSchedules.isActive, true))
        .orderBy(asc(machinePmSchedules.nextDueAt)),
    ])

    return { openTickets, pmSchedules }
  },

  getOEEReport: async (machineId?: string, dateFrom?: Date, dateTo?: Date) => {
    const { from, to } = defaultRange(dateFrom, dateTo)
    const periodDays = Math.max(1, (to.getTime() - from.getTime()) / DAY_MS)

    const machineList = await db
      .select({ id: machines.id, code: machines.code, name: machines.name })
      .from(machines)
      .where(machineId ? eq(machines.id, machineId) : eq(machines.isActive, true))
      .orderBy(asc(machines.code))

    const results = await Promise.all(machineList.map(async machine => {
      const o = await computeOee(machine.id, from, to)
      const runningMin = Math.max(0, o.periodMin - o.downtimeMin)
      return {
        machineId: machine.id,
        machineCode: machine.code,
        machineName: machine.name,
        date: from.toISOString().slice(0, 10),
        availability: o.availability,
        quality: o.quality,
        performance: o.performance,
        oee: o.oee,
        plannedHours: round1(o.periodMin / 60),
        runningHours: round1(runningMin / 60),
        idleHours: 0,
        breakdownHours: round1(o.downtimeMin / 60),
        downtime: Math.round(o.downtimeMin),
        goodPieces: o.goodPieces,
        rejectPieces: o.rejectPieces,
        rejectedPieces: o.rejectPieces,
      }
    }))

    const n = results.length
    const avg = (pick: (r: typeof results[number]) => number, fallback = 0) =>
      n ? results.reduce((s, r) => s + pick(r), 0) / n : fallback
    const avgAvail = avg(r => r.availability)
    const avgQual = avg(r => r.quality)
    const avgPerf = avg(r => r.performance, PERFORMANCE_PLACEHOLDER)
    const totalGoodPieces = results.reduce((s, r) => s + r.goodPieces, 0)
    const totalRejectPieces = results.reduce((s, r) => s + r.rejectPieces, 0)

    return {
      summary: {
        oee: round1((avgAvail * avgQual * avgPerf) / 10000),
        availability: round1(avgAvail),
        quality: round1(avgQual),
        performance: round1(avgPerf),
        avgRunningHours: round1(avg(r => r.runningHours) / periodDays),
        totalDowntime: round1(results.reduce((s, r) => s + r.breakdownHours, 0)),
        totalGoodPieces,
        totalRejectPieces,
        rejectionRate: Math.round(pct(totalRejectPieces, totalGoodPieces + totalRejectPieces) * 100) / 100,
      },
      trend: results.map(r => ({ date: r.date, oee: r.oee, availability: r.availability, quality: r.quality, performance: r.performance })),
      tableData: results,
    }
  },

  getOrderPipeline: async (customerId?: string, risk?: 'LOW' | 'MEDIUM' | 'HIGH') => {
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
      const riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' =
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

    return {
      orders,
      summary: {
        totalActive: orders.length,
        highRisk: orders.filter(o => o.riskLevel === 'HIGH').length,
        atRisk: orders.filter(o => o.riskLevel === 'MEDIUM').length,
        onTrack: orders.filter(o => o.riskLevel === 'LOW').length,
      },
    }
  },
}
