import { eq, and, count, desc, asc, gte, lte, lt, sql, ilike } from 'drizzle-orm'
import { db } from '../config/database'
import {
  invoices, payments, salesOrders, customers,
  materialIssues, materials, jobCardLogs, pieceLogs,
  quotationItems
} from '../db/schema'
import { AppError } from '../middleware/errorHandler'
import { env } from '../config/env'

export const financeService = {
  async getAccountsReceivable(params?: { page?: number; pageSize?: number; search?: string; status?: string }) {
    const page = params?.page ?? 1
    const pageSize = params?.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const conditions: ReturnType<typeof eq>[] = []
    if (params?.status) {
      conditions.push(sql`${invoices.status} = ${params.status}` as any)
    }
    if (params?.search) {
      conditions.push(ilike(invoices.invNo, `%${params.search}%`) as any)
    }

    const rows = await db
      .select({
        id: invoices.id,
        invNo: invoices.invNo,
        soId: invoices.soId,
        customerId: invoices.customerId,
        invoiceDate: invoices.invoiceDate,
        dueDate: invoices.dueDate,
        subtotal: invoices.subtotal,
        taxAmount: invoices.taxAmount,
        discountAmount: invoices.discountAmount,
        totalAmount: invoices.totalAmount,
        paidAmount: invoices.paidAmount,
        status: invoices.status,
        notes: invoices.notes,
        createdAt: invoices.createdAt,
        customerName: customers.name,
        customerCode: customers.code,
      })
      .from(invoices)
      .leftJoin(customers, eq(invoices.customerId, customers.id))
      .where(conditions.length ? and(...(conditions as any[])) : undefined)
      .orderBy(desc(invoices.invoiceDate))
      .limit(pageSize)
      .offset(offset)

    const [{ total }] = await db
      .select({ total: count() })
      .from(invoices)
      .where(conditions.length ? and(...(conditions as any[])) : undefined)

    const items = rows.map(inv => ({
      ...inv,
      balanceDue: Number(inv.totalAmount) - Number(inv.paidAmount),
    }))

    return { items, total: Number(total), page, pageSize }
  },

  async recordPayment(data: {
    invoiceId: string
    amount: number
    paymentDate: string
    paymentMode: string
    referenceNo?: string
    notes?: string
    createdBy?: string
  }) {
    const [inv] = await db.select().from(invoices).where(eq(invoices.id, data.invoiceId)).limit(1)
    if (!inv) throw new AppError('Invoice not found', 404)
    if (inv.status === 'PAID') throw new AppError('Invoice is already fully paid', 400)
    if (inv.status === 'CANCELLED') throw new AppError('Cannot pay a cancelled invoice', 400)

    const balanceDue = Number(inv.totalAmount) - Number(inv.paidAmount)
    if (data.amount > balanceDue) throw new AppError(`Payment amount (${data.amount}) exceeds balance due (${balanceDue.toFixed(2)})`, 400)
    if (data.amount <= 0) throw new AppError('Payment amount must be greater than zero', 400)

    const [payment] = await db.insert(payments).values({
      invoiceId: data.invoiceId,
      paymentDate: new Date(data.paymentDate),
      amount: String(data.amount),
      paymentMode: data.paymentMode as typeof payments.$inferSelect['paymentMode'],
      referenceNo: data.referenceNo,
      notes: data.notes,
      createdBy: data.createdBy,
    }).returning()

    const newPaidAmount = Number(inv.paidAmount) + data.amount
    const newStatus = (newPaidAmount >= Number(inv.totalAmount) ? 'PAID' : 'PARTIALLY_PAID') as typeof invoices.$inferSelect['status']

    await db.update(invoices)
      .set({ paidAmount: String(newPaidAmount), status: newStatus })
      .where(eq(invoices.id, data.invoiceId))

    return { payment, invoiceStatus: newStatus, paidAmount: newPaidAmount }
  },

  async getOverdueInvoices() {
    const now = new Date()
    const overdue = await db
      .select()
      .from(invoices)
      .where(and(
        sql`${invoices.status} NOT IN ('PAID', 'CANCELLED')`,
        lte(invoices.dueDate, now)
      ))
      .orderBy(asc(invoices.dueDate))

    // Auto-update status to OVERDUE
    for (const inv of overdue) {
      if (inv.status !== 'OVERDUE') {
        await db.update(invoices).set({ status: 'OVERDUE' }).where(eq(invoices.id, inv.id))
      }
    }

    return overdue
  },

  async getCostAnalysisForOrder(soId: string) {
    const [so] = await db.select().from(salesOrders).where(eq(salesOrders.id, soId)).limit(1)
    if (!so) throw new AppError('Sales order not found', 404)

    // Get quoted amount
    let quotedAmount = 0
    if (so.quotationId) {
      const qItems = await db.select().from(quotationItems).where(eq(quotationItems.quotationId, so.quotationId))
      quotedAmount = qItems.reduce((sum, qi) => sum + Number(qi.totalPrice), 0)
    }

    // Get actual material cost from material issues
    const matIssues = await db
      .select({
        qty: materialIssues.qtyIssued,
        materialId: materialIssues.materialId,
      })
      .from(materialIssues)

    let actualMaterialCost = 0
    for (const issue of matIssues) {
      const [mat] = await db.select().from(materials).where(eq(materials.id, issue.materialId)).limit(1)
      if (mat?.unitCost) {
        actualMaterialCost += Number(issue.qty) * Number(mat.unitCost)
      }
    }

    // Placeholder labor and machine costs
    const actualLaborCost = 0 // Would aggregate from productivity records
    const actualMachineCost = 0 // Would aggregate from job card logs

    return {
      soNo: so.soNo,
      quotedAmount,
      actualMaterialCost,
      actualLaborCost,
      actualMachineCost,
      actualTotalCost: actualMaterialCost + actualLaborCost + actualMachineCost,
      variance: quotedAmount - (actualMaterialCost + actualLaborCost + actualMachineCost),
    }
  },

  async getRevenueSummary() {
    const now = new Date()
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0)

    const monthlyInvoices = await db
      .select()
      .from(invoices)
      .where(and(
        gte(invoices.invoiceDate, monthStart),
        lte(invoices.invoiceDate, monthEnd)
      ))

    const monthlyRevenue = monthlyInvoices.reduce((sum, inv) => sum + Number(inv.totalAmount), 0)
    const monthlyCollected = monthlyInvoices.reduce((sum, inv) => sum + Number(inv.paidAmount), 0)

    const pendingInvoices = await db
      .select()
      .from(invoices)
      .where(sql`${invoices.status} IN ('SENT', 'PARTIALLY_PAID', 'OVERDUE')`)

    const totalPending = pendingInvoices.reduce((sum, inv) => sum + Number(inv.totalAmount) - Number(inv.paidAmount), 0)

    return {
      period: { from: monthStart, to: monthEnd },
      monthlyRevenue,
      monthlyCollected,
      monthlyPending: monthlyRevenue - monthlyCollected,
      totalOutstanding: totalPending,
      invoiceCount: monthlyInvoices.length,
    }
  },

  async getCostReport(params: { dateFrom?: string; dateTo?: string; customerId?: string }) {
    const conditions = []
    if (params.dateFrom) conditions.push(gte(invoices.invoiceDate, new Date(params.dateFrom)))
    if (params.dateTo) {
      const toDate = new Date(params.dateTo)
      toDate.setHours(23, 59, 59, 999)
      conditions.push(lte(invoices.invoiceDate, toDate))
    }
    if (params.customerId) conditions.push(eq(invoices.customerId, params.customerId))

    const rows = await db
      .select({
        invoiceId: invoices.id,
        invoiceDate: invoices.invoiceDate,
        totalAmount: invoices.totalAmount,
        soId: invoices.soId,
        soNo: salesOrders.soNo,
        customerName: customers.name,
      })
      .from(invoices)
      .leftJoin(salesOrders, eq(invoices.soId, salesOrders.id))
      .leftJoin(customers, eq(invoices.customerId, customers.id))
      .where(conditions.length ? and(...conditions) : undefined)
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
    for (const r of rows) {
      const key = r.customerName ?? 'Unknown'
      const existing = customerMap.get(key) ?? { customerName: key, revenue: 0, profit: 0 }
      const revenue = Number(r.totalAmount)
      existing.revenue += revenue
      existing.profit += revenue * (1 - COST_RATIO)
      customerMap.set(key, existing)
    }
    const byCustomer = Array.from(customerMap.values()).map(c => ({
      customerName: c.customerName,
      revenue: c.revenue,
      profit: c.profit,
      marginPct: c.revenue > 0 ? (c.profit / c.revenue) * 100 : 0,
    }))

    // monthlyTrend
    const monthMap = new Map<string, { revenue: number; totalCost: number; profit: number; count: number }>()
    for (const r of rows) {
      const d = r.invoiceDate
      const label = d.toLocaleString('en-US', { month: 'short', year: 'numeric' })
      const existing = monthMap.get(label) ?? { revenue: 0, totalCost: 0, profit: 0, count: 0 }
      const revenue = Number(r.totalAmount)
      const cost = revenue * COST_RATIO
      existing.revenue += revenue
      existing.totalCost += cost
      existing.profit += revenue - cost
      existing.count += 1
      monthMap.set(label, existing)
    }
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

  async exportTally(fromDate: Date, toDate: Date) {
    const invList = await db
      .select()
      .from(invoices)
      .where(and(
        gte(invoices.invoiceDate, fromDate),
        lte(invoices.invoiceDate, toDate)
      ))

    // Generate simple Tally XML format
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${env.COMPANY_NAME}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
        ${invList.map(inv => `
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="Sales" ACTION="Create">
            <DATE>${inv.invoiceDate.toISOString().split('T')[0].replace(/-/g, '')}</DATE>
            <VOUCHERNUMBER>${inv.invNo}</VOUCHERNUMBER>
            <PARTYLEDGERNAME>Customer</PARTYLEDGERNAME>
            <AMOUNT>${inv.totalAmount}</AMOUNT>
          </VOUCHER>
        </TALLYMESSAGE>`).join('\n')}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`

    return xml
  },
}

