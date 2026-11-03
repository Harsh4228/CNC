import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, gte, lte, lt, isNotNull, or, ilike } from 'drizzle-orm'
import { db } from '@/config/database'
import { trainingRecords, employees } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success, paginated } from '@/utils/response'
import type { TrainingListQuery, CreateTrainingInput, UpdateTrainingInput } from '../hr.validation'
import { trainingColumns, type TrainingRow } from '../hr.types'
import { DAY_MS, EXPIRY_WARNING_DAYS, pageOf, whereOf } from '../hr.helpers'

type ExpiryStatus = 'NO_EXPIRY' | 'EXPIRED' | 'EXPIRING' | 'VALID'
const expiryInfo = (validUntil: Date | null, now = new Date()) => {
  if (!validUntil) return { expiryStatus: 'NO_EXPIRY' as ExpiryStatus, daysToExpiry: null }
  const daysToExpiry = Math.floor((validUntil.getTime() - now.getTime()) / DAY_MS)
  const expiryStatus: ExpiryStatus =
    daysToExpiry < 0 ? 'EXPIRED' : daysToExpiry <= EXPIRY_WARNING_DAYS ? 'EXPIRING' : 'VALID'
  return { expiryStatus, daysToExpiry }
}

const shapeTraining = ({ employeeName, employeeCode, employeeDepartment, ...r }: TrainingRow) => ({
  ...r,
  ...expiryInfo(r.validUntil),
  employee: employeeName ? { name: employeeName, code: employeeCode, department: employeeDepartment } : null,
})

/** One training record with its employee and expiry status, or a 404. */
const findTraining = async (id: string) => {
  const [record] = await db
    .select(trainingColumns)
    .from(trainingRecords)
    .leftJoin(employees, eq(trainingRecords.employeeId, employees.id))
    .where(eq(trainingRecords.id, id))
    .limit(1)
  if (!record) throw new AppError('Training record not found', 404)
  return shapeTraining(record)
}

export const trainingController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, {
        ...tableColumns(trainingRecords, ['id', 'employeeId', 'trainingType', 'topic', 'conductedBy', 'conductedAt', 'validUntil', 'certificatePath']),
        'employee.name': employees.name, 'employee.code': employees.code, 'employee.department': employees.department,
      }, trainingRecords.id)
      const params = req.query as unknown as TrainingListQuery
      const { page, pageSize, offset } = pageOf(params)
      const now = new Date()
      const soon = new Date(now.getTime() + EXPIRY_WARNING_DAYS * DAY_MS)
      const s = params.search ? `%${params.search}%` : undefined
      const where = tq.whereWith(whereOf([
        params.employeeId ? eq(trainingRecords.employeeId, params.employeeId) : undefined,
        s ? or(ilike(trainingRecords.topic, s), ilike(employees.name, s), ilike(employees.code, s)) : undefined,
        params.expiryFilter === 'EXPIRED' ? lt(trainingRecords.validUntil, now) : undefined,
        params.expiryFilter === 'EXPIRING'
          ? and(gte(trainingRecords.validUntil, now), lte(trainingRecords.validUntil, soon))
          : undefined,
      ]))

      const rows = await db
        .select(trainingColumns)
        .from(trainingRecords)
        .leftJoin(employees, eq(trainingRecords.employeeId, employees.id))
        .where(where)
        .orderBy(...tq.orderBy(desc(trainingRecords.conductedAt)))
        .limit(pageSize)
        .offset(offset)

      const [{ total }] = await db
        .select({ total: count() })
        .from(trainingRecords)
        .leftJoin(employees, eq(trainingRecords.employeeId, employees.id))
        .where(where)

      paginated(res, rows.map(shapeTraining), Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CreateTrainingInput
      const [record] = await db.insert(trainingRecords).values(data).returning({ id: trainingRecords.id })
      success(res, await findTraining(record.id), 'Training record created', 201)
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await findTraining(req.params.id))
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const data = req.body as UpdateTrainingInput
      if (!Object.keys(data).length) {
        success(res, await findTraining(id), 'Training record updated')
        return
      }
      const [record] = await db
        .update(trainingRecords)
        .set(data)
        .where(eq(trainingRecords.id, id))
        .returning({ id: trainingRecords.id })
      if (!record) throw new AppError('Training record not found', 404)
      success(res, await findTraining(id), 'Training record updated')
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [record] = await db
        .delete(trainingRecords)
        .where(eq(trainingRecords.id, req.params.id))
        .returning({ id: trainingRecords.id })
      if (!record) throw new AppError('Training record not found', 404)
      success(res, null, 'Training record deleted')
    } catch (err) { next(err) }
  },

  /** Training records whose validity ends within the next 30 days (used by the Training page banner). */
  expiring: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const now = new Date()
      const soon = new Date(now.getTime() + EXPIRY_WARNING_DAYS * DAY_MS)
      const rows = await db
        .select(trainingColumns)
        .from(trainingRecords)
        .leftJoin(employees, eq(trainingRecords.employeeId, employees.id))
        .where(and(isNotNull(trainingRecords.validUntil), gte(trainingRecords.validUntil, now), lte(trainingRecords.validUntil, soon)))
        .orderBy(trainingRecords.validUntil)
      success(res, rows.map(shapeTraining))
    } catch (err) { next(err) }
  },
}
