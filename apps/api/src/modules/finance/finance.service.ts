import { eq, and, count, desc, asc, gte, lte, sql, ilike, or, ne, inArray } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  invoices, payments, salesOrders, customers,
  materialIssues, materials, jobCards, workOrders,
  quotationItems,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { env } from '@/config/env'
import type { ArListQuery, RecordPaymentInput, CostReportQuery } from './finance.validators'

// ── Helpers ───────────────────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000
const round2 = (n: number) => Math.round(n * 100) / 100
const whereOf = (conditions: (SQL | undefined)[]) => {
  const c = conditions.filter((x): x is SQL => !!x)
  return c.length ? and(...c) : undefined
}
const xmlEscape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

const balanceSql = sql`(${invoices.totalAmount} - ${invoices.paidAmount})`
const isOpen = sql`${invoices.status} not in ('PAID', 'CANCELLED')`
const isPastDue = sql`${invoices.dueDate} is not null and ${invoices.dueDate} < now()`
const pastDueBetween = (fromDays: number, toDays?: number) => (toDays === undefined
  ? sql`${invoices.dueDate} < now() - make_interval(days => ${fromDays})`
  : sql`${invoices.dueDate} < now() - make_interval(days => ${fromDays}) and ${invoices.dueDate} >= now() - make_interval(days => ${toDays})`)
const sumBalanceWhere = (cond: SQL) =>
  sql<string>`coalesce(sum(${balanceSql}) filter (where ${isOpen} and ${cond}), 0)`

/** Receivable totals + ageing buckets (outstanding balance by days past due). */
const receivableAggregates = {
  totalReceivable: sql<string>`coalesce(sum(${balanceSql}) filter (where ${isOpen}), 0)`,
  openCount: sql<number>`count(*) filter (where ${isOpen})::int`,
  overdueCount: sql<number>`count(*) filter (where ${isOpen} and ${isPastDue})::int`,
  overdueAmount: sumBalanceWhere(isPastDue),
  paidCount: sql<number>`count(*) filter (where ${invoices.status} = 'PAID')::int`,
  notDue: sumBalanceWhere(sql`(${invoices.dueDate} is null or ${invoices.dueDate} >= now())`),
  d1to30: sumBalanceWhere(sql`${invoices.dueDate} < now() and ${invoices.dueDate} >= now() - interval '30 days'`),
  d31to60: sumBalanceWhere(pastDueBetween(30, 60)),
  d61to90: sumBalanceWhere(pastDueBetween(60, 90)),
  d90plus: sumBalanceWhere(pastDueBetween(90)),
}

type ReceivableAgg = { [K in keyof typeof receivableAggregates]: string | number }
const shapeReceivables = (a?: ReceivableAgg) => ({
  totalReceivable: round2(Number(a?.totalReceivable ?? 0)),
  openCount: Number(a?.openCount ?? 0),
  overdueCount: Number(a?.overdueCount ?? 0),
  overdueAmount: round2(Number(a?.overdueAmount ?? 0)),
  paidCount: Number(a?.paidCount ?? 0),
  ageing: [
    { bucket: 'NOT_DUE', label: 'Not due', amount: round2(Number(a?.notDue ?? 0)) },
    { bucket: '1_30', label: '1–30 days', amount: round2(Number(a?.d1to30 ?? 0)) },
    { bucket: '31_60', label: '31–60 days', amount: round2(Number(a?.d31to60 ?? 0)) },
    { bucket: '61_90', label: '61–90 days', amount: round2(Number(a?.d61to90 ?? 0)) },
    { bucket: '90_PLUS', label: '90+ days', amount: round2(Number(a?.d90plus ?? 0)) },
  ],
})

/** Per-invoice computed fields the AR pages display. */
const withBalance = <T extends { totalAmount: string; paidAmount: string; dueDate: Date | null; status: string }>(inv: T, now = new Date()) => {
  const balanceDue = round2(Number(inv.totalAmount) - Number(inv.paidAmount))
  const open = inv.status !== 'PAID' && inv.status !== 'CANCELLED'
  const isOverdue = open && !!inv.dueDate && inv.dueDate < now
  const daysOverdue = isOverdue ? Math.floor((now.getTime() - inv.dueDate!.getTime()) / DAY_MS) : 0
  return { ...inv, balanceDue, isOverdue, daysOverdue }
}

// ── Service ───────────────────────────────────────────────────────────────────

export const financeService = {
  getAccountsReceivable: async (params: ArListQuery) => {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize
    const s = params.search ? `%${params.search}%` : undefined

    const filters = whereOf([
      params.status ? eq(invoices.status, params.status) : undefined,
      params.customerId ? eq(invoices.customerId, params.customerId) : undefined,
      s ? or(ilike(invoices.invNo, s), ilike(customers.name, s)) : undefined,
    ])

    const rows = await db
      .select({
        id: invoices.id,
        invNo: invoices.invNo,
        invoiceDate: invoices.invoiceDate,
        dueDate: invoices.dueDate,
        totalAmount: invoices.totalAmount,
        paidAmount: invoices.paidAmount,
        status: invoices.status,
        customerName: customers.name,
      })
      .from(invoices)
      .leftJoin(customers, eq(invoices.customerId, customers.id))
      .where(filters)
      .orderBy(desc(invoices.invoiceDate))
      .limit(pageSize)
      .offset(offset)

    const [agg] = await db
      .select({ total: count(), ...receivableAggregates })
      .from(invoices)
      .leftJoin(customers, eq(invoices.customerId, customers.id))
      .where(filters)

    const now = new Date()
    return {
      items: rows.map(r => withBalance(r, now)),
      total: Number(agg?.total ?? 0),
      page,
      pageSize,
      summary: shapeReceivables(agg),
    }
  },

  /** Ageing of all open receivables (not filtered). */
  getReceivablesAgeing: async () => {
    const [agg] = await db.select(receivableAggregates).from(invoices)
    return shapeReceivables(agg)
  },

  recordPayment: async (data: RecordPaymentInput & { createdBy?: string }) =>
    db.transaction(async (tx) => {
      const [inv] = await tx
        .select({ id: invoices.id, status: invoices.status, totalAmount: invoices.totalAmount, paidAmount: invoices.paidAmount })
        .from(invoices)
        .where(eq(invoices.id, data.invoiceId))
        .for('update')
        .limit(1)
      if (!inv) throw new AppError('Invoice not found', 404)
      if (inv.status === 'PAID') throw new AppError('Invoice is already fully paid', 400)
      if (inv.status === 'CANCELLED') throw new AppError('Cannot pay a cancelled invoice', 400)

      // Work in paise to avoid floating-point drift
      const toPaise = (v: string | number) => Math.round(Number(v) * 100)
      const amountP = toPaise(data.amount)
      const balanceP = toPaise(inv.totalAmount) - toPaise(inv.paidAmount)
      if (amountP <= 0) throw new AppError('Payment amount must be greater than zero', 400)
      if (amountP > balanceP) {
        throw new AppError(`Payment amount (${(amountP / 100).toFixed(2)}) exceeds balance due (${(balanceP / 100).toFixed(2)})`, 400)
      }

      const [payment] = await tx.insert(payments).values({
        invoiceId: data.invoiceId,
        paymentDate: data.paymentDate,
        amount: (amountP / 100).toFixed(2),
        paymentMode: data.paymentMode,
        referenceNo: data.referenceNo,
        notes: data.notes,
        createdBy: data.createdBy,
      }).returning({
        id: payments.id,
        invoiceId: payments.invoiceId,
        paymentDate: payments.paymentDate,
        amount: payments.amount,
        paymentMode: payments.paymentMode,
        referenceNo: payments.referenceNo,
      })

      const newPaidP = toPaise(inv.paidAmount) + amountP
      const invoiceStatus = newPaidP >= toPaise(inv.totalAmount) ? 'PAID' as const : 'PARTIALLY_PAID' as const
      await tx.update(invoices)
        .set({ paidAmount: (newPaidP / 100).toFixed(2), status: invoiceStatus })
        .where(eq(invoices.id, data.invoiceId))

      return {
        payment,
        invoiceStatus,
        paidAmount: newPaidP / 100,
        balanceDue: (toPaise(inv.totalAmount) - newPaidP) / 100,
      }
    }),

  getOverdueInvoices: async () => {
    const overdueWhere = and(isOpen, lte(invoices.dueDate, new Date()))
    // Flag overdue invoices in one statement (was one UPDATE per invoice)
    await db.update(invoices)
      .set({ status: 'OVERDUE' })
      .where(and(overdueWhere, ne(invoices.status, 'OVERDUE')))

    const rows = await db
      .select({
        id: invoices.id,
        invNo: invoices.invNo,
        customerId: invoices.customerId,
        customerName: customers.name,
        invoiceDate: invoices.invoiceDate,
        dueDate: invoices.dueDate,
        totalAmount: invoices.totalAmount,
        paidAmount: invoices.paidAmount,
        status: invoices.status,
      })
      .from(invoices)
      .leftJoin(customers, eq(invoices.customerId, customers.id))
      .where(overdueWhere)
      .orderBy(asc(invoices.dueDate))
    const now = new Date()
    return rows.map(r => withBalance(r, now))
  },

  getCostAnalysisForOrder: async (soId: string) => {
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

    // Material cost = qty issued × material unit cost, for job cards of this order's work orders
    const [material] = await db
      .select({ total: sql<string>`coalesce(sum(${materialIssues.qtyIssued} * coalesce(${materials.unitCost}, 0)), 0)` })
      .from(materialIssues)
      .innerJoin(jobCards, eq(materialIssues.jobCardId, jobCards.id))
      .innerJoin(workOrders, eq(jobCards.woId, workOrders.id))
      .innerJoin(materials, eq(materialIssues.materialId, materials.id))
      .where(eq(workOrders.soId, soId))

    const quotedAmount = round2(Number(quoted?.total ?? 0))
    const actualMaterialCost = round2(Number(material?.total ?? 0))
    // Placeholder labor and machine costs
    const actualLaborCost = 0 // Would aggregate from productivity records
    const actualMachineCost = 0 // Would aggregate from job card logs
    const actualTotalCost = round2(actualMaterialCost + actualLaborCost + actualMachineCost)

    return {
      soNo: so.soNo,
      quotedAmount,
      actualMaterialCost,
      actualLaborCost,
      actualMachineCost,
      actualTotalCost,
      variance: round2(quotedAmount - actualTotalCost),
    }
  },

  getRevenueSummary: async () => {
    const now = new Date()
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999)

    const [month] = await db
      .select({
        revenue: sql<string>`coalesce(sum(${invoices.totalAmount}), 0)`,
        collected: sql<string>`coalesce(sum(${invoices.paidAmount}), 0)`,
        invoiceCount: count(),
      })
      .from(invoices)
      .where(and(gte(invoices.invoiceDate, monthStart), lte(invoices.invoiceDate, monthEnd)))

    const [outstanding] = await db
      .select({ total: sql<string>`coalesce(sum(${balanceSql}), 0)` })
      .from(invoices)
      .where(inArray(invoices.status, ['SENT', 'PARTIALLY_PAID', 'OVERDUE']))

    const monthlyRevenue = round2(Number(month?.revenue ?? 0))
    const monthlyCollected = round2(Number(month?.collected ?? 0))
    const monthlyPending = round2(monthlyRevenue - monthlyCollected)
    const pct = (part: number) => (monthlyRevenue > 0 ? round2((part / monthlyRevenue) * 100) : null)

    return {
      period: { from: monthStart, to: monthEnd },
      monthlyRevenue,
      monthlyCollected,
      monthlyPending,
      totalOutstanding: round2(Number(outstanding?.total ?? 0)),
      invoiceCount: Number(month?.invoiceCount ?? 0),
      /** collected / billed × 100 — null when nothing was billed this month */
      collectionRatePct: pct(monthlyCollected),
      pendingPct: pct(monthlyPending),
    }
  },

  getCostReport: async (params: CostReportQuery) => {
    const toDate = params.dateTo ? new Date(params.dateTo) : undefined
    toDate?.setHours(23, 59, 59, 999)
    const where = whereOf([
      params.dateFrom ? gte(invoices.invoiceDate, params.dateFrom) : undefined,
      toDate ? lte(invoices.invoiceDate, toDate) : undefined,
      params.customerId ? eq(invoices.customerId, params.customerId) : undefined,
    ])

    const rows = await db
      .select({
        invoiceDate: invoices.invoiceDate,
        totalAmount: invoices.totalAmount,
        soNo: salesOrders.soNo,
        customerName: customers.name,
      })
      .from(invoices)
      .leftJoin(salesOrders, eq(invoices.soId, salesOrders.id))
      .leftJoin(customers, eq(invoices.customerId, customers.id))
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

    return {
      summary: { totalRevenue, totalProfit, avgMargin, orderCount: byOrder.length },
      byOrder,
      byCustomer,
      monthlyTrend,
    }
  },

  exportTally: async (fromDate: Date, toDate: Date) => {
    const invList = await db
      .select({
        invNo: invoices.invNo,
        invoiceDate: invoices.invoiceDate,
        totalAmount: invoices.totalAmount,
        customerName: customers.name,
      })
      .from(invoices)
      .leftJoin(customers, eq(invoices.customerId, customers.id))
      .where(and(gte(invoices.invoiceDate, fromDate), lte(invoices.invoiceDate, toDate)))

    // Generate simple Tally XML format (all interpolated text is XML-escaped)
    return `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${xmlEscape(env.COMPANY_NAME)}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
        ${invList.map(inv => `
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="Sales" ACTION="Create">
            <DATE>${inv.invoiceDate.toISOString().split('T')[0].replace(/-/g, '')}</DATE>
            <VOUCHERNUMBER>${xmlEscape(inv.invNo)}</VOUCHERNUMBER>
            <PARTYLEDGERNAME>${xmlEscape(inv.customerName ?? 'Customer')}</PARTYLEDGERNAME>
            <AMOUNT>${inv.totalAmount}</AMOUNT>
          </VOUCHER>
        </TALLYMESSAGE>`).join('\n')}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`
  },
}
