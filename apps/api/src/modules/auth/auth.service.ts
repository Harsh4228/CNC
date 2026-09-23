import { and, count, desc, eq, ilike, or, SQL } from 'drizzle-orm'
import crypto from 'crypto'
import { db } from '@/config/database'
import { users, refreshTokens, employees, type Role } from '@/db/schema'
import { hashPassword, comparePassword } from '@/utils/password'
import { generateAccessToken, generateRefreshToken, verifyRefreshToken } from '@/utils/jwt'
import { AppError } from '@/middleware/errorHandler'

export interface LoginInput {
  email: string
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

const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000

const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex')

/** Columns safe to send to the browser — never passwordHash. */
const safeUserColumns = {
  id: users.id,
  email: users.email,
  role: users.role,
  employeeId: users.employeeId,
  isActive: users.isActive,
  createdAt: users.createdAt,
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
  login: async (input: LoginInput) => {
    const [user] = await db
      .select({
        id: users.id,
        email: users.email,
        role: users.role,
        employeeId: users.employeeId,
        isActive: users.isActive,
        passwordHash: users.passwordHash,
      })
      .from(users)
      .where(eq(users.email, input.email))
      .limit(1)

    if (!user) throw new AppError('Invalid email or password', 401)
    if (!user.isActive) throw new AppError('Account is deactivated', 401)

    const valid = await comparePassword(input.password, user.passwordHash)
    if (!valid) throw new AppError('Invalid email or password', 401)

    const payload = { userId: user.id, email: user.email, role: user.role }
    const accessToken = generateAccessToken(payload)
    const refreshToken = generateRefreshToken(payload)

    await db.insert(refreshTokens).values({
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
    })

    return {
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        employeeId: user.employeeId,
      },
    }
  },

  refresh: async (refreshToken: string) => {
    const payload = verifyRefreshToken(refreshToken)

    const [stored] = await db
      .select({ expiresAt: refreshTokens.expiresAt })
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, hashToken(refreshToken)))
      .limit(1)

    if (!stored || stored.expiresAt < new Date()) {
      throw new AppError('Invalid or expired refresh token', 401)
    }

    const [user] = await db
      .select({ id: users.id, email: users.email, role: users.role, isActive: users.isActive })
      .from(users)
      .where(eq(users.id, payload.userId))
      .limit(1)

    if (!user || !user.isActive) throw new AppError('User not found or deactivated', 401)

    return { accessToken: generateAccessToken({ userId: user.id, email: user.email, role: user.role }) }
  },

  logout: async (refreshToken: string) => {
    await db.delete(refreshTokens).where(eq(refreshTokens.tokenHash, hashToken(refreshToken)))
  },

  getMe: async (userId: string) => {
    const user = await findUserById(userId)
    if (!user) throw new AppError('User not found', 404)
    return user
  },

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
    await db.update(users).set({ passwordHash, updatedAt: new Date() }).where(eq(users.id, userId))
  },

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
      const cond = or(ilike(users.email, term), ilike(employees.name, term))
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

  /** Sets a random temporary password and returns it once so the admin can hand it over. */
  resetPassword: async (id: string) => {
    const tempPassword = `Tmp-${crypto.randomBytes(9).toString('base64url')}`
    const passwordHash = await hashPassword(tempPassword)
    const [user] = await db
      .update(users)
      .set({ passwordHash, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning({ id: users.id })
    if (!user) throw new AppError('User not found', 404)
    await db.delete(refreshTokens).where(eq(refreshTokens.userId, id))
    return { id: user.id, tempPassword }
  },
}
