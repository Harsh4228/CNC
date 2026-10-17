// Quality reports (rejection summary) and traceability (job card / sales order / material lot).
import { Request, Response, NextFunction } from 'express'
import { eq, count, isNull, gte, lte } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  ncr, employees, jobCards, workOrders, machines,
  pieceLogs, pieceRejectLog, rejectReasons,
  salesOrders, customers,
  materialLots,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import type { QualityReportParams, TraceabilityParams } from '../quality.types'
import { q, pct, endOfDay, whereAll } from '../quality.helpers'

/** Trace tree of a job card, a sales order or a material lot. */
const findTrace = async ({ search, type }: TraceabilityParams) => {
  if (type === 'jc') {
    const [jc] = await db
      .select({
        id: jobCards.id,
        jcNo: jobCards.jcNo,
        status: jobCards.status,
        goodQty: jobCards.goodQty,
        rejectQty: jobCards.rejectQty,
        startedAt: jobCards.startedAt,
        woId: jobCards.woId,
        machineName: machines.name,
        operatorName: employees.name,
      })
      .from(jobCards)
      .leftJoin(machines, eq(jobCards.machineId, machines.id))
      .leftJoin(employees, eq(jobCards.operatorId, employees.id))
      .where(eq(jobCards.jcNo, search))
      .limit(1)

    if (!jc) throw new AppError('Job card not found', 404)

    const [wo] = await db
      .select({ id: workOrders.id, woNo: workOrders.woNo, status: workOrders.status })
      .from(workOrders)
      .where(eq(workOrders.id, jc.woId))
      .limit(1)

    const children = wo ? [{
      type: 'work_order',
      id: wo.id,
      title: wo.woNo,
      subtitle: `Status: ${wo.status}`,
      details: { Status: wo.status },
      children: [],
    }] : []

    return {
      trace: {
        type: 'job_card',
        id: jc.id,
        title: jc.jcNo,
        subtitle: `${jc.machineName ?? 'N/A'} | ${jc.operatorName ?? 'N/A'}`,
        details: {
          Status: jc.status,
          'Good Qty': String(jc.goodQty),
          'Reject Qty': String(jc.rejectQty),
          Started: jc.startedAt ? jc.startedAt.toISOString().split('T')[0] : 'N/A',
        },
        children,
      },
    }
  }

  if (type === 'so') {
    const [so] = await db
      .select({
        id: salesOrders.id,
        soNo: salesOrders.soNo,
        status: salesOrders.status,
        customerName: customers.name,
      })
      .from(salesOrders)
      .leftJoin(customers, eq(salesOrders.customerId, customers.id))
      .where(eq(salesOrders.soNo, search))
      .limit(1)

    if (!so) throw new AppError('Sales order not found', 404)

    const wos = await db
      .select({ id: workOrders.id, woNo: workOrders.woNo, status: workOrders.status })
      .from(workOrders)
      .where(eq(workOrders.soId, so.id))

    return {
      trace: {
        type: 'sales_order',
        id: so.id,
        title: so.soNo,
        subtitle: so.customerName ?? '',
        details: { Status: so.status, Customer: so.customerName ?? '' },
        children: wos.map(wo => ({
          type: 'work_order',
          id: wo.id,
          title: wo.woNo,
          subtitle: `Status: ${wo.status}`,
          details: { Status: wo.status },
          children: [],
        })),
      },
    }
  }

  const [lot] = await db
    .select({ id: materialLots.id, lotNo: materialLots.lotNo, status: materialLots.status })
    .from(materialLots)
    .where(eq(materialLots.lotNo, search))
    .limit(1)

  if (!lot) throw new AppError('Material lot not found', 404)

  const jcs = await db
    .select({
      id: jobCards.id,
      jcNo: jobCards.jcNo,
      status: jobCards.status,
      machineName: machines.name,
    })
    .from(jobCards)
    .leftJoin(machines, eq(jobCards.machineId, machines.id))
    .where(eq(jobCards.materialLotId, lot.id))

  return {
    trace: {
      type: 'lot',
      id: lot.id,
      title: lot.lotNo,
      subtitle: `Status: ${lot.status}`,
      details: { Status: lot.status },
      children: jcs.map(jc => ({
        type: 'job_card',
        id: jc.id,
        title: jc.jcNo,
        subtitle: jc.machineName ?? '',
        details: { Status: jc.status },
        children: [],
      })),
    },
  }
}

export const reportController = {
  summary: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const params = q<QualityReportParams>(req)
      const where = whereAll([
        params.dateFrom ? gte(pieceLogs.loggedAt, params.dateFrom) : undefined,
        params.dateTo ? lte(pieceLogs.loggedAt, endOfDay(params.dateTo)) : undefined,
        params.machineId ? eq(jobCards.machineId, params.machineId) : undefined,
      ])

      const rows = await db
        .select({
          goodQty: pieceLogs.goodQty,
          rejectQty: pieceLogs.rejectQty,
          loggedAt: pieceLogs.loggedAt,
          machineId: jobCards.machineId,
          machineName: machines.name,
          operatorId: pieceLogs.operatorId,
          operatorName: employees.name,
        })
        .from(pieceLogs)
        .innerJoin(jobCards, eq(pieceLogs.jobCardId, jobCards.id))
        .leftJoin(machines, eq(jobCards.machineId, machines.id))
        .leftJoin(employees, eq(pieceLogs.operatorId, employees.id))
        .where(where)

      const reasonRows = await db
        .select({
          qty: pieceRejectLog.qty,
          loggedAt: pieceLogs.loggedAt,
          reason: rejectReasons.description,
          reasonCode: rejectReasons.code,
        })
        .from(pieceRejectLog)
        .innerJoin(pieceLogs, eq(pieceRejectLog.pieceLogId, pieceLogs.id))
        .innerJoin(jobCards, eq(pieceLogs.jobCardId, jobCards.id))
        .leftJoin(rejectReasons, eq(pieceRejectLog.rejectReasonId, rejectReasons.id))
        .where(where)

      const [{ openNcrs }] = await db.select({ openNcrs: count() }).from(ncr).where(isNull(ncr.disposition))

      const totalGood = rows.reduce((s, r) => s + Number(r.goodQty), 0)
      const totalRejected = rows.reduce((s, r) => s + Number(r.rejectQty), 0)
      const totalProduced = totalGood + totalRejected

      const group = <K extends string>(keyOf: (r: typeof rows[number]) => K, nameOf: (r: typeof rows[number]) => string) => {
        const map = new Map<K, { name: string; goodQty: number; rejectQty: number }>()
        rows.forEach(r => {
          const key = keyOf(r)
          const g = map.get(key) ?? { name: nameOf(r), goodQty: 0, rejectQty: 0 }
          g.goodQty += Number(r.goodQty)
          g.rejectQty += Number(r.rejectQty)
          map.set(key, g)
        })
        return map
      }

      const byMachine = Array.from(group(r => r.machineId ?? 'unknown', r => r.machineName ?? 'Unknown').values())
        .map(m => ({ machineName: m.name, goodQty: m.goodQty, rejectQty: m.rejectQty, rejectionRate: pct(m.rejectQty, m.goodQty + m.rejectQty) }))

      const byOperator = Array.from(group(r => r.operatorId, r => r.operatorName ?? 'Unknown').values())
        .map(o => ({ operatorName: o.name, goodQty: o.goodQty, rejectQty: o.rejectQty, rejectionRate: pct(o.rejectQty, o.goodQty + o.rejectQty) }))

      const reasonTotals = new Map<string, number>()
      const reasonsByDay = new Map<string, Map<string, number>>()
      reasonRows.forEach(r => {
        const reason = r.reason ?? r.reasonCode ?? 'Unspecified'
        const qty = Number(r.qty)
        reasonTotals.set(reason, (reasonTotals.get(reason) ?? 0) + qty)
        const day = r.loggedAt.toISOString().split('T')[0]
        const dayMap = reasonsByDay.get(day) ?? new Map<string, number>()
        dayMap.set(reason, (dayMap.get(reason) ?? 0) + qty)
        reasonsByDay.set(day, dayMap)
      })
      const topOf = (m?: Map<string, number>) =>
        m ? Array.from(m.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '' : ''
      const totalReasonQty = Array.from(reasonTotals.values()).reduce((s, v) => s + v, 0)
      const byReason = Array.from(reasonTotals.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([reason, qty]) => ({ reason, count: qty, share: pct(qty, totalReasonQty) }))

      const trendMap = new Map<string, { goodQty: number; rejectQty: number }>()
      rows.forEach(r => {
        const date = r.loggedAt.toISOString().split('T')[0]
        const d = trendMap.get(date) ?? { goodQty: 0, rejectQty: 0 }
        d.goodQty += Number(r.goodQty)
        d.rejectQty += Number(r.rejectQty)
        trendMap.set(date, d)
      })
      const trend = Array.from(trendMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, d]) => ({
          date,
          goodQty: d.goodQty,
          rejectQty: d.rejectQty,
          rejectionRate: pct(d.rejectQty, d.goodQty + d.rejectQty),
          topReason: topOf(reasonsByDay.get(date)),
        }))

      success(res, {
        summary: {
          totalProduced,
          totalGood,
          totalRejected,
          rejectionRate: pct(totalRejected, totalProduced),
          firstPassYield: pct(totalGood, totalProduced),
          ppm: totalProduced > 0 ? Math.round((totalRejected / totalProduced) * 1_000_000) : 0,
          openNCRs: Number(openNcrs),
        },
        byMachine,
        byOperator,
        byReason,
        trend,
      })
    } catch (err) { next(err) }
  },

  traceability: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await findTrace(q<TraceabilityParams>(req)))
    } catch (err) { next(err) }
  },
}
