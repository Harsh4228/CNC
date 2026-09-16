import { eq, and, count, desc, asc, gte, lte, sql, ne, inArray } from 'drizzle-orm'
import { db } from '../config/database'
import {
  workOrders, jobCards, machines, employees, invoices,
  pieceLogs, downtimeLogs, maintenanceTickets, materials, materialLots,
  machinePmSchedules, salesOrders, soItems, customers, items, operations
} from '../db/schema'

export const dashboardService = {
  async getManagementDashboard() {
    const now = new Date()
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const in2Days = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000)

    // Active work orders
    const [activeWoCount] = await db
      .select({ total: count() })
      .from(workOrders)
      .where(sql`${workOrders.status} IN ('RELEASED', 'IN_PROGRESS')`)

    // At-risk work orders (due in 2 days and not completed)
    const [atRiskCount] = await db
      .select({ total: count() })
      .from(workOrders)
      .where(and(
        lte(workOrders.dueDate, in2Days),
        sql`${workOrders.status} NOT IN ('COMPLETED', 'CLOSED', 'CANCELLED')`
      ))

    // Machine OEE today (simplified)
    const machineList = await db.select().from(machines).where(eq(machines.isActive, true))
    const runningMachines = machineList.filter(m => m.currentStatus === 'RUNNING').length
    const oeeData = {
      availability: machineList.length > 0 ? (runningMachines / machineList.length) * 100 : 0,
      quality: 95, // Placeholder - would compute from piece logs
      performance: 88, // Placeholder
    }

    // Dispatches today
    const [dispatchedToday] = await db
      .select({ total: count() })
      .from(jobCards)
      .where(and(
        eq(jobCards.status, 'COMPLETED'),
        gte(jobCards.completedAt, todayStart)
      ))

    // Pending invoices
    const pendingInvoices = await db
      .select()
      .from(invoices)
      .where(sql`${invoices.status} IN ('SENT', 'PARTIALLY_PAID', 'OVERDUE')`)

    const pendingAmount = pendingInvoices.reduce((sum, inv) => sum + Number(inv.totalAmount) - Number(inv.paidAmount), 0)

    // Breakdowns today
    const [breakdownsToday] = await db
      .select({ total: count() })
      .from(maintenanceTickets)
      .where(and(
        eq(maintenanceTickets.ticketType, 'BREAKDOWN'),
        gte(maintenanceTickets.createdAt, todayStart)
      ))

    // Low stock
    const allMaterials = await db.select().from(materials).where(eq(materials.isActive, true))
    let lowStockCount = 0
    for (const mat of allMaterials) {
      if (!mat.minStockQty) continue
      const [stockRow] = await db
        .select({ total: sql<string>`coalesce(sum(${materialLots.qtyAvailable}), 0)` })
        .from(materialLots)
        .where(and(eq(materialLots.materialId, mat.id), eq(materialLots.status, 'AVAILABLE')))
      if (Number(stockRow?.total ?? 0) <= Number(mat.minStockQty)) lowStockCount++
    }

    return {
      activeWorkOrders: Number(activeWoCount.total),
      atRiskWorkOrders: Number(atRiskCount.total),
      machineOEE: oeeData,
      dispatchedToday: Number(dispatchedToday.total),
      pendingInvoicesAmount: pendingAmount,
      breakdownsToday: Number(breakdownsToday.total),
      lowStockMaterials: lowStockCount,
      machineStatus: {
        running: machineList.filter(m => m.currentStatus === 'RUNNING').length,
        idle: machineList.filter(m => m.currentStatus === 'IDLE').length,
        breakdown: machineList.filter(m => m.currentStatus === 'BREAKDOWN').length,
        total: machineList.length,
      },
    }
  },

  async getOwnerDashboard() {
    const now = new Date()
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const tomorrowEnd = new Date(todayStart.getTime() + 2 * 24 * 60 * 60 * 1000)

    const machineList = await db.select().from(machines).where(eq(machines.isActive, true))

    // Today's production
    const [todayProduction] = await db
      .select({ good: sql<string>`sum(${pieceLogs.goodQty})` })
      .from(pieceLogs)
      .where(gte(pieceLogs.loggedAt, todayStart))

    // Pending deliveries (work orders due today/tomorrow)
    const pendingDeliveries = await db
      .select()
      .from(workOrders)
      .where(and(
        lte(workOrders.dueDate, tomorrowEnd),
        sql`${workOrders.status} NOT IN ('COMPLETED', 'CLOSED', 'CANCELLED')`
      ))

    // Overdue invoices
    const overdueInvoices = await db
      .select()
      .from(invoices)
      .where(and(
        eq(invoices.status, 'OVERDUE'),
        lte(invoices.dueDate, now)
      ))
    const overdueAmount = overdueInvoices.reduce((sum, inv) => sum + Number(inv.totalAmount) - Number(inv.paidAmount), 0)

    return {
      machines: {
        running: machineList.filter(m => m.currentStatus === 'RUNNING').length,
        idle: machineList.filter(m => m.currentStatus === 'IDLE').length,
        breakdown: machineList.filter(m => m.currentStatus === 'BREAKDOWN').length,
        total: machineList.length,
      },
      todayProduction: Number(todayProduction.good ?? 0),
      pendingDeliveries: pendingDeliveries.length,
      overdueInvoicesAmount: overdueAmount,
    }
  },

  async getShopFloorStatus() {
    const machineList = await db.select().from(machines).where(eq(machines.isActive, true))
    const result = []

    for (const machine of machineList) {
      // Get current running job card
      const [currentJob] = await db
        .select()
        .from(jobCards)
        .where(and(eq(jobCards.machineId, machine.id), eq(jobCards.status, 'IN_PROGRESS')))
        .limit(1)

      let operator = null
      if (currentJob?.operatorId) {
        const [emp] = await db.select().from(employees).where(eq(employees.id, currentJob.operatorId)).limit(1)
        operator = emp
      }

      result.push({
        machine: { id: machine.id, code: machine.code, name: machine.name, status: machine.currentStatus },
        currentJob: currentJob ?? null,
        operator,
        runningSince: currentJob?.startedAt ?? null,
        targetQty: currentJob?.plannedQty ?? null,
        actualQty: currentJob?.goodQty ?? null,
      })
    }

    return result
  },

  async getOEEForMachine(machineId: string, fromDate?: string, toDate?: string) {
    const from = fromDate ? new Date(fromDate) : new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
    const to = toDate ? new Date(toDate) : new Date()

    const [machine] = await db.select().from(machines).where(eq(machines.id, machineId)).limit(1)
    if (!machine) return null

    // Get downtime in period
    const downtimes = await db
      .select()
      .from(downtimeLogs)
      .where(and(
        eq(downtimeLogs.machineId, machineId),
        gte(downtimeLogs.startTime, from),
        lte(downtimeLogs.startTime, to)
      ))

    const totalDowntimeMin = downtimes.reduce((sum, d) => sum + Number(d.durationMin ?? 0), 0)
    const totalPeriodMin = (to.getTime() - from.getTime()) / 60000
    const availability = Math.max(0, ((totalPeriodMin - totalDowntimeMin) / totalPeriodMin) * 100)

    // Piece logs for quality
    const jcInPeriod = await db
      .select()
      .from(jobCards)
      .where(and(
        eq(jobCards.machineId, machineId),
        gte(jobCards.startedAt, from),
        lte(jobCards.startedAt, to)
      ))

    const totalGood = jcInPeriod.reduce((sum, jc) => sum + Number(jc.goodQty), 0)
    const totalProduced = jcInPeriod.reduce((sum, jc) => sum + Number(jc.goodQty) + Number(jc.rejectQty), 0)
    const quality = totalProduced > 0 ? (totalGood / totalProduced) * 100 : 100
    const performance = 88 // Would compute actual vs ideal cycle time

    return {
      machine: { id: machine.id, code: machine.code, name: machine.name },
      period: { from, to },
      availability: Math.round(availability * 10) / 10,
      quality: Math.round(quality * 10) / 10,
      performance,
      oee: Math.round((availability * quality * performance / 10000) * 10) / 10,
      totalDowntimeMin: Math.round(totalDowntimeMin),
      totalGoodPieces: totalGood,
      totalRejectedPieces: totalProduced - totalGood,
    }
  },

  async getDeliveryRisk() {
    const now = new Date()
    const atRiskWOs = await db
      .select()
      .from(workOrders)
      .where(and(
        lte(workOrders.dueDate, new Date(Date.now() + 5 * 24 * 60 * 60 * 1000)),
        sql`${workOrders.status} NOT IN ('COMPLETED', 'CLOSED', 'CANCELLED')`
      ))
      .orderBy(asc(workOrders.dueDate))

    return atRiskWOs.map(wo => ({
      ...wo,
      daysUntilDue: Math.ceil((wo.dueDate!.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)),
      progressPct: wo.qty ? Math.round((Number(wo.qtyCompleted) / Number(wo.qty)) * 100) : 0,
      isOverdue: wo.dueDate ? wo.dueDate < now : false,
    }))
  },

  async getMaintenanceCalendar() {
    const openTickets = await db
      .select()
      .from(maintenanceTickets)
      .where(sql`${maintenanceTickets.status} IN ('OPEN', 'IN_PROGRESS')`)
      .orderBy(asc(maintenanceTickets.createdAt))

    const duePmSchedules = await db
      .select()
      .from(machinePmSchedules)
      .where(eq(machinePmSchedules.isActive, true))
      .orderBy(asc(machinePmSchedules.nextDueAt))

    return {
      openTickets,
      pmSchedules: duePmSchedules,
    }
  },

  async getOEEReport(machineId?: string, dateFrom?: string, dateTo?: string) {
    const from = dateFrom ? new Date(dateFrom) : new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
    const to = dateTo ? new Date(dateTo) : new Date()

    const machineList = machineId
      ? await db.select().from(machines).where(eq(machines.id, machineId))
      : await db.select().from(machines).where(eq(machines.isActive, true))

    const results = []
    for (const machine of machineList) {
      const downtimes = await db.select().from(downtimeLogs).where(
        and(eq(downtimeLogs.machineId, machine.id), gte(downtimeLogs.startTime, from), lte(downtimeLogs.startTime, to))
      )
      const totalDowntimeMin = downtimes.reduce((s, d) => s + Number(d.durationMin ?? 0), 0)
      const totalPeriodMin = (to.getTime() - from.getTime()) / 60000
      const availability = Math.max(0, ((totalPeriodMin - totalDowntimeMin) / totalPeriodMin) * 100)

      const jcInPeriod = await db.select().from(jobCards).where(
        and(eq(jobCards.machineId, machine.id), gte(jobCards.startedAt, from), lte(jobCards.startedAt, to))
      )
      const totalGood = jcInPeriod.reduce((s, jc) => s + Number(jc.goodQty), 0)
      const totalProduced = jcInPeriod.reduce((s, jc) => s + Number(jc.goodQty) + Number(jc.rejectQty), 0)
      const quality = totalProduced > 0 ? (totalGood / totalProduced) * 100 : 100
      const performance = 88

      const rejectPieces = totalProduced - totalGood
      const runningMin = totalPeriodMin - totalDowntimeMin
      results.push({
        machineId: machine.id,
        machineCode: machine.code,
        machineName: machine.name,
        date: from.toISOString().slice(0, 10),
        availability: Math.round(availability * 10) / 10,
        quality: Math.round(quality * 10) / 10,
        performance,
        oee: Math.round((availability * quality * performance / 10000) * 10) / 10,
        plannedHours: Math.round(totalPeriodMin / 6) / 10,
        runningHours: Math.round(Math.max(0, runningMin) / 6) / 10,
        idleHours: 0,
        breakdownHours: Math.round(totalDowntimeMin / 6) / 10,
        downtime: Math.round(totalDowntimeMin),
        goodPieces: totalGood,
        rejectPieces,
        rejectedPieces: rejectPieces,
      })
    }

    const avgAvail = results.length ? results.reduce((s, r) => s + r.availability, 0) / results.length : 0
    const avgQual = results.length ? results.reduce((s, r) => s + r.quality, 0) / results.length : 0
    const avgPerf = results.length ? results.reduce((s, r) => s + r.performance, 0) / results.length : 88
    const avgOEE = Math.round((avgAvail * avgQual * avgPerf / 10000) * 10) / 10

    return {
      summary: {
        oee: avgOEE,
        availability: Math.round(avgAvail * 10) / 10,
        quality: Math.round(avgQual * 10) / 10,
        performance: Math.round(avgPerf * 10) / 10,
      },
      trend: results.map(r => ({ date: r.date, oee: r.oee, availability: r.availability, quality: r.quality, performance: r.performance })),
      tableData: results,
    }
  },

  async getOrderPipeline(customerId?: string, risk?: string) {
    const now = new Date()

    // Query active work orders with item and customer info
    const woRows = await db
      .select({
        id: workOrders.id,
        woNo: workOrders.woNo,
        soId: workOrders.soId,
        qty: workOrders.qty,
        qtyCompleted: workOrders.qtyCompleted,
        dueDate: workOrders.dueDate,
        status: workOrders.status,
        itemCode: items.code,
        itemName: items.name,
        customerId: customers.id,
        customerName: customers.name,
        soNo: salesOrders.soNo,
      })
      .from(workOrders)
      .leftJoin(items, eq(workOrders.itemId, items.id))
      .leftJoin(salesOrders, eq(workOrders.soId, salesOrders.id))
      .leftJoin(customers, eq(salesOrders.customerId, customers.id))
      .where(sql`${workOrders.status} IN ('RELEASED', 'IN_PROGRESS')`)
      .orderBy(asc(workOrders.dueDate))

    const filteredWos = woRows.filter(wo => !customerId || wo.customerId === customerId)

    // Batch fetch in-progress job cards to get current operation per WO
    const woIds = filteredWos.map(wo => wo.id)
    const currentOpMap = new Map<string, string>()
    if (woIds.length > 0) {
      const jcRows = await db
        .select({ woId: jobCards.woId, operationName: operations.name })
        .from(jobCards)
        .leftJoin(operations, eq(jobCards.operationId, operations.id))
        .where(and(inArray(jobCards.woId, woIds), eq(jobCards.status, 'IN_PROGRESS')))
      for (const jc of jcRows) {
        if (jc.woId && !currentOpMap.has(jc.woId)) {
          currentOpMap.set(jc.woId, jc.operationName ?? '')
        }
      }
    }

    const orders = filteredWos.map(wo => {
      const qty = Number(wo.qty)
      const completedQty = Number(wo.qtyCompleted)
      const completionPct = qty > 0 ? Math.round((completedQty / qty) * 100) : 0
      const daysRemaining = wo.dueDate
        ? Math.ceil((wo.dueDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
        : 999

      const riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' =
        daysRemaining <= 0 ? 'HIGH'
        : daysRemaining <= 2 ? 'HIGH'
        : daysRemaining <= 5 ? 'MEDIUM'
        : 'LOW'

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
        completionPct,
        riskLevel,
        daysRemaining,
      }
    }).filter(o => !risk || risk === 'ALL' || o.riskLevel === risk)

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

