// Account logic shared by the auth and user-management handlers (controllers/) and by other modules
// (app.ts login rate limiter, HR employee logins).
import crypto from 'crypto'
import { and, eq, ne } from 'drizzle-orm'
import { db } from '@/config/database'
import { users, employees } from '@/db/schema'
import { hashPassword } from '@/utils/password'
import { generateAccessToken, tokenExpiresAt } from '@/utils/jwt'
import { AppError } from '@/middleware/errorHandler'
import type { Db } from '@/modules/engineering/drawingLinks'
import { isPrivilegedRole, roleExists, permissionsOf, ADMIN_ROLE } from '@/modules/access/rolePermissions'
import { passwordChangeDue, revokeUserSessions } from './session'
import { companyInfo } from '@/platform/context'

/**
 * The form a login is looked up in: employee IDs case-insensitively (upper case), emails in lower case.
 * The login rate limiter (app.ts) keys on the same value, so every spelling that reaches one account shares a limit.
 */
export const loginLookupKey = (login: string) => {
  const l = login.trim()
  return l.includes('@') ? l.toLowerCase() : l.toUpperCase()
}

/** Columns safe to send to the browser — never passwordHash. */
export const safeUserColumns = {
  id: users.id,
  username: users.username,
  email: users.email,
  role: users.role,
  employeeId: users.employeeId,
  isActive: users.isActive,
  mustChangePassword: users.mustChangePassword,
  photoUrl: users.photoUrl,
  /** When two-step sign-in was switched on (null = off) — never the secret itself */
  mfaEnabledAt: users.mfaEnabledAt,
  createdAt: users.createdAt,
}

type TokenUser = { id: string; email: string | null; username: string | null; role: string; mustChangePassword: boolean }

/** Access token for a session; its expiry goes along so the browser renews it ahead of time. */
export const accessFor = (u: TokenUser, sessionId: string) => {
  const accessToken = generateAccessToken({
    userId: u.id, email: u.email, username: u.username, role: u.role, mustChangePassword: passwordChangeDue(u.role, u.mustChangePassword), sid: sessionId,
  })
  const expiresAt = tokenExpiresAt(accessToken)
  // Seconds left as well: the browser schedules renewal from it, so a wrong PC clock cannot confuse it
  return { accessToken, accessExpiresAt: new Date(expiresAt).toISOString(), accessExpiresIn: Math.round((expiresAt - Date.now()) / 1000) }
}

/** Sets a password someone else chose (initial / reset): must be changed at next login; every session ends. */
export const setInitialPassword = async (tx: Db, userId: string, password: string) => {
  const passwordHash = await hashPassword(password)
  const [user] = await tx.update(users)
    .set({ passwordHash, mustChangePassword: true, updatedAt: new Date() })
    .where(eq(users.id, userId))
    .returning({ id: users.id })
  if (!user) throw new AppError('User not found', 404)
  await revokeUserSessions(tx, userId, 'PASSWORD_RESET')
  return user
}

/**
 * What a new login stores. An operator never uses a password (they sign in on the tablet with a PIN), so a random
 * one nobody knows is kept and there is nothing to change; everyone else gets an initial password to change.
 */
export const loginSecrets = async (loginRole: string, password?: string, tabletPin?: string) => loginRole === 'OPERATOR'
  ? {
      passwordHash: await hashPassword(crypto.randomBytes(24).toString('base64url')),
      mustChangePassword: false,
      tabletPin: await hashPassword(tabletPin!),
    }
  : { passwordHash: await hashPassword(password!), mustChangePassword: true, tabletPin: undefined }

/**
 * The login ↔ employee link is kept on both rows (users.employee_id and employees.user_id — the tablet signs in
 * through the second). Every place that links or unlinks a login calls this, so the two never disagree.
 */
export const linkEmployee = async (tx: Db, userId: string, employeeId: string | null) => {
  await tx.update(employees).set({ userId: null })
    .where(and(eq(employees.userId, userId), employeeId ? ne(employees.id, employeeId) : undefined))
  if (employeeId) await tx.update(employees).set({ userId }).where(eq(employees.id, employeeId))
}

/** Who is managing accounts (Admin → Users) */
export interface AccountActor { userId: string; role: string; ip?: string | null }

/** One login per employee: actions are booked to the employee behind the login. */
export const assertEmployeeFree = async (employeeId: string | null | undefined, exceptUserId?: string) => {
  if (!employeeId) return
  const [other] = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.employeeId, employeeId), exceptUserId ? ne(users.id, exceptUserId) : undefined))
    .limit(1)
  if (other) throw new AppError('This employee already has another login — link a different employee', 409)
}

/**
 * Only an Admin may hand out a privileged role (one that can manage users / employees / roles) or touch the
 * account of someone who has one — otherwise a user manager could make themselves Admin.
 */
export const assertMayManageAccount = async (actor: AccountActor, targetUserId?: string, newRole?: string) => {
  if (newRole && !(await roleExists(newRole))) throw new AppError(`Unknown role ${newRole}`, 422)
  if (actor.role === ADMIN_ROLE) return
  if (newRole && isPrivilegedRole(newRole)) throw new AppError(`Only an Admin can give the ${newRole} role`, 403)
  if (targetUserId) {
    const [target] = await db.select({ role: users.role }).from(users).where(eq(users.id, targetUserId)).limit(1)
    if (target && isPrivilegedRole(target.role)) throw new AppError(`Only an Admin can manage ${target.role} accounts`, 403)
  }
}

export const findUserById = async (id: string) => {
  const [user] = await db
    .select({ ...safeUserColumns, name: employees.name })
    .from(users)
    .leftJoin(employees, eq(users.employeeId, employees.id))
    .where(eq(users.id, id))
    .limit(1)
  // What the role may do — the web app shows menus and buttons from it
  return user ? { ...user, mustChangePassword: passwordChangeDue(user.role, user.mustChangePassword), permissions: permissionsOf(user.role), company: companyInfo() } : undefined
}
