import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, gte, lte, inArray, ne, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { employeeProductivity, incentiveRecords, employees } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { redact, type RedactRules } from '@/utils/visibility'
import { monthRange } from '../hr.validation'
import type { IncentiveListQuery } from '../hr.validation'
import { incentiveColumns } from '../hr.types'
import { pageOf, whereOf, withPaging } from '../hr.helpers'

// Incentive amounts of other employees are personal pay data → roles with hr.pii only.
// MANAGER still sees the record, period and status (and can approve / pay) but not the amounts.
const INCENTIVE_AMOUNTS = ['baseAmount', 'efficiencyBonus', 'qualityBonus', 'totalAmount'] as const
const incentiveRules: RedactRules = { pii: INCENTIVE_AMOUNTS }

/** Incentive rules (would come from system configs). */
const INCENTIVE_RULES = {
  baseAmount: 1000,
  efficiencyBonus: (eff: number) => (eff > 90 ? 500 : eff > 80 ? 300 : eff > 70 ? 100 : 0),
  qualityBonus: (quality: number) => (quality > 99 ? 300 : quality > 97 ? 150 : 0),
}

/**
 * Computes incentives for every active employee with productivity in the period.
 * Re-running for the same period replaces DRAFT records; APPROVED / PAID ones are left untouched.
 */
const calculateIncentives = async (from: Date, to: Date) => {
  const ep = employeeProductivity
  const stats = await db
    .select({
      employeeId: ep.employeeId,
      employeeName: employees.name,
      avgEfficiency: sql<string>`avg(coalesce(${ep.efficiencyPct}, 0))`,
      totalGoodQty: sql<string>`coalesce(sum(${ep.goodQty}), 0)`,
      totalRejectQty: sql<string>`coalesce(sum(${ep.rejectQty}), 0)`,
    })
    .from(ep)
    .innerJoin(employees, and(eq(employees.id, ep.employeeId), eq(employees.isActive, true)))
    .where(and(gte(ep.workDate, from), lte(ep.workDate, to)))
    .groupBy(ep.employeeId, employees.name)

  if (!stats.length) return { periodFrom: from, periodTo: to, count: 0, items: [] }

  const samePeriod = and(
    eq(incentiveRecords.periodFrom, from),
    eq(incentiveRecords.periodTo, to),
    inArray(incentiveRecords.employeeId, stats.map(s => s.employeeId)),
  )

  const items = await db.transaction(async (tx) => {
    const locked = await tx
      .select({ employeeId: incentiveRecords.employeeId })
      .from(incentiveRecords)
      .where(and(samePeriod, ne(incentiveRecords.status, 'DRAFT')))
    const lockedIds = new Set(locked.map(l => l.employeeId))

    await tx.delete(incentiveRecords).where(and(samePeriod, eq(incentiveRecords.status, 'DRAFT')))

    const values = stats
      .filter(s => !lockedIds.has(s.employeeId))
      .map(s => {
        const avgEfficiency = Number(s.avgEfficiency ?? 0)
        const good = Number(s.totalGoodQty)
        const reject = Number(s.totalRejectQty)
        const qualityRate = good > 0 ? (good / (good + reject)) * 100 : 100
        const efficiencyBonus = INCENTIVE_RULES.efficiencyBonus(avgEfficiency)
        const qualityBonus = INCENTIVE_RULES.qualityBonus(qualityRate)
        return {
          employeeId: s.employeeId,
          periodFrom: from,
          periodTo: to,
          baseAmount: String(INCENTIVE_RULES.baseAmount),
          efficiencyBonus: String(efficiencyBonus),
          qualityBonus: String(qualityBonus),
          totalAmount: String(INCENTIVE_RULES.baseAmount + efficiencyBonus + qualityBonus),
          status: 'DRAFT' as const,
        }
      })
    if (!values.length) return []
    return tx.insert(incentiveRecords).values(values).returning({
      id: incentiveRecords.id,
      employeeId: incentiveRecords.employeeId,
      periodFrom: incentiveRecords.periodFrom,
      periodTo: incentiveRecords.periodTo,
      baseAmount: incentiveRecords.baseAmount,
      efficiencyBonus: incentiveRecords.efficiencyBonus,
      qualityBonus: incentiveRecords.qualityBonus,
      totalAmount: incentiveRecords.totalAmount,
      status: incentiveRecords.status,
    })
  })

  const names = new Map(stats.map(s => [s.employeeId, s.employeeName]))
  return {
    periodFrom: from,
    periodTo: to,
    count: items.length,
    items: items.map(i => ({ ...i, employeeName: names.get(i.employeeId) ?? null })),
  }
}

export const incentiveController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(incentiveRecords, ['id', 'employeeId', 'periodFrom', 'periodTo', 'status', 'approvedBy', 'createdAt']), incentiveRecords.id)
      const role = req.user?.role
      const params = req.query as unknown as IncentiveListQuery
      const { page, pageSize, offset } = pageOf(params)
      const period = params.month !== undefined
        ? monthRange(params.month, params.year ?? new Date().getFullYear())
        : undefined
      const where = tq.whereWith(whereOf([
        period ? gte(incentiveRecords.periodFrom, period.from) : undefined,
        period ? lte(incentiveRecords.periodFrom, period.to) : undefined,
        params.status ? eq(incentiveRecords.status, params.status) : undefined,
        params.employeeId ? eq(incentiveRecords.employeeId, params.employeeId) : undefined,
      ]))

      const items = await db
        .select(incentiveColumns)
        .from(incentiveRecords)
        .leftJoin(employees, eq(incentiveRecords.employeeId, employees.id))
        .where(where)
        .orderBy(...tq.orderBy(desc(incentiveRecords.createdAt)))
        .limit(pageSize)
        .offset(offset)

      const [agg] = await db
        .select({
          total: count(),
          totalAmount: sql<string>`coalesce(sum(${incentiveRecords.totalAmount}), 0)`,
          approvedCount: sql<number>`count(*) filter (where ${incentiveRecords.status} = 'APPROVED')::int`,
          paidCount: sql<number>`count(*) filter (where ${incentiveRecords.status} = 'PAID')::int`,
        })
        .from(incentiveRecords)
        .where(where)

      const result = {
        items,
        total: Number(agg?.total ?? 0),
        page,
        pageSize,
        summary: {
          count: Number(agg?.total ?? 0),
          approvedCount: Number(agg?.approvedCount ?? 0),
          paidCount: Number(agg?.paidCount ?? 0),
          totalAmount: Number(agg?.totalAmount ?? 0),
        },
      }
      success(res, withPaging({
        ...redact(role, result, incentiveRules),
        summary: redact(role, result.summary, { pii: ['totalAmount'] }),
      }))
    } catch (err) { next(err) }
  },

  calculate: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { from, to } = req.body as { from: Date; to: Date }
      const result = await calculateIncentives(from, to)
      success(res, { ...result, items: redact(req.user?.role, result.items, incentiveRules) }, 'Incentives calculated', 201)
    } catch (err) { next(err) }
  },

  approve: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const approvedBy = req.user!.userId
      const [record] = await db
        .select({ status: incentiveRecords.status })
        .from(incentiveRecords)
        .where(eq(incentiveRecords.id, id))
        .limit(1)
      if (!record) throw new AppError('Incentive record not found', 404)
      if (record.status !== 'DRAFT') throw new AppError(`Only DRAFT incentives can be approved (current: ${record.status})`, 400)
      const [updated] = await db
        .update(incentiveRecords)
        .set({ status: 'APPROVED', approvedBy })
        .where(eq(incentiveRecords.id, id))
        .returning({ id: incentiveRecords.id, status: incentiveRecords.status, approvedBy: incentiveRecords.approvedBy })
      success(res, updated, 'Incentive approved')
    } catch (err) { next(err) }
  },

  pay: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [record] = await db
        .select({ status: incentiveRecords.status })
        .from(incentiveRecords)
        .where(eq(incentiveRecords.id, id))
        .limit(1)
      if (!record) throw new AppError('Incentive record not found', 404)
      if (record.status !== 'APPROVED') throw new AppError(`Only APPROVED incentives can be paid (current: ${record.status})`, 400)
      const [updated] = await db
        .update(incentiveRecords)
        .set({ status: 'PAID' })
        .where(eq(incentiveRecords.id, id))
        .returning({ id: incentiveRecords.id, status: incentiveRecords.status })
      success(res, updated, 'Incentive marked as paid')
    } catch (err) { next(err) }
  },
}
