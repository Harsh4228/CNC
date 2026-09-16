import { eq, and, count, desc, gte, lte, sql } from 'drizzle-orm'
import { db } from '../config/database'
import {
  employeeProductivity, incentiveRecords, trainingRecords,
  employees, employeeCertifications
} from '../db/schema'
import { AppError } from '../middleware/errorHandler'

export const hrService = {
  async getProductivity(params: { fromDate?: string; toDate?: string; employeeId?: string; page?: number; pageSize?: number }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const conditions = []
    if (params.employeeId) conditions.push(eq(employeeProductivity.employeeId, params.employeeId))
    if (params.fromDate) conditions.push(gte(employeeProductivity.workDate, new Date(params.fromDate)))
    if (params.toDate) conditions.push(lte(employeeProductivity.workDate, new Date(params.toDate)))

    const records = await db
      .select({
        id: employeeProductivity.id,
        employeeId: employeeProductivity.employeeId,
        jobCardId: employeeProductivity.jobCardId,
        workDate: employeeProductivity.workDate,
        standardTimeMin: employeeProductivity.standardTimeMin,
        actualTimeMin: employeeProductivity.actualTimeMin,
        goodQty: employeeProductivity.goodQty,
        rejectQty: employeeProductivity.rejectQty,
        efficiencyPct: employeeProductivity.efficiencyPct,
        employeeName: employees.name,
        employeeCode: employees.code,
        department: employees.department,
      })
      .from(employeeProductivity)
      .leftJoin(employees, eq(employeeProductivity.employeeId, employees.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(employeeProductivity.workDate))

    const [{ total }] = await db
      .select({ total: count() })
      .from(employeeProductivity)
      .where(conditions.length ? and(...conditions) : undefined)

    return { items: records, total: Number(total), page, pageSize }
  },

  async getEmployeeProductivityTrend(employeeId: string) {
    return db
      .select()
      .from(employeeProductivity)
      .where(eq(employeeProductivity.employeeId, employeeId))
      .orderBy(desc(employeeProductivity.workDate))
      .limit(90) // Last 90 records
  },

  async listIncentives(params: { page?: number; pageSize?: number }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const records = await db.select().from(incentiveRecords).limit(pageSize).offset(offset).orderBy(desc(incentiveRecords.createdAt))
    const [{ total }] = await db.select({ total: count() }).from(incentiveRecords)
    return { items: records, total: Number(total), page, pageSize }
  },

  async calculateIncentives(fromDate: string, toDate: string) {
    const empList = await db.select().from(employees).where(eq(employees.isActive, true))
    const results = []

    for (const emp of empList) {
      const prodRecords = await db
        .select()
        .from(employeeProductivity)
        .where(and(
          eq(employeeProductivity.employeeId, emp.id),
          gte(employeeProductivity.workDate, new Date(fromDate)),
          lte(employeeProductivity.workDate, new Date(toDate))
        ))

      if (prodRecords.length === 0) continue

      const avgEfficiency = prodRecords.reduce((sum, r) => sum + Number(r.efficiencyPct ?? 0), 0) / prodRecords.length
      const totalGoodQty = prodRecords.reduce((sum, r) => sum + Number(r.goodQty ?? 0), 0)
      const totalRejectQty = prodRecords.reduce((sum, r) => sum + Number(r.rejectQty ?? 0), 0)
      const qualityRate = totalGoodQty > 0 ? (totalGoodQty / (totalGoodQty + totalRejectQty)) * 100 : 100

      const baseAmount = 1000 // Base incentive (would come from system configs)
      const efficiencyBonus = avgEfficiency > 90 ? 500 : avgEfficiency > 80 ? 300 : avgEfficiency > 70 ? 100 : 0
      const qualityBonus = qualityRate > 99 ? 300 : qualityRate > 97 ? 150 : 0
      const totalAmount = baseAmount + efficiencyBonus + qualityBonus

      const [record] = await db
        .insert(incentiveRecords)
        .values({
          employeeId: emp.id,
          periodFrom: new Date(fromDate),
          periodTo: new Date(toDate),
          baseAmount: String(baseAmount),
          efficiencyBonus: String(efficiencyBonus),
          qualityBonus: String(qualityBonus),
          totalAmount: String(totalAmount),
          status: 'DRAFT',
        })
        .returning()

      results.push({ employee: emp.name, ...record })
    }

    return results
  },

  async approveIncentive(id: string, approvedBy: string) {
    const [record] = await db
      .update(incentiveRecords)
      .set({ status: 'APPROVED', approvedBy })
      .where(eq(incentiveRecords.id, id))
      .returning()
    if (!record) throw new AppError('Incentive record not found', 404)
    return record
  },

  async payIncentive(id: string) {
    const [record] = await db
      .update(incentiveRecords)
      .set({ status: 'PAID' })
      .where(eq(incentiveRecords.id, id))
      .returning()
    if (!record) throw new AppError('Incentive record not found', 404)
    return record
  },

  async getTrainingRecord(id: string) {
    const [record] = await db.select().from(trainingRecords).where(eq(trainingRecords.id, id)).limit(1)
    if (!record) throw new AppError('Training record not found', 404)
    return record
  },

  async deleteTrainingRecord(id: string) {
    const [record] = await db.delete(trainingRecords).where(eq(trainingRecords.id, id)).returning()
    if (!record) throw new AppError('Training record not found', 404)
  },

  async listTrainingRecords(params: { page?: number; pageSize?: number; employeeId?: string }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const conditions = params.employeeId ? [eq(trainingRecords.employeeId, params.employeeId)] : []

    const records = await db
      .select()
      .from(trainingRecords)
      .where(conditions.length ? and(...conditions) : undefined)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(trainingRecords.conductedAt))

    const [{ total }] = await db
      .select({ total: count() })
      .from(trainingRecords)
      .where(conditions.length ? and(...conditions) : undefined)

    return { items: records, total: Number(total), page, pageSize }
  },

  async createTrainingRecord(data: typeof trainingRecords.$inferInsert) {
    const [record] = await db.insert(trainingRecords).values(data).returning()
    return record
  },

  async updateTrainingRecord(id: string, data: Partial<typeof trainingRecords.$inferInsert>) {
    const [record] = await db.update(trainingRecords).set(data).where(eq(trainingRecords.id, id)).returning()
    if (!record) throw new AppError('Training record not found', 404)
    return record
  },

  async getExpiringCertifications() {
    const in30Days = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
    const now = new Date()
    const certs = await db
      .select()
      .from(employeeCertifications)
      .where(and(
        lte(employeeCertifications.expiryDate, in30Days),
        gte(employeeCertifications.expiryDate, now)
      ))

    return certs
  },
}
