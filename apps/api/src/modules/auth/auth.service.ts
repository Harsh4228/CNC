import { and, count, desc, eq, ilike, ne, or, SQL } from 'drizzle-orm'
import crypto from 'crypto'
import { db } from '@/config/database'
import { users, employees, type Role } from '@/db/schema'
import { hashPassword, comparePassword } from '@/utils/password'
import { generateAccessToken, tokenExpiresAt } from '@/utils/jwt'
import { AppError } from '@/middleware/errorHandler'
import type { Db } from '@/modules/engineering/drawingLinks'
import { isPrivilegedRole, roleExists, permissionsOf, ADMIN_ROLE } from '@/modules/access/access.service'
import {
  createSession, rotateSession, forgetUser, revokeByToken, revokeSession, revokeUserSessions, listUserSessions, sessionInfo,
  type NewSessionContext,
} from './session.service'
import { auditSafely } from './audit'

/**
 * The form a login is looked up in: employee IDs case-insensitively (upper case), emails in lower case.
 * The login rate limiter (app.ts) keys on the same value, so every spelling that reaches one account shares a limit.
 */
export const loginLookupKey = (login: string) => {
  const l = login.trim()
  return l.includes('@') ? l.toLowerCase() : l.toUpperCase()
}

// Compared against when the username does not exist, so an unknown username takes as long as a wrong password
// (the answer time does not tell which usernames exist). Hash of a random value nobody knows.
const DUMMY_HASH = '$2a$12$XD.vMCyATUywp8hsEz9wnunTJhRpWEJ5hiDMpiw5dp7Gu/Jgt94Du'

export interface LoginInput {
  /** Username (employee ID) or email */
  login: string
  password: string
  /** Shop-floor PC / tablet several people use: short idle timeout */
  sharedDevice?: boolean
}

export interface CreateUserInput {
  email: string
  password: string
  role: Role
  employeeId?: string | null
}

export interface UpdateUserInput {
  role?: Role
  employeeId?: string | null
  isActive?: boolean
}

export interface ListUsersParams {
  page?: number
  pageSize?: number
  search?: string
  role?: Role
  isActive?: boolean
}

/** Columns safe to send to the browser — never passwordHash. */
const safeUserColumns = {
  id: users.id,
  username: users.username,
  email: users.email,
  role: users.role,
  employeeId: users.employeeId,
  isActive: users.isActive,
  mustChangePassword: users.mustChangePassword,
  createdAt: users.createdAt,
}

type TokenUser = { id: string; email: string | null; username: string | null; role: string; mustChangePassword: boolean }

/** Access token for a session; its expiry goes along so the browser renews it ahead of time. */
const accessFor = (u: TokenUser, sessionId: string) => {
  const accessToken = generateAccessToken({
    userId: u.id, email: u.email, username: u.username, role: u.role, mustChangePassword: u.mustChangePassword, sid: sessionId,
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

/** Who is managing accounts (Admin → Users) */
export interface AccountActor { userId: string; role: string; ip?: string | null }

/** One login per employee: actions are booked to the employee behind the login. */
const assertEmployeeFree = async (employeeId: string | null | undefined, exceptUserId?: string) => {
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
const assertMayManageAccount = async (actor: AccountActor, targetUserId?: string, newRole?: string) => {
  if (newRole && !(await roleExists(newRole))) throw new AppError(`Unknown role ${newRole}`, 422)
  if (actor.role === ADMIN_ROLE) return
  if (newRole && isPrivilegedRole(newRole)) throw new AppError(`Only an Admin can give the ${newRole} role`, 403)
  if (targetUserId) {
    const [target] = await db.select({ role: users.role }).from(users).where(eq(users.id, targetUserId)).limit(1)
    if (target && isPrivilegedRole(target.role)) throw new AppError(`Only an Admin can manage ${target.role} accounts`, 403)
  }
}

const findUserById = async (id: string) => {
  const [user] = await db
    .select({ ...safeUserColumns, name: employees.name })
    .from(users)
    .leftJoin(employees, eq(users.employeeId, employees.id))
    .where(eq(users.id, id))
    .limit(1)
  // What the role may do — the web app shows menus and buttons from it
  return user ? { ...user, permissions: permissionsOf(user.role) } : undefined
}

export const authService = {
  /**
   * Staff sign in with their username (employee ID, case-insensitive); an "@" means an email login.
   * Starts a new session; the session this browser had before (previous cookie) ends — also when another
   * person signs in on a shared device.
   */
  login: async (input: LoginInput, ctx: Omit<NewSessionContext, 'sharedDevice'> & { previousRefreshToken?: string | null }) => {
    const login = loginLookupKey(input.login)
    const byEmail = login.includes('@')
    const [user] = await db
      .select({
        id: users.id,
        username: users.username,
        email: users.email,
        role: users.role,
        employeeId: users.employeeId,
        isActive: users.isActive,
        mustChangePassword: users.mustChangePassword,
        passwordHash: users.passwordHash,
        name: employees.name,
      })
      .from(users)
      .leftJoin(employees, eq(users.employeeId, employees.id))
      .where(byEmail ? eq(users.email, login) : eq(users.username, login))
      .limit(1)

    // The password is checked first (also for unknown usernames, against a dummy hash): "deactivated" is only
    // told to someone who knows the password, and the timing does not reveal which usernames exist
    const valid = await comparePassword(input.password, user?.passwordHash ?? DUMMY_HASH)
    const failed = (reason: string, message: string) => auditSafely({
      userId: user?.id ?? null, action: 'LOGIN_FAILED', entityType: 'user', entityId: user?.id ?? null, ipAddress: ctx.ip,
      newValues: { login: input.login.trim().slice(0, 100), reason },
    }).then(() => { throw new AppError(message, 401) })
    if (!user) return failed('UNKNOWN_USER', 'Invalid username or password')
    if (!valid) return failed('WRONG_PASSWORD', 'Invalid username or password')
    if (!user.isActive) return failed('DEACTIVATED', 'Account is deactivated')

    await revokeByToken(ctx.previousRefreshToken, 'REPLACED')
    const { session, refreshToken } = await createSession(user.id, { ...ctx, sharedDevice: !!input.sharedDevice })
    await auditSafely({
      userId: user.id, action: 'LOGIN', entityType: 'user', entityId: user.id, ipAddress: ctx.ip,
      newValues: { sessionId: session.id, sharedDevice: !!input.sharedDevice },
    })
    // Everything but the hash goes to the browser (isActive included — the Profile shows it)
    const { passwordHash: _hash, ...profile } = user
    return {
      ...accessFor(user, session.id), refreshToken, session: sessionInfo(session),
      user: { ...profile, permissions: permissionsOf(user.role) },
    }
  },

  /**
   * Renews the session from its cookie: a new access token, a rotated refresh token (null when the browser
   * already holds the newest one) and the user as stored now (role changes reach the browser this way).
   */
  refresh: async (refreshToken: string | null) => {
    const { session, user, refreshToken: nextRefreshToken } = await rotateSession(refreshToken)
    const profile = await findUserById(user.id)
    return { ...accessFor(user, session.id), refreshToken: nextRefreshToken, session: sessionInfo(session), user: profile }
  },

  logout: async (refreshToken: string | null) => {
    await revokeByToken(refreshToken, 'LOGOUT')
  },

  getMe: async (userId: string) => {
    const user = await findUserById(userId)
    if (!user) throw new AppError('User not found', 404)
    return user
  },

  /**
   * The user's own new password (Profile). Clears the must-change flag, signs out every other device and
   * returns a fresh access token so this session continues.
   */
  changePassword: async (userId: string, sessionId: string, currentPassword: string, newPassword: string) => {
    const [user] = await db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)

    if (!user) throw new AppError('User not found', 404)

    const valid = await comparePassword(currentPassword, user.passwordHash)
    if (!valid) throw new AppError('Current password is incorrect', 400)

    const passwordHash = await hashPassword(newPassword)
    const [updated] = await db.update(users)
      .set({ passwordHash, mustChangePassword: false, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning({ id: users.id, email: users.email, username: users.username, role: users.role, mustChangePassword: users.mustChangePassword })
    await revokeUserSessions(db, userId, 'PASSWORD_CHANGED', sessionId)
    await auditSafely({ userId, action: 'PASSWORD_CHANGED', entityType: 'user', entityId: userId, newValues: { sessionId, otherSessionsEnded: true } })
    return accessFor(updated, sessionId)
  },

  /**
   * First login / after an HR reset: the user proved the initial password at login, so only the new one is asked.
   * Allowed only while the account still has must_change_password; the new password must differ from the initial one.
   */
  setInitialPassword: async (userId: string, sessionId: string, newPassword: string) => {
    const [user] = await db
      .select({ passwordHash: users.passwordHash, mustChangePassword: users.mustChangePassword })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
    if (!user) throw new AppError('User not found', 404)
    if (!user.mustChangePassword) throw new AppError('Your password is already set — change it from your Profile', 400)
    if (await comparePassword(newPassword, user.passwordHash)) {
      throw new AppError('Choose a password different from the one HR gave you', 400)
    }

    const passwordHash = await hashPassword(newPassword)
    const [updated] = await db.update(users)
      .set({ passwordHash, mustChangePassword: false, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning({ id: users.id, email: users.email, username: users.username, role: users.role, mustChangePassword: users.mustChangePassword })
    await revokeUserSessions(db, userId, 'PASSWORD_CHANGED', sessionId)
    await auditSafely({ userId, action: 'INITIAL_PASSWORD_REPLACED', entityType: 'user', entityId: userId, newValues: { sessionId } })
    return accessFor(updated, sessionId)
  },

  // ── Signed-in devices (Profile) ─────────────────────────────────────────────
  listSessions: (userId: string, currentSessionId?: string) => listUserSessions(userId, currentSessionId),

  /** Signs out one of the user's other devices. */
  revokeSession: async (userId: string, sessionId: string) => {
    const ended = await revokeSession(db, sessionId, 'SIGNED_OUT_ELSEWHERE', userId)
    if (!ended) throw new AppError('Session not found or already ended', 404)
    await auditSafely({ userId, action: 'SESSION_REVOKED', entityType: 'user', entityId: userId, newValues: { sessionId } })
  },

  /** "Keep only this device": signs out every other session of the user. */
  revokeOtherSessions: async (userId: string, currentSessionId: string) => {
    await revokeUserSessions(db, userId, 'SIGNED_OUT_ELSEWHERE', currentSessionId)
    await auditSafely({ userId, action: 'OTHER_SESSIONS_REVOKED', entityType: 'user', entityId: userId, newValues: { keptSessionId: currentSessionId } })
  },

  /** Admin → User Management (email logins, e.g. office staff). The password is initial: changed at first login. */
  createUser: async (input: CreateUserInput, actor: AccountActor) => {
    await assertMayManageAccount(actor, undefined, input.role)
    const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, input.email)).limit(1)
    if (existing) throw new AppError('Email already in use', 409)
    await assertEmployeeFree(input.employeeId)

    const passwordHash = await hashPassword(input.password)
    const [user] = await db
      .insert(users)
      .values({
        email: input.email,
        passwordHash,
        role: input.role,
        employeeId: input.employeeId ?? null,
        mustChangePassword: true,
      })
      .returning(safeUserColumns)

    await auditSafely({
      userId: actor.userId, action: 'USER_CREATED', entityType: 'user', entityId: user.id, ipAddress: actor.ip,
      newValues: { email: user.email, role: user.role, employeeId: user.employeeId },
    })
    return user
  },

  listUsers: async (params: ListUsersParams) => {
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
    const where = conditions.length ? and(...conditions) : undefined

    const [items, [{ total }]] = await Promise.all([
      db
        .select({ ...safeUserColumns, name: employees.name })
        .from(users)
        .leftJoin(employees, eq(users.employeeId, employees.id))
        .where(where)
        .orderBy(desc(users.createdAt))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      db
        .select({ total: count() })
        .from(users)
        .leftJoin(employees, eq(users.employeeId, employees.id))
        .where(where),
    ])

    return { items, total: Number(total), page, pageSize }
  },

  getUser: async (id: string) => {
    const user = await findUserById(id)
    if (!user) throw new AppError('User not found', 404)
    return user
  },

  updateUser: async (id: string, data: UpdateUserInput, actor: AccountActor) => {
    // Guard against locking yourself out
    if (actor.userId === id && ((data.role && data.role !== actor.role) || data.isActive === false)) {
      throw new AppError('You cannot change your own role or deactivate your own account', 400)
    }
    await assertMayManageAccount(actor, id, data.role)
    if (data.employeeId) await assertEmployeeFree(data.employeeId, id)
    const [before] = await db.select({ role: users.role, employeeId: users.employeeId, isActive: users.isActive })
      .from(users).where(eq(users.id, id)).limit(1)

    const [user] = await db
      .update(users)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning(safeUserColumns)

    if (!user) throw new AppError('User not found', 404)
    // A role change needs no sign-out: the next request sees it (middleware/auth.ts) and the browser renews its token
    if (data.isActive === false) await revokeUserSessions(db, id, 'DEACTIVATED')
    else if (data.role) forgetUser(id)
    await auditSafely({
      userId: actor.userId, action: data.isActive === false ? 'USER_DEACTIVATED' : 'USER_UPDATED', entityType: 'user', entityId: id,
      ipAddress: actor.ip, oldValues: before ?? null, newValues: { ...data },
    })
    return user
  },

  deactivateUser: async (id: string, actor: AccountActor) => {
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
    return user
  },

  /** Sets a random temporary password (changed at next login) and returns it once so the admin can hand it over. */
  resetPassword: async (id: string, actor: AccountActor) => {
    await assertMayManageAccount(actor, id)
    const tempPassword = `Tmp-${crypto.randomBytes(9).toString('base64url')}`
    const user = await setInitialPassword(db, id, tempPassword)
    // Never the password itself
    await auditSafely({ userId: actor.userId, action: 'PASSWORD_RESET', entityType: 'user', entityId: id, ipAddress: actor.ip, newValues: { mustChangePassword: true } })
    return { id: user.id, tempPassword }
  },
}
