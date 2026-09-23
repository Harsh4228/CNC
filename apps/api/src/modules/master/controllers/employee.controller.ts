import { Request, Response, NextFunction } from 'express'
import { eq, and, desc, asc } from 'drizzle-orm'
import { db } from '@/config/database'
import { employees, shifts, machines, operations, employeeCertifications, jobCards, routingOperations } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { redact, type RedactRules } from '@/utils/visibility'
import { employeeCols, certCols, type EmployeeInsert, type CertificationInsert } from '../master.types'
import { listParams, role, sendPage, paginate, whereAll, searchOn, n, pct } from '../master.helpers'

// ── Field visibility per role (see utils/visibility) ─────────────────────────
const employeeRules: RedactRules = { pii: ['aadharNo', 'bankAccount', 'ifsc'] }

export const employeeController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const params = listParams(req)
      const where = whereAll([
        searchOn(params.search, employees.name, employees.code),
        params.isActive !== undefined ? eq(employees.isActive, params.isActive) : undefined,
      ])
      const result = await paginate(params, employees, where, (limit, offset) =>
        db.select({ ...employeeCols, shiftName: shifts.name })
          .from(employees)
          .leftJoin(shifts, eq(employees.shiftId, shifts.id))
          .where(where)
          .orderBy(asc(employees.name))
          .limit(limit)
          .offset(offset))
      const rows = result.items.map(({ shiftName, ...r }) => ({ ...r, shift: shiftName ? { name: shiftName } : null }))
      const page = { ...result, items: rows }
      sendPage(res, redact(role(req), page, employeeRules))
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [emp] = await db
        .select({
          ...employeeCols,
          aadharNo: employees.aadharNo,
          shiftName: shifts.name, shiftStart: shifts.startTime, shiftEnd: shifts.endTime,
        })
        .from(employees)
        .leftJoin(shifts, eq(employees.shiftId, shifts.id))
        .where(eq(employees.id, req.params.id))
        .limit(1)
      if (!emp) throw new AppError('Employee not found', 404)
      const { shiftName, shiftStart, shiftEnd, ...rest } = emp
      const employee = { ...rest, shift: shiftName ? { name: shiftName, startTime: shiftStart, endTime: shiftEnd } : null }
      success(res, redact(role(req), employee, employeeRules))
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as EmployeeInsert
      const [emp] = await db.insert(employees).values(data).returning(employeeCols)
      success(res, redact(role(req), emp, employeeRules), 'Employee created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as Partial<EmployeeInsert>
      if (!Object.keys(data).length) throw new AppError('Nothing to update', 422)
      const [emp] = await db.update(employees).set(data).where(eq(employees.id, req.params.id)).returning(employeeCols)
      if (!emp) throw new AppError('Employee not found', 404)
      success(res, redact(role(req), emp, employeeRules), 'Employee updated')
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [emp] = await db
        .update(employees)
        .set({ isActive: false })
        .where(eq(employees.id, req.params.id))
        .returning({ id: employees.id })
      if (!emp) throw new AppError('Employee not found', 404)
      success(res, null, 'Employee deactivated')
    } catch (err) { next(err) }
  },

  getCertifications: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db
        .select({ ...certCols, machineName: machines.name, operationName: operations.name })
        .from(employeeCertifications)
        .leftJoin(machines, eq(employeeCertifications.machineId, machines.id))
        .leftJoin(operations, eq(employeeCertifications.operationId, operations.id))
        .where(eq(employeeCertifications.employeeId, req.params.id))
        .orderBy(desc(employeeCertifications.certifiedAt))
      const certifications = rows.map(({ machineName, operationName, ...c }) => ({
        ...c,
        machine: machineName ? { name: machineName } : null,
        operation: operationName ? { name: operationName } : null,
      }))
      success(res, certifications)
    } catch (err) { next(err) }
  },

  createCertification: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data: CertificationInsert = { ...req.body, employeeId: req.params.id }
      const [emp] = await db.select({ id: employees.id }).from(employees).where(eq(employees.id, data.employeeId)).limit(1)
      if (!emp) throw new AppError('Employee not found', 404)
      if (data.machineId) {
        const [m] = await db.select({ id: machines.id }).from(machines).where(eq(machines.id, data.machineId)).limit(1)
        if (!m) throw new AppError('Machine not found', 404)
      }
      if (data.operationId) {
        const [op] = await db.select({ id: operations.id }).from(operations).where(eq(operations.id, data.operationId)).limit(1)
        if (!op) throw new AppError('Operation not found', 404)
      }
      const [cert] = await db.insert(employeeCertifications).values(data).returning(certCols)
      success(res, cert, 'Certification added', 201)
    } catch (err) { next(err) }
  },

  removeCertification: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [cert] = await db
        .delete(employeeCertifications)
        .where(and(eq(employeeCertifications.id, req.params.certId), eq(employeeCertifications.employeeId, req.params.id)))
        .returning({ id: employeeCertifications.id })
      if (!cert) throw new AppError('Certification not found', 404)
      success(res, null, 'Certification deleted')
    } catch (err) { next(err) }
  },

  /**
   * Operator productivity: per job card the standard time (routing setup + cycle × pieces),
   * actual time (start → complete) and efficiency, plus totals.
   */
  getProductivity: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db
        .select({
          id: jobCards.id, jcNo: jobCards.jcNo, status: jobCards.status,
          goodQty: jobCards.goodQty, rejectQty: jobCards.rejectQty,
          startedAt: jobCards.startedAt, completedAt: jobCards.completedAt,
          setupTimeMin: routingOperations.setupTimeMin, cycleTimeMin: routingOperations.cycleTimeMin,
        })
        .from(jobCards)
        .leftJoin(routingOperations, eq(jobCards.routingOperationId, routingOperations.id))
        .where(eq(jobCards.operatorId, req.params.id))
        .orderBy(desc(jobCards.createdAt))
        .limit(100)

      const jcs = rows.map(({ setupTimeMin, cycleTimeMin, startedAt, completedAt, ...r }) => {
        const pieces = n(r.goodQty) + n(r.rejectQty)
        const standardTimeMin = cycleTimeMin != null ? Math.round((n(setupTimeMin) + n(cycleTimeMin) * pieces) * 10) / 10 : null
        const actualTimeMin = startedAt && completedAt ? Math.round((completedAt.getTime() - startedAt.getTime()) / 60_000) : null
        return {
          ...r,
          workDate: completedAt ?? startedAt,
          standardTimeMin,
          actualTimeMin,
          efficiencyPct: standardTimeMin != null && actualTimeMin ? pct(standardTimeMin, actualTimeMin) : null,
        }
      })

      const totalGood = jcs.reduce((s, j) => s + n(j.goodQty), 0)
      const totalReject = jcs.reduce((s, j) => s + n(j.rejectQty), 0)
      const qualityRate = pct(totalGood, totalGood + totalReject)
      const productivity = {
        jobCards: jcs,
        summary: {
          total: jcs.length,
          completed: jcs.filter(j => j.status === 'COMPLETED').length,
          totalGood,
          totalReject,
          qualityRate,
          rejectionRate: qualityRate === null ? null : Math.round((100 - qualityRate) * 10) / 10,
        },
      }
      success(res, productivity)
    } catch (err) { next(err) }
  },
}
