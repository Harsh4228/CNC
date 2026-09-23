import { eq, and, count, desc, gte, lte, lt, isNotNull, or, ilike, inArray, ne, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  employeeProductivity, incentiveRecords, trainingRecords,
  employees, employeeCertifications,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { monthRange } from './hr.validators'
import type {
  ProductivityQuery, IncentiveListQuery, TrainingListQuery, CreateTrainingInput, UpdateTrainingInput,
} from './hr.validators'

// ── Helpers ───────────────────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000
const EXPIRY_WARNING_DAYS = 30

const round = (n: number, dp = 2) => Math.round(n * 10 ** dp) / 10 ** dp
const pageOf = (q: { page?: number; pageSize?: number }, defaultSize = 20) => {
  const page = q.page ?? 1
  const pageSize = q.pageSize ?? defaultSize
  return { page, pageSize, offset: (page - 1) * pageSize }
}
const whereOf = (conditions: (SQL | undefined)[]) => {
  const c = conditions.filter((x): x is SQL => !!x)
  return c.length ? and(...c) : undefined
}
/** Inclusive end-of-day for a date-only filter ("2026-09-23" → < 2026-09-24 00:00). */
const nextDay = (d: Date) => new Date(d.getTime() + DAY_MS)

/** Incentive rules (would come from system configs). */
const INCENTIVE_RULES = {
  baseAmount: 1000,
  efficiencyBonus: (eff: number) => (eff > 90 ? 500 : eff > 80 ? 300 : eff > 70 ? 100 : 0),
  qualityBonus: (quality: number) => (quality > 99 ? 300 : quality > 97 ? 150 : 0),
}

type ExpiryStatus = 'NO_EXPIRY' | 'EXPIRED' | 'EXPIRING' | 'VALID'
const expiryInfo = (validUntil: Date | null, now = new Date()) => {
  if (!validUntil) return { expiryStatus: 'NO_EXPIRY' as ExpiryStatus, daysToExpiry: null }
  const daysToExpiry = Math.floor((validUntil.getTime() - now.getTime()) / DAY_MS)
  const expiryStatus: ExpiryStatus =
    daysToExpiry < 0 ? 'EXPIRED' : daysToExpiry <= EXPIRY_WARNING_DAYS ? 'EXPIRING' : 'VALID'
  return { expiryStatus, daysToExpiry }
}

const trainingColumns = {
  id: trainingRecords.id,
  employeeId: trainingRecords.employeeId,
  trainingType: trainingRecords.trainingType,
  topic: trainingRecords.topic,
  conductedBy: trainingRecords.conductedBy,
  conductedAt: trainingRecords.conductedAt,
  validUntil: trainingRecords.validUntil,
  certificatePath: trainingRecords.certificatePath,
  employeeName: employees.name,
  employeeCode: employees.code,
  employeeDepartment: employees.department,
}

type TrainingRow = {
  employeeName: string | null
  employeeCode: string | null
  employeeDepartment: string | null
  validUntil: Date | null
  [k: string]: unknown
}
const shapeTraining = ({ employeeName, employeeCode, employeeDepartment, ...r }: TrainingRow) => ({
  ...r,
  ...expiryInfo(r.validUntil),
  employee: employeeName ? { name: employeeName, code: employeeCode, department: employeeDepartment } : null,
})

const incentiveColumns = {
  id: incentiveRecords.id,
  employeeId: incentiveRecords.employeeId,
  employeeName: employees.name,
  employeeCode: employees.code,
  periodFrom: incentiveRecords.periodFrom,
  periodTo: incentiveRecords.periodTo,
  baseAmount: incentiveRecords.baseAmount,
  efficiencyBonus: incentiveRecords.efficiencyBonus,
  qualityBonus: incentiveRecords.qualityBonus,
  totalAmount: incentiveRecords.totalAmount,
  status: incentiveRecords.status,
  approvedBy: incentiveRecords.approvedBy,
  createdAt: incentiveRecords.createdAt,
}

// ── Service ───────────────────────────────────────────────────────────────────

export const hrService = {
  getProductivity: async (params: ProductivityQuery) => {
    const { page, pageSize, offset } = pageOf(params)
    const ep = employeeProductivity
    const where = whereOf([
      params.employeeId ? eq(ep.employeeId, params.employeeId) : undefined,
      params.fromDate ? gte(ep.workDate, params.fromDate) : undefined,
      params.toDate ? lt(ep.workDate, nextDay(params.toDate)) : undefined,
    ])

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
      .orderBy(desc(ep.workDate))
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

    return {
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
  },

  getEmployeeProductivityTrend: (employeeId: string) =>
    db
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
      .where(eq(employeeProductivity.employeeId, employeeId))
      .orderBy(desc(employeeProductivity.workDate))
      .limit(90), // Last 90 records

  listIncentives: async (params: IncentiveListQuery) => {
    const { page, pageSize, offset } = pageOf(params)
    const period = params.month !== undefined
      ? monthRange(params.month, params.year ?? new Date().getFullYear())
      : undefined
    const where = whereOf([
      period ? gte(incentiveRecords.periodFrom, period.from) : undefined,
      period ? lte(incentiveRecords.periodFrom, period.to) : undefined,
      params.status ? eq(incentiveRecords.status, params.status) : undefined,
      params.employeeId ? eq(incentiveRecords.employeeId, params.employeeId) : undefined,
    ])

    const items = await db
      .select(incentiveColumns)
      .from(incentiveRecords)
      .leftJoin(employees, eq(incentiveRecords.employeeId, employees.id))
      .where(where)
      .orderBy(desc(incentiveRecords.createdAt))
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

    return {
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
  },

  /**
   * Computes incentives for every active employee with productivity in the period.
   * Re-running for the same period replaces DRAFT records; APPROVED / PAID ones are left untouched.
   */
  calculateIncentives: async (from: Date, to: Date) => {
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
  },

  approveIncentive: async (id: string, approvedBy: string) => {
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
    return updated
  },

  payIncentive: async (id: string) => {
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
    return updated
  },

  getTrainingRecord: async (id: string) => {
    const [record] = await db
      .select(trainingColumns)
      .from(trainingRecords)
      .leftJoin(employees, eq(trainingRecords.employeeId, employees.id))
      .where(eq(trainingRecords.id, id))
      .limit(1)
    if (!record) throw new AppError('Training record not found', 404)
    return shapeTraining(record)
  },

  deleteTrainingRecord: async (id: string) => {
    const [record] = await db
      .delete(trainingRecords)
      .where(eq(trainingRecords.id, id))
      .returning({ id: trainingRecords.id })
    if (!record) throw new AppError('Training record not found', 404)
  },

  listTrainingRecords: async (params: TrainingListQuery) => {
    const { page, pageSize, offset } = pageOf(params)
    const now = new Date()
    const soon = new Date(now.getTime() + EXPIRY_WARNING_DAYS * DAY_MS)
    const s = params.search ? `%${params.search}%` : undefined
    const where = whereOf([
      params.employeeId ? eq(trainingRecords.employeeId, params.employeeId) : undefined,
      s ? or(ilike(trainingRecords.topic, s), ilike(employees.name, s), ilike(employees.code, s)) : undefined,
      params.expiryFilter === 'EXPIRED' ? lt(trainingRecords.validUntil, now) : undefined,
      params.expiryFilter === 'EXPIRING'
        ? and(gte(trainingRecords.validUntil, now), lte(trainingRecords.validUntil, soon))
        : undefined,
    ])

    const rows = await db
      .select(trainingColumns)
      .from(trainingRecords)
      .leftJoin(employees, eq(trainingRecords.employeeId, employees.id))
      .where(where)
      .orderBy(desc(trainingRecords.conductedAt))
      .limit(pageSize)
      .offset(offset)

    const [{ total }] = await db
      .select({ total: count() })
      .from(trainingRecords)
      .leftJoin(employees, eq(trainingRecords.employeeId, employees.id))
      .where(where)

    return { items: rows.map(shapeTraining), total: Number(total), page, pageSize }
  },

  createTrainingRecord: async (data: CreateTrainingInput) => {
    const [record] = await db.insert(trainingRecords).values(data).returning({ id: trainingRecords.id })
    return hrService.getTrainingRecord(record.id)
  },

  updateTrainingRecord: async (id: string, data: UpdateTrainingInput) => {
    if (!Object.keys(data).length) return hrService.getTrainingRecord(id)
    const [record] = await db
      .update(trainingRecords)
      .set(data)
      .where(eq(trainingRecords.id, id))
      .returning({ id: trainingRecords.id })
    if (!record) throw new AppError('Training record not found', 404)
    return hrService.getTrainingRecord(id)
  },

  /** Training records whose validity ends within the next 30 days (used by the Training page banner). */
  getExpiringTraining: async () => {
    const now = new Date()
    const soon = new Date(now.getTime() + EXPIRY_WARNING_DAYS * DAY_MS)
    const rows = await db
      .select(trainingColumns)
      .from(trainingRecords)
      .leftJoin(employees, eq(trainingRecords.employeeId, employees.id))
      .where(and(isNotNull(trainingRecords.validUntil), gte(trainingRecords.validUntil, now), lte(trainingRecords.validUntil, soon)))
      .orderBy(trainingRecords.validUntil)
    return rows.map(shapeTraining)
  },

  /** Machine / operation certifications expiring within the next 30 days. */
  getExpiringCertifications: () => {
    const now = new Date()
    const soon = new Date(now.getTime() + EXPIRY_WARNING_DAYS * DAY_MS)
    return db
      .select({
        id: employeeCertifications.id,
        employeeId: employeeCertifications.employeeId,
        employeeName: employees.name,
        machineId: employeeCertifications.machineId,
        operationId: employeeCertifications.operationId,
        certifiedAt: employeeCertifications.certifiedAt,
        expiryDate: employeeCertifications.expiryDate,
        notes: employeeCertifications.notes,
      })
      .from(employeeCertifications)
      .leftJoin(employees, eq(employeeCertifications.employeeId, employees.id))
      .where(and(gte(employeeCertifications.expiryDate, now), lte(employeeCertifications.expiryDate, soon)))
      .orderBy(employeeCertifications.expiryDate)
  },
}
