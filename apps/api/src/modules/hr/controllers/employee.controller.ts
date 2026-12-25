import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
// HR → Employees: every employee with their login. Adding an employee generates the employee ID (role prefix +
// random digits, see roles.ts), which is also the login username, and sets HR's initial password — the employee
// must change it at first login. "Set new password" (forgot password) works the same way.
// Only an Admin may create, re-role, reset or deactivate Admin / HR accounts.
import { Request, Response, NextFunction } from 'express'
import { eq, and, desc, asc, sql, isNull, isNotNull } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  employees, users, shifts, machines, operations, employeeCertifications, jobCards, routingOperations,
  type Role,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { redact, type RedactRules } from '@/utils/visibility'
import { employeeCols, certCols, type CertificationInsert } from '@/modules/master/master.types'
import { listParams, role, sendPage, paginate, whereAll, searchOn, n, pct } from '@/modules/master/master.helpers'
import { setInitialPassword, loginSecrets } from '@/modules/auth/accounts'
import { revokeUserSessions, forgetUser } from '@/modules/auth/session'
import { auditInTx, auditSafely } from '@/modules/auth/audit'
import { hashPassword } from '@/utils/password'
import { employeeRoles, assertEmployeeRole, isPrivileged, generateEmployeeId } from '../roles'
import type { CreateEmployee, UpdateEmployee, CreateEmployeeLogin, CreateEmployeeFromLogin } from '../hr.validation'
import { createEmployeeWithLogin, createEmployeeForLogin, loginsWithoutEmployee } from '../employeeAccounts'
import { assertUserSeat } from '@/platform/limits'

// ── Field visibility per role (see utils/visibility) ─────────────────────────
const employeeRules: RedactRules = { pii: ['aadharNo', 'bankAccount', 'ifsc'] }

/** The employee's login, shown next to the employee (never the password). */
const loginCols = {
  userId: users.id, username: users.username, role: users.role, loginActive: users.isActive,
  mustChangePassword: users.mustChangePassword,
  // Never the PIN itself: only whether one is set
  hasTabletPin: sql<boolean>`${employees.tabletPin} is not null`,
}


const withLogin = <T extends { userId: string | null; username: string | null; role: Role | null; loginActive: boolean | null; mustChangePassword: boolean | null; hasTabletPin: boolean }>(row: T) => {
  const { userId, username, role: loginRole, loginActive, mustChangePassword, hasTabletPin, ...employee } = row
  const login = userId ? { userId, username, role: loginRole, isActive: loginActive, mustChangePassword: loginRole !== 'OPERATOR' && !!mustChangePassword, hasTabletPin } : null
  return { ...employee, login }
}

/** Only an Admin touches accounts of privileged roles (Admin, and roles that manage users / employees / roles). */
const assertMayManage = (req: Request, ...roles: (Role | null | undefined)[]) => {
  if (req.user?.role === 'ADMIN') return
  const privileged = roles.find(r => r && isPrivileged(r))
  if (privileged) throw new AppError(`Only an Admin can manage ${privileged} accounts`, 403)
}

const findEmployee = async (id: string) => {
  const [row] = await db
    .select({
      ...employeeCols,
      aadharNo: employees.aadharNo, bankAccount: employees.bankAccount, ifsc: employees.ifsc,
      shiftName: shifts.name, shiftStart: shifts.startTime, shiftEnd: shifts.endTime,
      ...loginCols,
    })
    .from(employees)
    .leftJoin(shifts, eq(employees.shiftId, shifts.id))
    .leftJoin(users, eq(users.employeeId, employees.id))
    .where(eq(employees.id, id))
    .limit(1)
  if (!row) throw new AppError('Employee not found', 404)
  const { shiftName, shiftStart, shiftEnd, ...rest } = withLogin(row)
  const employee = { ...rest, shift: shiftName ? { name: shiftName, startTime: shiftStart, endTime: shiftEnd } : null }
  return employee
}

/** The employee's login row (id + role), or a 404 / 422 when there is none. */
const findLogin = async (employeeId: string) => {
  const [emp] = await db.select({ id: employees.id }).from(employees).where(eq(employees.id, employeeId)).limit(1)
  if (!emp) throw new AppError('Employee not found', 404)
  const [login] = await db.select({ id: users.id, role: users.role }).from(users).where(eq(users.employeeId, employeeId)).limit(1)
  return login ?? null
}

export const employeeController = {
  /** Roles for the "Add Employee" dropdown (built-in + custom roles — see roles.ts). */
  roles: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await employeeRoles())
    } catch (err) { next(err) }
  },

  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(employees, ['id', 'code', 'name', 'department', 'designation', 'shiftId', 'phone', 'email', 'dateOfJoining', 'isActive']), employees.id)
      const params = listParams(req)
      const where = tq.whereWith(whereAll([
        searchOn(params.search, employees.name, employees.code, employees.phone),
        params.isActive !== undefined ? eq(employees.isActive, params.isActive) : undefined,
        // Deleted employees only when asked for (Show deleted → Restore)
        req.query.deleted === 'true' ? isNotNull(employees.deletedAt) : isNull(employees.deletedAt),
      ]))
      const result = await paginate(params, employees, where, (limit, offset) =>
        db.select({ ...employeeCols, shiftName: shifts.name, ...loginCols })
          .from(employees)
          .leftJoin(shifts, eq(employees.shiftId, shifts.id))
          .leftJoin(users, eq(users.employeeId, employees.id))
          .where(where)
          .orderBy(...tq.orderBy(asc(employees.name)))
          .limit(limit)
          .offset(offset))
      const rows = result.items.map(r => {
        const { shiftName, ...rest } = withLogin(r)
        return { ...rest, shift: shiftName ? { name: shiftName } : null }
      })
      const page = { ...result, items: rows }
      sendPage(res, redact(role(req), page, employeeRules))
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const employee = await findEmployee(req.params.id)
      success(res, redact(role(req), employee, employeeRules))
    } catch (err) { next(err) }
  },

  /** Employee + login in one transaction; the employee ID is generated from the role and is the username. */
  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { role: loginRole, password, tabletPin, ...fields } = req.body as CreateEmployee
      await assertEmployeeRole(db, loginRole)
      assertMayManage(req, loginRole)
      const secrets = await loginSecrets(loginRole, password, tabletPin)
      const { employeeId } = await db.transaction(tx => createEmployeeWithLogin(tx, fields, loginRole, secrets, { userId: req.user?.userId, ip: req.ip }))
      const employee = await findEmployee(employeeId)
      success(res, redact(role(req), employee, employeeRules), `Employee created — username ${employee.code}`, 201)
    } catch (err) { next(err) }
  },

  /** GET /hr/logins-without-employee — logins made in Admin that have no employee yet (Add Employee → From an existing login) */
  loginsWithoutEmployee: async (_req: Request, res: Response, next: NextFunction) => {
    try { success(res, await loginsWithoutEmployee(db)) } catch (err) { next(err) }
  },

  /** POST /hr/employees/from-login — the employee record of a login made in Admin; the login keeps working */
  createFromLogin: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { userId, tabletPin, ...fields } = req.body as CreateEmployeeFromLogin
      const [login] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId)).limit(1)
      if (!login) throw new AppError('Login not found', 404)
      assertMayManage(req, login.role)
      const { employeeId } = await db.transaction(tx => createEmployeeForLogin(tx, userId, fields, tabletPin, { userId: req.user?.userId, ip: req.ip }))
      const employee = await findEmployee(employeeId)
      success(res, redact(role(req), employee, employeeRules), `Employee created — ${employee.code}, linked to the existing login`, 201)
    } catch (err) { next(err) }
  },

  /** Details, and optionally the login role (the ID / username stays as issued). Deactivating also blocks the login. */
  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const { role: newRole, ...fields } = req.body as UpdateEmployee
      const login = await findLogin(id)
      if (newRole) await assertEmployeeRole(db, newRole)
      if (newRole || fields.isActive !== undefined) assertMayManage(req, login?.role, newRole)
      if (newRole && !login) throw new AppError('This employee has no login yet — create one first', 422)
      if (login && login.id === req.user?.userId && (fields.isActive === false || (newRole && newRole !== login.role))) {
        throw new AppError('You cannot change your own role or deactivate yourself', 400)
      }

      await db.transaction(async (tx) => {
        if (Object.keys(fields).length) await tx.update(employees).set(fields).where(eq(employees.id, id))
        if (login && (newRole || fields.isActive !== undefined)) {
          await tx.update(users)
            .set({ ...(newRole && { role: newRole }), ...(fields.isActive !== undefined && { isActive: fields.isActive }), updatedAt: new Date() })
            .where(eq(users.id, login.id))
          if (fields.isActive === false) await revokeUserSessions(tx, login.id, 'DEACTIVATED')
        }
        // Which fields changed (not their values — some are personal data); login role / active state in full
        await auditInTx(tx, {
          userId: req.user?.userId, action: fields.isActive === false ? 'EMPLOYEE_DEACTIVATED' : 'EMPLOYEE_UPDATED',
          entityType: 'employee', entityId: id, ipAddress: req.ip,
          oldValues: login && (newRole || fields.isActive !== undefined) ? { role: login.role } : null,
          newValues: { fields: Object.keys(fields), ...(newRole && { role: newRole }), ...(fields.isActive !== undefined && { isActive: fields.isActive }) },
        })
      })
      // A new role reaches the employee's open sessions on their next request (no sign-out). After a deactivation
      // the cached session checks are dropped again now that it is committed: a request in between could have
      // re-cached the session as live
      if (login && (newRole || fields.isActive === false)) forgetUser(login.id)
      const employee = await findEmployee(id)
      success(res, redact(role(req), employee, employeeRules), 'Employee updated')
    } catch (err) { next(err) }
  },

  /** Deactivates the employee and their login (sessions end). */
  deactivate: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const login = await findLogin(req.params.id)
      assertMayManage(req, login?.role)
      if (login && login.id === req.user?.userId) throw new AppError('You cannot deactivate yourself', 400)
      await db.transaction(async (tx) => {
        await tx.update(employees).set({ isActive: false }).where(eq(employees.id, req.params.id))
        if (login) {
          await tx.update(users).set({ isActive: false, updatedAt: new Date() }).where(eq(users.id, login.id))
          await revokeUserSessions(tx, login.id, 'DEACTIVATED')
        }
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'EMPLOYEE_DEACTIVATED', entityType: 'employee', entityId: req.params.id, ipAddress: req.ip,
          newValues: { isActive: false, loginUserId: login?.id ?? null },
        })
      })
      // Committed now: drop session checks a request may have re-cached as live in between
      if (login) forgetUser(login.id)
      success(res, null, 'Employee deactivated')
    } catch (err) { next(err) }
  },

  /** POST /hr/employees/:id/delete — soft delete: inactive, login blocked and signed out, hidden; history kept */
  softDelete: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const login = await findLogin(req.params.id)
      assertMayManage(req, login?.role)
      if (login && login.id === req.user?.userId) throw new AppError('You cannot delete yourself', 400)
      const [emp] = await db.select({ name: employees.name, deletedAt: employees.deletedAt }).from(employees).where(eq(employees.id, req.params.id)).limit(1)
      if (!emp) throw new AppError('Employee not found', 404)
      if (emp.deletedAt) throw new AppError(`${emp.name} is already deleted`, 409)
      await db.transaction(async (tx) => {
        await tx.update(employees).set({ isActive: false, deletedAt: new Date(), deletedBy: req.user?.userId ?? null }).where(eq(employees.id, req.params.id))
        if (login) {
          await tx.update(users).set({ isActive: false, updatedAt: new Date() }).where(eq(users.id, login.id))
          await revokeUserSessions(tx, login.id, 'DEACTIVATED')
        }
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'EMPLOYEE_DELETED', entityType: 'employee', entityId: req.params.id, ipAddress: req.ip,
          newValues: { deleted: true, isActive: false, loginUserId: login?.id ?? null },
        })
      })
      if (login) forgetUser(login.id)
      success(res, null, `${emp.name} deleted — find them under Show deleted to restore`)
    } catch (err) { next(err) }
  },

  /** POST /hr/employees/:id/restore — back in the lists and active; their login stays blocked until HR sets a new password */
  restore: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [emp] = await db.select({ name: employees.name, deletedAt: employees.deletedAt }).from(employees).where(eq(employees.id, req.params.id)).limit(1)
      if (!emp) throw new AppError('Employee not found', 404)
      if (!emp.deletedAt) throw new AppError(`${emp.name} is not deleted`, 409)
      await db.transaction(async (tx) => {
        await tx.update(employees).set({ isActive: true, deletedAt: null, deletedBy: null }).where(eq(employees.id, req.params.id))
        await auditInTx(tx, { userId: req.user?.userId, action: 'EMPLOYEE_RESTORED', entityType: 'employee', entityId: req.params.id, ipAddress: req.ip, newValues: { deleted: false, isActive: true } })
      })
      success(res, null, `${emp.name} restored`)
    } catch (err) { next(err) }
  },

  /**
   * Login for an employee that has none (e.g. added before logins were issued here): username = the employee's
   * code, with HR's initial password.
   */
  createLogin: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { role: loginRole, password, tabletPin } = req.body as CreateEmployeeLogin
      await assertEmployeeRole(db, loginRole)
      assertMayManage(req, loginRole)
      const existing = await findLogin(req.params.id)
      if (existing) throw new AppError('This employee already has a login — use "Set new password"', 409)
      const [emp] = await db.select({ code: employees.code }).from(employees).where(eq(employees.id, req.params.id)).limit(1)
      const username = emp.code.trim().toUpperCase()
      const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.username, username)).limit(1)
      if (taken) throw new AppError(`Username ${username} is already used by another login`, 409)
      const secrets = await loginSecrets(loginRole, password, tabletPin)
      await db.transaction(async (tx) => {
        await assertUserSeat(tx)
        const [user] = await tx.insert(users)
          .values({ username, passwordHash: secrets.passwordHash, mustChangePassword: secrets.mustChangePassword, role: loginRole, employeeId: req.params.id })
          .returning({ id: users.id })
        await tx.update(employees).set({ userId: user.id, ...(secrets.tabletPin ? { tabletPin: secrets.tabletPin } : {}) }).where(eq(employees.id, req.params.id))
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'EMPLOYEE_LOGIN_CREATED', entityType: 'employee', entityId: req.params.id, ipAddress: req.ip,
          newValues: { username, role: loginRole, loginUserId: user.id },
        })
      })
      const employee = await findEmployee(req.params.id)
      success(res, redact(role(req), employee, employeeRules), `Login created — username ${username}`, 201)
    } catch (err) { next(err) }
  },

  /** Forgot password: HR sets a new initial password; the employee must change it at next login. */
  setPassword: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const login = await findLogin(req.params.id)
      if (!login) throw new AppError('This employee has no login yet — create one first', 422)
      assertMayManage(req, login.role)
      if (login.role === 'OPERATOR') throw new AppError('Operators sign in on the tablet with a PIN, not a password: set a new tablet PIN instead', 422)
      await setInitialPassword(db, login.id, req.body.password)
      // Never the password itself
      await auditSafely({
        userId: req.user?.userId, action: 'EMPLOYEE_PASSWORD_SET', entityType: 'employee', entityId: req.params.id, ipAddress: req.ip,
        newValues: { loginUserId: login.id, mustChangePassword: true },
      })
      success(res, null, 'New password set — the employee must change it at next login')
    } catch (err) { next(err) }
  },

  /** The operator's tablet PIN: stored hashed; null removes it. */
  setTabletPin: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { pin } = req.body as { pin: string | null }
      const [row] = await db.update(employees).set({ tabletPin: pin === null ? null : await hashPassword(pin) })
        .where(eq(employees.id, req.params.id)).returning({ id: employees.id })
      if (!row) throw new AppError('Employee not found', 404)
      await auditSafely({
        userId: req.user?.userId, action: pin === null ? 'EMPLOYEE_TABLET_PIN_REMOVED' : 'EMPLOYEE_TABLET_PIN_SET',
        entityType: 'employee', entityId: req.params.id, ipAddress: req.ip,
      })
      success(res, null, pin === null ? 'Tablet PIN removed' : 'Tablet PIN set')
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
