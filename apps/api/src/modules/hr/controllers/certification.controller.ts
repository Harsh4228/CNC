// Certifications across all employees. Adding / removing one employee's certifications is in employee.controller.ts.
import { Request, Response, NextFunction } from 'express'
import { eq, and, gte, lte } from 'drizzle-orm'
import { db } from '@/config/database'
import { employees, employeeCertifications } from '@/db/schema'
import { success } from '@/utils/response'
import { DAY_MS, EXPIRY_WARNING_DAYS } from '../hr.helpers'

export const certificationController = {
  /** Machine / operation certifications expiring within the next 30 days. */
  expiring: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const now = new Date()
      const soon = new Date(now.getTime() + EXPIRY_WARNING_DAYS * DAY_MS)
      const rows = await db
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
      success(res, rows)
    } catch (err) { next(err) }
  },
}
