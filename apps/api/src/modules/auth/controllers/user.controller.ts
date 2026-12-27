import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { and, count, desc, eq, ilike, or, sql, SQL } from 'drizzle-orm'
import crypto from 'crypto'
import { db } from '@/config/database'
import { users, employees, userSessions, shifts } from '@/db/schema'
import { employeeCols } from '@/modules/master/master.types'
import { createEmployeeWithLogin, createEmployeeForLogin, changeEmployeeCode, syncLoginEmail } from '@/modules/hr/employeeAccounts'
import { hasPermission } from '@/modules/access/rolePermissions'
import { redact } from '@/utils/visibility'
import { assertEmployeeRole, generateEmployeeId, employeeIdProblem } from '@/modules/hr/roles'
import { hashPassword, readableTempPassword } from '@/utils/password'
import { success, paginated } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import { forgetUser, revokeUserSessions } from '../session'
import { auditSafely } from '../audit'
import {
  safeUserColumns, setInitialPassword, assertEmployeeFree, assertMayManageAccount, findUserById, linkEmployee, loginSecrets,
} from '../accounts'
import type { CreateUserInput, UpdateUserInput, ListUsersParams } from '../auth.types'
import { assertUserSeat } from '@/platform/limits'

/** The user's latest sign-in (web or tablet); the outer row written out in full so it cannot bind to the subquery's table */
const lastLoginAt = sql<string | null>`(select max(${userSessions.createdAt}) from ${userSessions} where ${userSessions.userId} = "users"."id")`

/** Aadhaar, bank account and IFSC are personal data: only a role with hr.pii may set them, here as in HR → Employees */
const assertMayEditPrivate = (actor: { role?: string }, details: object) => {
  const d = details as Record<string, unknown>
  if (['aadharNo', 'bankAccount', 'ifsc'].some(k => d[k] !== undefined && d[k] !== null) && !hasPermission(actor.role, 'hr.pii')) {
    throw new AppError('Aadhaar, bank account and IFSC can be changed only by someone who may see personal data (HR)', 403)
  }
}

const accountActor = (req: Request) => ({ userId: req.user!.userId, role: req.user!.role, ip: req.ip ?? null })

/** Admin → User Management (also reached through /auth/users). */
export const userController = {
  /** Is a typed employee ID / username valid and free? (live check on the new-user form) */
  checkCode: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const code = String(req.query.code ?? '').trim().toUpperCase()
      const problem = await employeeIdProblem(db, code, req.query.employeeId ? String(req.query.employeeId) : undefined)
      success(res, { available: !problem, message: problem })
    } catch (err) { next(err) }
  },

  /** The employee ID / username the next new person of this role would get (shown on the new-user form) */
  nextCode: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const role = String(req.query.role ?? '')
      await assertMayManageAccount(accountActor(req), undefined, role)
      await assertEmployeeRole(db, role)
      success(res, { code: await generateEmployeeId(db, role) })
    } catch (err) { next(err) }
  },

  /** Admin → User Management (email logins, e.g. office staff). The password is initial: changed at first login. */
  /**
   * A login for an employee HR already added who has none yet, or for a new person (their employee record is made
   * with the login — the same as HR → Add Employee). The username is the employee ID; operators get a tablet PIN,
   * everyone else an initial password changed at first sign-in. A login never exists without its employee.
   */
  createUser: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const input: CreateUserInput = req.body
      const actor = accountActor(req)
      await assertMayManageAccount(actor, undefined, input.role)
      if (input.email) {
        const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, input.email)).limit(1)
        if (existing) throw new AppError('Email already in use', 409)
      }
      const secrets = await loginSecrets(input.role, input.password, input.tabletPin)

      // The person and the login together (the same as HR → Add Employee)
      assertMayEditPrivate(actor, input.newEmployee)
      await assertEmployeeRole(db, input.role)
      const created = await db.transaction(async (tx) => {
        const r = await createEmployeeWithLogin(tx, input.newEmployee, input.role, secrets, { userId: actor.userId, ip: actor.ip }, input.employeeCode)
        if (input.email) await tx.update(users).set({ email: input.email }).where(eq(users.id, r.userId))
        return r
      })
      const user = await findUserById(created.userId)
      success(res, user, `Employee and login created — username ${created.code}`, 201)
    } catch (err) { next(err) }
  },

  listUsers: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, { ...tableColumns(users, ['id', 'email', 'username', 'role', 'isActive', 'createdAt', 'employeeId', 'mustChangePassword']), name: employees.name, employeeCode: employees.code }, users.id)
      const params = req.query as unknown as ListUsersParams
      const page = params.page ?? 1
      const pageSize = params.pageSize ?? 20

      const conditions: SQL[] = []
      if (params.search) {
        const term = `%${params.search}%`
        const cond = or(ilike(users.email, term), ilike(users.username, term), ilike(employees.name, term))
        if (cond) conditions.push(cond)
      }
      if (params.role) conditions.push(eq(users.role, params.role))
      if (params.isActive !== undefined) conditions.push(eq(users.isActive, params.isActive))
      const where = tq.whereWith(conditions.length ? and(...conditions) : undefined)

      const [items, [{ total }]] = await Promise.all([
        db
          .select({ ...safeUserColumns, name: employees.name, employeeCode: employees.code, lastLoginAt, hasTabletPin: sql<boolean>`${employees.tabletPin} is not null` })
          .from(users)
          .leftJoin(employees, eq(users.employeeId, employees.id))
          .where(where)
          .orderBy(...tq.orderBy(desc(users.createdAt)))
          .limit(pageSize)
          .offset((page - 1) * pageSize),
        db
          .select({ total: count() })
          .from(users)
          .leftJoin(employees, eq(users.employeeId, employees.id))
          .where(where),
      ])

      const result = { items, total: Number(total), page, pageSize }
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  getUser: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await findUserById(req.params.id)
      if (!user) throw new AppError('User not found', 404)
      // The person behind the login, in full (Admin → User Management → Edit shows and edits it)
      const [employee] = user.employeeId
        ? await db.select({ ...employeeCols, aadharNo: employees.aadharNo, bankAccount: employees.bankAccount, ifsc: employees.ifsc, shiftName: shifts.name }).from(employees)
          .leftJoin(shifts, eq(employees.shiftId, shifts.id)).where(eq(employees.id, user.employeeId)).limit(1)
        : []
      success(res, { ...user, employee: employee ? redact(req.user?.role, employee, { pii: ['aadharNo', 'bankAccount', 'ifsc'] }) : null })
    } catch (err) { next(err) }
  },

  updateUser: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const { employee: employeeDetails, ...data }: UpdateUserInput = req.body
      const actor = accountActor(req)
      // Guard against locking yourself out
      if (actor.userId === id && ((data.role && data.role !== actor.role) || data.isActive === false)) {
        throw new AppError('You cannot change your own role or deactivate your own account', 400)
      }
      await assertMayManageAccount(actor, id, data.role)
      if (employeeDetails) assertMayEditPrivate(actor, employeeDetails)
      const [before] = await db.select({ role: users.role, employeeId: users.employeeId, isActive: users.isActive })
        .from(users).where(eq(users.id, id)).limit(1)
      // Re-activating a login takes a place of the plan's user limit
      if (data.isActive === true && before && !before.isActive) await assertUserSeat(db)

      const [user] = await db.transaction(async (tx) => {
        const rows = await tx
          .update(users)
          .set({ ...data, updatedAt: new Date() })
          .where(eq(users.id, id))
          .returning(safeUserColumns)
        // The person's details — every field HR → Employees has
        if (rows[0] && employeeDetails && Object.keys(employeeDetails).length) {
          const empId = before?.employeeId
          if (!empId) {
            // An older login made without a person: Save completes it (name and mobile are needed)
            const { name, phone, ...rest } = employeeDetails
            if (!name || !phone) throw new AppError('This login has no person yet: enter the name and mobile number', 422)
            await createEmployeeForLogin(tx, id, { ...rest, name, phone }, undefined, { userId: actor.userId, ip: actor.ip })
          } else {
            const { dateOfJoining, code, ...details } = employeeDetails
            if (code) await changeEmployeeCode(tx, empId, code, { userId: actor.userId, ip: actor.ip })
            await tx.update(employees).set({
              ...details,
              ...(dateOfJoining !== undefined ? { dateOfJoining: dateOfJoining ? new Date(dateOfJoining) : null } : {}),
            }).where(eq(employees.id, empId))
          }
        }
        if (rows[0] && employeeDetails) await syncLoginEmail(tx, id, employeeDetails.email)
        return rows
      })

      if (!user) throw new AppError('User not found', 404)
      // A role change needs no sign-out: the next request sees it (middleware/auth.ts) and the browser renews its token
      if (data.isActive === false) await revokeUserSessions(db, id, 'DEACTIVATED')
      else if (data.role) forgetUser(id)
      await auditSafely({
        userId: actor.userId, action: data.isActive === false ? 'USER_DEACTIVATED' : 'USER_UPDATED', entityType: 'user', entityId: id,
        ipAddress: actor.ip, oldValues: before ?? null, newValues: { ...data, ...(employeeDetails ? { employeeFieldsChanged: Object.keys(employeeDetails) } : {}) },
      })
      success(res, user, 'User updated')
    } catch (err) { next(err) }
  },

  deactivateUser: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const actor = accountActor(req)
      if (actor.userId === id) throw new AppError('You cannot deactivate your own account', 400)
      await assertMayManageAccount(actor, id)
      const [user] = await db
        .update(users)
        .set({ isActive: false, updatedAt: new Date() })
        .where(eq(users.id, id))
        .returning({ id: users.id })
      if (!user) throw new AppError('User not found', 404)
      await revokeUserSessions(db, id, 'DEACTIVATED')
      await auditSafely({ userId: actor.userId, action: 'USER_DEACTIVATED', entityType: 'user', entityId: id, ipAddress: actor.ip, newValues: { isActive: false } })
      success(res, user, 'User deactivated')
    } catch (err) { next(err) }
  },

  /** Sets a random temporary password (changed at next login) and returns it once so the admin can hand it over. */
  resetPassword: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const actor = accountActor(req)
      await assertMayManageAccount(actor, id)
      const [target] = await db.select({ role: users.role }).from(users).where(eq(users.id, id)).limit(1)
      if (target?.role === 'OPERATOR') throw new AppError('Operators sign in on the tablet with a PIN, not a password: set a new tablet PIN instead', 422)
      const tempPassword = readableTempPassword()
      const user = await setInitialPassword(db, id, tempPassword)
      // Never the password itself
      await auditSafely({ userId: actor.userId, action: 'PASSWORD_RESET', entityType: 'user', entityId: id, ipAddress: actor.ip, newValues: { mustChangePassword: true } })
      const result = { id: user.id, tempPassword }
      success(res, result, 'Password reset — share the temporary password with the user')
    } catch (err) { next(err) }
  },
}
