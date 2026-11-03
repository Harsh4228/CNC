import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, count, desc, gte, lt, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { employeeProductivity, employees } from '@/db/schema'
import { success } from '@/utils/response'
import type { ProductivityQuery } from '../hr.validation'
import { round, pageOf, whereOf, nextDay, withPaging } from '../hr.helpers'

export const productivityController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const params = req.query as unknown as ProductivityQuery
      const { page, pageSize, offset } = pageOf(params)
      const ep = employeeProductivity
      const tq = tableQueryFor(req, res, tableColumns(ep, ['id', 'employeeId', 'workDate', 'goodQty', 'rejectQty', 'efficiencyPct', 'actualTimeMin']), ep.id)
      const where = tq.whereWith(whereOf([
        params.employeeId ? eq(ep.employeeId, params.employeeId) : undefined,
        params.fromDate ? gte(ep.workDate, params.fromDate) : undefined,
        params.toDate ? lt(ep.workDate, nextDay(params.toDate)) : undefined,
      ]))

      const items = await db
        .select({
          id: ep.id,
          employeeId: ep.employeeId,
          workDate: ep.workDate,
          goodQty: ep.goodQty,
          rejectQty: ep.rejectQty,
          efficiencyPct: ep.efficiencyPct,
          actualTimeMin: ep.actualTimeMin,
          employeeName: employees.name,
          employeeCode: employees.code,
          department: employees.department,
        })
        .from(ep)
        .leftJoin(employees, eq(ep.employeeId, employees.id))
        .where(where)
        .orderBy(...tq.orderBy(desc(ep.workDate)))
        .limit(pageSize)
        .offset(offset)

      // Aggregates over the whole filtered range (not just the current page)
      const [agg] = await db
        .select({
          total: count(),
          avgEfficiency: sql<string>`coalesce(avg(coalesce(${ep.efficiencyPct}, 0)), 0)`,
          totalGoodQty: sql<string>`coalesce(sum(${ep.goodQty}), 0)`,
          totalRejectQty: sql<string>`coalesce(sum(${ep.rejectQty}), 0)`,
          totalActualMin: sql<string>`coalesce(sum(${ep.actualTimeMin}), 0)`,
          operatorCount: sql<number>`count(distinct ${ep.employeeId})::int`,
        })
        .from(ep)
        .where(where)

      const goodSum = sql<string>`coalesce(sum(${ep.goodQty}), 0)`
      const byEmployeeRows = await db
        .select({
          employeeId: ep.employeeId,
          employeeName: employees.name,
          employeeCode: employees.code,
          goodQty: goodSum,
          rejectQty: sql<string>`coalesce(sum(${ep.rejectQty}), 0)`,
          avgEfficiency: sql<string>`coalesce(avg(coalesce(${ep.efficiencyPct}, 0)), 0)`,
        })
        .from(ep)
        .leftJoin(employees, eq(ep.employeeId, employees.id))
        .where(where)
        .groupBy(ep.employeeId, employees.name, employees.code)
        .orderBy(desc(goodSum))
        .limit(10)

      const day = sql<string>`to_char(${ep.workDate}, 'YYYY-MM-DD')`
      const byDateRows = await db
        .select({
          date: day,
          goodQty: sql<string>`coalesce(sum(${ep.goodQty}), 0)`,
          rejectQty: sql<string>`coalesce(sum(${ep.rejectQty}), 0)`,
          avgEfficiency: sql<string>`coalesce(avg(coalesce(${ep.efficiencyPct}, 0)), 0)`,
        })
        .from(ep)
        .where(where)
        .groupBy(day)
        .orderBy(day)

      const byEmployee = byEmployeeRows.map(r => ({
        employeeId: r.employeeId,
        name: r.employeeName ?? r.employeeCode ?? r.employeeId.slice(0, 6),
        goodQty: Number(r.goodQty),
        rejectQty: Number(r.rejectQty),
        avgEfficiency: round(Number(r.avgEfficiency), 1),
      }))
      const byDate = byDateRows.map(r => ({
        date: r.date,
        goodQty: Number(r.goodQty),
        rejectQty: Number(r.rejectQty),
        avgEfficiency: round(Number(r.avgEfficiency), 1),
      }))
      const totalActualMin = Number(agg?.totalActualMin ?? 0)

      const result = {
        items,
        total: Number(agg?.total ?? 0),
        page,
        pageSize,
        summary: {
          avgEfficiency: round(Number(agg?.avgEfficiency ?? 0), 1),
          totalGoodQty: Number(agg?.totalGoodQty ?? 0),
          totalRejectQty: Number(agg?.totalRejectQty ?? 0),
          totalActualMin,
          totalHours: round(totalActualMin / 60, 1),
          operatorCount: Number(agg?.operatorCount ?? 0),
          topPerformer: byEmployee[0]?.name ?? null,
        },
        byEmployee,
        byDate,
      }
      success(res, withPaging(result))
    } catch (err) { next(err) }
  },

  employeeTrend: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const trend = await db
        .select({
          id: employeeProductivity.id,
          jobCardId: employeeProductivity.jobCardId,
          workDate: employeeProductivity.workDate,
          standardTimeMin: employeeProductivity.standardTimeMin,
          actualTimeMin: employeeProductivity.actualTimeMin,
          goodQty: employeeProductivity.goodQty,
          rejectQty: employeeProductivity.rejectQty,
          efficiencyPct: employeeProductivity.efficiencyPct,
        })
        .from(employeeProductivity)
        .where(eq(employeeProductivity.employeeId, req.params.employeeId))
        .orderBy(desc(employeeProductivity.workDate))
        .limit(90) // Last 90 records
      success(res, trend)
    } catch (err) { next(err) }
  },
}
