import { and, count, desc, eq, ilike, lt, or, SQL } from 'drizzle-orm'
import crypto from 'crypto'
import { db } from '@/config/database'
import { users, refreshTokens, employees, type Role } from '@/db/schema'
import { hashPassword, comparePassword } from '@/utils/password'
import { generateAccessToken, generateRefreshToken, verifyRefreshToken, durationMs } from '@/utils/jwt'
import { env } from '@/config/env'
import { AppError } from '@/middleware/errorHandler'
import type { Db } from '@/modules/engineering/drawingLinks'

export interface LoginInput {
  /** Username (employee ID) or email */
  login: string
  password: string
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

// Refresh tokens live as long as the refresh JWT (JWT_REFRESH_EXPIRES_IN, default 7d) and are renewed on every refresh
const REFRESH_TTL_MS = durationMs(env.JWT_REFRESH_EXPIRES_IN, 7 * 24 * 60 * 60 * 1000)
/** How long a just-replaced refresh token still works (another tab refreshing at the same moment) */
const REFRESH_GRACE_MS = 60 * 1000

const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex')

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

const tokenPayload = (u: TokenUser) =>
  ({ userId: u.id, email: u.email, username: u.username, role: u.role, mustChangePassword: u.mustChangePassword })

/** Access + refresh token pair; the refresh token is stored (hashed) so logout / password resets can revoke it. */
const issueTokens = async (u: TokenUser) => {
  const payload = tokenPayload(u)
  const accessToken = generateAccessToken(payload)
  const refreshToken = generateRefreshToken(payload)
  await db.insert(refreshTokens).values({
    userId: u.id,
    tokenHash: hashToken(refreshToken),
    expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
  })
  return { accessToken, refreshToken }
}

/** Sets a password someone else chose (initial / reset): must be changed at next login; other sessions end. */
export const setInitialPassword = async (tx: Db, userId: string, password: string) => {
  const passwordHash = await hashPassword(password)
  const [user] = await tx.update(users)
    .set({ passwordHash, mustChangePassword: true, updatedAt: new Date() })
    .where(eq(users.id, userId))
    .returning({ id: users.id })
  if (!user) throw new AppError('User not found', 404)
  await tx.delete(refreshTokens).where(eq(refreshTokens.userId, userId))
  return user
}

const findUserById = async (id: string) => {
  const [user] = await db
    .select({ ...safeUserColumns, name: employees.name })
    .from(users)
    .leftJoin(employees, eq(users.employeeId, employees.id))
    .where(eq(users.id, id))
    .limit(1)
  return user
}

export const authService = {
  /** Staff sign in with their username (employee ID, case-insensitive); an "@" means an email login. */
  login: async (input: LoginInput) => {
    const login = input.login.trim()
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
      .where(byEmail ? eq(users.email, login.toLowerCase()) : eq(users.username, login.toUpperCase()))
      .limit(1)

    if (!user) throw new AppError('Invalid username or password', 401)
    if (!user.isActive) throw new AppError('Account is deactivated', 401)

    const valid = await comparePassword(input.password, user.passwordHash)
    if (!valid) throw new AppError('Invalid username or password', 401)

    const tokens = await issueTokens(user)
    // Everything but the hash goes to the browser (isActive included — the Profile shows it)
    const { passwordHash: _hash, ...profile } = user
    return { ...tokens, user: profile }
  },

  /**
   * Sliding session: every refresh issues a NEW refresh token (valid for JWT_REFRESH_EXPIRES_IN again), so a
   * user who opens the app at least once in that window stays signed in. The used token stays valid for a short
   * grace period only (another tab may be refreshing with it at the same moment), then it is dead.
   */
  refresh: async (refreshToken: string) => {
    let payload: ReturnType<typeof verifyRefreshToken>
    try {
      payload = verifyRefreshToken(refreshToken)
    } catch {
      throw new AppError('Invalid or expired refresh token', 401)
    }

    const [stored] = await db
      .select({ id: refreshTokens.id, expiresAt: refreshTokens.expiresAt })
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, hashToken(refreshToken)))
      .limit(1)

    if (!stored || stored.expiresAt < new Date()) {
      throw new AppError('Invalid or expired refresh token', 401)
    }

    const [user] = await db
      .select({
        id: users.id, email: users.email, username: users.username, role: users.role,
        isActive: users.isActive, mustChangePassword: users.mustChangePassword,
      })
      .from(users)
      .where(eq(users.id, payload.userId))
      .limit(1)

    if (!user || !user.isActive) throw new AppError('User not found or deactivated', 401)

    // Retire the used token (grace period), clean up this user's dead tokens, issue a fresh pair
    const graceEnd = new Date(Date.now() + REFRESH_GRACE_MS)
    if (stored.expiresAt > graceEnd) {
      await db.update(refreshTokens).set({ expiresAt: graceEnd }).where(eq(refreshTokens.id, stored.id))
    }
    await db.delete(refreshTokens).where(and(eq(refreshTokens.userId, user.id), lt(refreshTokens.expiresAt, new Date())))
    const tokens = await issueTokens(user)
    return tokens
  },

  logout: async (refreshToken: string) => {
    await db.delete(refreshTokens).where(eq(refreshTokens.tokenHash, hashToken(refreshToken)))
  },

  getMe: async (userId: string) => {
    const user = await findUserById(userId)
    if (!user) throw new AppError('User not found', 404)
    return user
  },

  /**
   * The user's own new password (Profile, or the forced first-login change). Clears the must-change flag,
   * ends every other session and returns fresh tokens so this one continues.
   */
  changePassword: async (userId: string, currentPassword: string, newPassword: string) => {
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
    await db.delete(refreshTokens).where(eq(refreshTokens.userId, userId))
    const tokens = await issueTokens(updated)
    return tokens
  },

  /**
   * First login / after an HR reset: the user proved the initial password at login, so only the new one is asked.
   * Allowed only while the account still has must_change_password; the new password must differ from the initial one.
   */
  setInitialPassword: async (userId: string, newPassword: string) => {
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
    await db.delete(refreshTokens).where(eq(refreshTokens.userId, userId))
    const tokens = await issueTokens(updated)
    return tokens
  },

  /** Admin → User Management (email logins, e.g. office staff). The password is initial: changed at first login. */
  createUser: async (input: CreateUserInput) => {
    const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, input.email)).limit(1)
    if (existing) throw new AppError('Email already in use', 409)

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

  updateUser: async (id: string, data: UpdateUserInput, actorId?: string) => {
    // Guard against an admin locking themselves out
    if (actorId === id && ((data.role && data.role !== 'ADMIN') || data.isActive === false)) {
      throw new AppError('You cannot change your own role or deactivate your own account', 400)
    }

    const [user] = await db
      .update(users)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning(safeUserColumns)

    if (!user) throw new AppError('User not found', 404)
    return user
  },

  deactivateUser: async (id: string, actorId?: string) => {
    if (actorId === id) throw new AppError('You cannot deactivate your own account', 400)
    const [user] = await db
      .update(users)
      .set({ isActive: false, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning({ id: users.id })
    if (!user) throw new AppError('User not found', 404)
    // Kill any live sessions of the deactivated user
    await db.delete(refreshTokens).where(eq(refreshTokens.userId, id))
    return user
  },

  /** Sets a random temporary password (changed at next login) and returns it once so the admin can hand it over. */
  resetPassword: async (id: string) => {
    const tempPassword = `Tmp-${crypto.randomBytes(9).toString('base64url')}`
    const user = await setInitialPassword(db, id, tempPassword)
    return { id: user.id, tempPassword }
  },
}
