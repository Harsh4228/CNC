import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
// Read-only employee lookup (pickers on production / quality / safety screens). Adding and editing employees,
// their logins and passwords happens in HR → Employees (modules/hr/employee.controller.ts).
import { Request, Response, NextFunction } from 'express'
import { eq, asc, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { employees, shifts, users } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { redact, type RedactRules } from '@/utils/visibility'
import { employeeCols } from '../master.types'
import { listParams, role, sendPage, paginate, whereAll, searchOn } from '../master.helpers'

// ── Field visibility per role (see utils/visibility) ─────────────────────────
const employeeRules: RedactRules = { pii: ['aadharNo', 'bankAccount', 'ifsc'] }

export const employeeController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(employees, ['id', 'code', 'name', 'department', 'designation', 'shiftId', 'phone', 'email', 'dateOfJoining', 'isActive']), employees.id)
      const params = listParams(req)
      const where = tq.whereWith(whereAll([
        searchOn(params.search, employees.name, employees.code),
        params.isActive !== undefined ? eq(employees.isActive, params.isActive) : undefined,
        // Operators only: the employee signs in as an operator (tablet PIN)
        (req.query as { operators?: boolean }).operators
          ? sql`exists (select 1 from ${users} where ${users.employeeId} = ${employees.id} and ${users.role} = 'OPERATOR')`
          : undefined,
      ]))
      const result = await paginate(params, employees, where, (limit, offset) =>
        // hasLogin: Admin → New user offers only employees without a login
        db.select({ ...employeeCols, shiftName: shifts.name, hasLogin: sql<boolean>`exists (select 1 from ${users} where ${users.employeeId} = ${employees.id})` })
          .from(employees)
          .leftJoin(shifts, eq(employees.shiftId, shifts.id))
          .where(where)
          .orderBy(...tq.orderBy(asc(employees.name)))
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

}
