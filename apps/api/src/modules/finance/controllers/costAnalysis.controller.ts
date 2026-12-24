import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, gte, lte, sql, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  invoices, salesOrders, vendors,
  materialIssues, materials, jobCards, workOrders,
  quotationItems,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import type { CostReportQuery } from '../finance.validation'
import { round2, whereOf, balanceSql } from '../finance.helpers'
import { companyMonth, companyMonthBounds } from '@/services/companyClock'

// Every finance route is restricted to finance.view / finance.edit in finance.routes.ts,
// so revenue / margin / receivable figures need no per-field redaction here.

export const costAnalysisController = {
  getForOrder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const soId = req.params.soId
      const [so] = await db
        .select({ id: salesOrders.id, soNo: salesOrders.soNo, quotationId: salesOrders.quotationId })
        .from(salesOrders)
        .where(eq(salesOrders.id, soId))
        .limit(1)
      if (!so) throw new AppError('Sales order not found', 404)

      const [quoted] = so.quotationId
        ? await db
          .select({ total: sql<string>`coalesce(sum(${quotationItems.totalPrice}), 0)` })
          .from(quotationItems)
          .where(eq(quotationItems.quotationId, so.quotationId))
        : [{ total: '0' }]

      // Material cost = qty issued × material unit cost, for this order's batches (issued to them or their job cards)
      const [material] = await db
        .select({ total: sql<string>`coalesce(sum(${materialIssues.qtyIssued} * coalesce(${materials.unitCost}, 0)), 0)` })
        .from(materialIssues)
        .leftJoin(jobCards, eq(materialIssues.jobCardId, jobCards.id))
        .innerJoin(workOrders, sql`${workOrders.id} = coalesce(${materialIssues.woId}, ${jobCards.woId})`)
        .innerJoin(materials, eq(materialIssues.materialId, materials.id))
        .where(eq(workOrders.soId, soId))

      const quotedAmount = round2(Number(quoted?.total ?? 0))
      const actualMaterialCost = round2(Number(material?.total ?? 0))
      // Placeholder labor and machine costs
      const actualLaborCost = 0 // Would aggregate from productivity records
      const actualMachineCost = 0 // Would aggregate from job card logs
      const actualTotalCost = round2(actualMaterialCost + actualLaborCost + actualMachineCost)

      success(res, {
        soNo: so.soNo,
        quotedAmount,
        actualMaterialCost,
        actualLaborCost,
        actualMachineCost,
        actualTotalCost,
        variance: round2(quotedAmount - actualTotalCost),
      })
    } catch (err) { next(err) }
  },

  getRevenueSummary: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      // This month on the company's calendar
      const { month: m, year: y } = companyMonth()
      const { from: monthStart, to: monthEnd } = companyMonthBounds(m, y)

      const [month] = await db
        .select({
          // billed = invoice totals less their credit notes; collected = money received plus customer credit used
          revenue: sql<string>`coalesce(sum(${invoices.totalAmount} - ${invoices.creditedAmount}), 0)`,
          collected: sql<string>`coalesce(sum(${invoices.paidAmount} + ${invoices.adjustedAmount}), 0)`,
          pending: sql<string>`coalesce(sum(greatest(${balanceSql}, 0)), 0)`,
          invoiceCount: count(),
        })
        .from(invoices)
        // drafts are not bills yet and cancelled ones are void
        .where(and(gte(invoices.invoiceDate, monthStart), lte(invoices.invoiceDate, monthEnd), inArray(invoices.status, ['SENT', 'PARTIALLY_PAID', 'PAID', 'OVERDUE'])))

      const [outstanding] = await db
        .select({ total: sql<string>`coalesce(sum(greatest(${balanceSql}, 0)), 0)` })
        .from(invoices)
        .where(inArray(invoices.status, ['SENT', 'PARTIALLY_PAID', 'OVERDUE']))

      const monthlyRevenue = round2(Number(month?.revenue ?? 0))
      const monthlyCollected = round2(Number(month?.collected ?? 0))
      const monthlyPending = round2(Number(month?.pending ?? 0))
      const pct = (part: number) => (monthlyRevenue > 0 ? round2((part / monthlyRevenue) * 100) : null)

      success(res, {
        period: { from: monthStart, to: monthEnd },
        monthlyRevenue,
        monthlyCollected,
        monthlyPending,
        totalOutstanding: round2(Number(outstanding?.total ?? 0)),
        invoiceCount: Number(month?.invoiceCount ?? 0),
        /** collected / billed × 100 — null when nothing was billed this month */
        collectionRatePct: pct(monthlyCollected),
        pendingPct: pct(monthlyPending),
      })
    } catch (err) { next(err) }
  },

  getReport: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const params = req.query as unknown as CostReportQuery
      const toDate = params.dateTo ? new Date(params.dateTo) : undefined
      toDate?.setHours(23, 59, 59, 999)
      const where = whereOf([
        params.dateFrom ? gte(invoices.invoiceDate, params.dateFrom) : undefined,
        toDate ? lte(invoices.invoiceDate, toDate) : undefined,
        params.customerId ? eq(invoices.customerId, params.customerId) : undefined,
        inArray(invoices.status, ['SENT', 'PARTIALLY_PAID', 'PAID', 'OVERDUE']),
      ])

      const rows = await db
        .select({
          invoiceDate: invoices.invoiceDate,
          // sales less their credit notes
          totalAmount: sql<string>`${invoices.totalAmount} - ${invoices.creditedAmount}`,
          soNo: salesOrders.soNo,
          customerName: vendors.name,
        })
        .from(invoices)
        .leftJoin(salesOrders, eq(invoices.soId, salesOrders.id))
        .leftJoin(vendors, eq(invoices.customerId, vendors.id))
        .where(where)
        .orderBy(desc(invoices.invoiceDate))

      // byOrder — 25% margin assumption
      const COST_RATIO = 0.75
      const byOrder = rows.map(r => {
        const revenue = Number(r.totalAmount)
        const totalCost = revenue * COST_RATIO
        const profit = revenue - totalCost
        const marginPct = revenue > 0 ? (profit / revenue) * 100 : 0
        return {
          soNo: r.soNo ?? '',
          customerName: r.customerName ?? '',
          itemName: '',
          revenue,
          materialCost: totalCost * 0.5,
          laborCost: totalCost * 0.25,
          machineCost: totalCost * 0.15,
          overheadCost: totalCost * 0.10,
          totalCost,
          profit,
          marginPct,
          quotedMarginPct: 25,
          variance: 0,
        }
      })

      // byCustomer
      const customerMap = new Map<string, { customerName: string; revenue: number; profit: number }>()
      rows.forEach(r => {
        const key = r.customerName ?? 'Unknown'
        const existing = customerMap.get(key) ?? { customerName: key, revenue: 0, profit: 0 }
        const revenue = Number(r.totalAmount)
        existing.revenue += revenue
        existing.profit += revenue * (1 - COST_RATIO)
        customerMap.set(key, existing)
      })
      const byCustomer = Array.from(customerMap.values()).map(c => ({
        customerName: c.customerName,
        revenue: c.revenue,
        profit: c.profit,
        marginPct: c.revenue > 0 ? (c.profit / c.revenue) * 100 : 0,
      }))

      // monthlyTrend
      const monthMap = new Map<string, { revenue: number; totalCost: number; profit: number; count: number }>()
      rows.forEach(r => {
        const label = r.invoiceDate.toLocaleString('en-US', { month: 'short', year: 'numeric' })
        const existing = monthMap.get(label) ?? { revenue: 0, totalCost: 0, profit: 0, count: 0 }
        const revenue = Number(r.totalAmount)
        const cost = revenue * COST_RATIO
        existing.revenue += revenue
        existing.totalCost += cost
        existing.profit += revenue - cost
        existing.count += 1
        monthMap.set(label, existing)
      })
      const monthlyTrend = Array.from(monthMap.entries()).map(([month, m]) => ({
        month,
        revenue: m.revenue,
        totalCost: m.totalCost,
        profit: m.profit,
        avgMargin: m.revenue > 0 ? (m.profit / m.revenue) * 100 : 0,
      }))

      // Summary
      const totalRevenue = byOrder.reduce((s, r) => s + r.revenue, 0)
      const totalProfit = byOrder.reduce((s, r) => s + r.profit, 0)
      const avgMargin = totalRevenue > 0 ? (totalProfit / totalRevenue) * 100 : 0

      success(res, {
        summary: { totalRevenue, totalProfit, avgMargin, orderCount: byOrder.length },
        byOrder,
        byCustomer,
        monthlyTrend,
      })
    } catch (err) { next(err) }
  },
}
