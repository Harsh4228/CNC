import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { and, count, desc, eq, ilike, or, sql, SQL } from 'drizzle-orm'
import crypto from 'crypto'
import { db } from '@/config/database'
import { users, employees, userSessions } from '@/db/schema'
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

const accountActor = (req: Request) => ({ userId: req.user!.userId, role: req.user!.role, ip: req.ip ?? null })

/** Admin → User Management (also reached through /auth/users). */
export const userController = {
  /** Admin → User Management (email logins, e.g. office staff). The password is initial: changed at first login. */
  /**
   * A login for an employee who has none yet — the same login HR → Employees → Create Login makes: the username is
   * the employee ID, operators get a tablet PIN, everyone else an initial password changed at first sign-in.
   * People are added in HR first; a login never exists without its employee.
   */
  createUser: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const input: CreateUserInput = req.body
      const actor = accountActor(req)
      await assertMayManageAccount(actor, undefined, input.role)
      const [emp] = await db.select({ id: employees.id, code: employees.code, isActive: employees.isActive })
        .from(employees).where(eq(employees.id, input.employeeId)).limit(1)
      if (!emp) throw new AppError('Employee not found', 404)
      if (!emp.isActive) throw new AppError('This employee is inactive — activate them in HR → Employees first', 422)
      await assertEmployeeFree(emp.id)
      const username = emp.code.trim().toUpperCase()
      const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.username, username)).limit(1)
      if (taken) throw new AppError(`Username ${username} is already used by another login`, 409)
      if (input.email) {
        const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, input.email)).limit(1)
        if (existing) throw new AppError('Email already in use', 409)
      }
      const secrets = await loginSecrets(input.role, input.password, input.tabletPin)

      const user = await db.transaction(async (tx) => {
        await assertUserSeat(tx)
        const [created] = await tx.insert(users)
          .values({
            username, email: input.email ?? null, passwordHash: secrets.passwordHash, mustChangePassword: secrets.mustChangePassword,
            role: input.role, employeeId: emp.id,
          })
          .returning(safeUserColumns)
        await linkEmployee(tx, created.id, emp.id)
        if (secrets.tabletPin) await tx.update(employees).set({ tabletPin: secrets.tabletPin }).where(eq(employees.id, emp.id))
        return created
      })

      await auditSafely({
        userId: actor.userId, action: 'USER_CREATED', entityType: 'user', entityId: user.id, ipAddress: actor.ip,
        newValues: { username, email: user.email, role: user.role, employeeId: emp.id },
      })
      success(res, user, `Login created — username ${username}`, 201)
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
      success(res, user)
    } catch (err) { next(err) }
  },

  updateUser: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const data: UpdateUserInput = req.body
      const actor = accountActor(req)
      // Guard against locking yourself out
      if (actor.userId === id && ((data.role && data.role !== actor.role) || data.isActive === false)) {
        throw new AppError('You cannot change your own role or deactivate your own account', 400)
      }
      await assertMayManageAccount(actor, id, data.role)
      if (data.employeeId) await assertEmployeeFree(data.employeeId, id)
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
        // Linking / unlinking an employee: both rows change together (the tablet signs in through employees.user_id)
        if (rows[0] && data.employeeId !== undefined) await linkEmployee(tx, id, data.employeeId ?? null)
        return rows
      })

      if (!user) throw new AppError('User not found', 404)
      // A role change needs no sign-out: the next request sees it (middleware/auth.ts) and the browser renews its token
      if (data.isActive === false) await revokeUserSessions(db, id, 'DEACTIVATED')
      else if (data.role) forgetUser(id)
      await auditSafely({
        userId: actor.userId, action: data.isActive === false ? 'USER_DEACTIVATED' : 'USER_UPDATED', entityType: 'user', entityId: id,
        ipAddress: actor.ip, oldValues: before ?? null, newValues: { ...data },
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
