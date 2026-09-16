import { eq } from 'drizzle-orm'
import crypto from 'crypto'
import { db } from '../config/database'
import { users, refreshTokens, employees } from '../db/schema'
import { hashPassword, comparePassword } from '../utils/password'
import { generateAccessToken, generateRefreshToken, verifyRefreshToken } from '../utils/jwt'
import { AppError } from '../middleware/errorHandler'

export interface LoginInput {
  email: string
  password: string
}

export interface CreateUserInput {
  email: string
  password: string
  role: string
  employeeId?: string
}

export const authService = {
  async login(input: LoginInput) {
    const [user] = await db
      .select()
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

    const tokenHash = crypto.createHash('sha256').update(refreshToken).digest('hex')
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)

    await db.insert(refreshTokens).values({
      userId: user.id,
      tokenHash,
      expiresAt,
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

  async refresh(refreshToken: string) {
    const payload = verifyRefreshToken(refreshToken)

    const tokenHash = crypto.createHash('sha256').update(refreshToken).digest('hex')
    const [stored] = await db
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, tokenHash))
      .limit(1)

    if (!stored || stored.expiresAt < new Date()) {
      throw new AppError('Invalid or expired refresh token', 401)
    }

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, payload.userId))
      .limit(1)

    if (!user || !user.isActive) throw new AppError('User not found or deactivated', 401)

    const newPayload = { userId: user.id, email: user.email, role: user.role }
    const accessToken = generateAccessToken(newPayload)

    return { accessToken }
  },

  async logout(refreshToken: string) {
    const tokenHash = crypto.createHash('sha256').update(refreshToken).digest('hex')
    await db.delete(refreshTokens).where(eq(refreshTokens.tokenHash, tokenHash))
  },

  async getMe(userId: string) {
    const [user] = await db
      .select({
        id: users.id,
        email: users.email,
        role: users.role,
        employeeId: users.employeeId,
        isActive: users.isActive,
        createdAt: users.createdAt,
        name: employees.name,
      })
      .from(users)
      .leftJoin(employees, eq(users.employeeId, employees.id))
      .where(eq(users.id, userId))
      .limit(1)

    if (!user) throw new AppError('User not found', 404)
    return user
  },

  async changePassword(userId: string, currentPassword: string, newPassword: string) {
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)

    if (!user) throw new AppError('User not found', 404)

    const valid = await comparePassword(currentPassword, user.passwordHash)
    if (!valid) throw new AppError('Current password is incorrect', 400)

    const passwordHash = await hashPassword(newPassword)
    await db.update(users).set({ passwordHash, updatedAt: new Date() }).where(eq(users.id, userId))
  },

  async createUser(input: CreateUserInput) {
    const existing = await db.select().from(users).where(eq(users.email, input.email)).limit(1)
    if (existing.length > 0) throw new AppError('Email already in use', 409)

    const passwordHash = await hashPassword(input.password)
    const [user] = await db
      .insert(users)
      .values({
        email: input.email,
        passwordHash,
        role: input.role as typeof users.$inferInsert['role'],
        employeeId: input.employeeId ?? null,
      })
      .returning()

    return {
      id: user.id,
      email: user.email,
      role: user.role,
      employeeId: user.employeeId,
      isActive: user.isActive,
    }
  },

  async listUsers(page: number, pageSize: number) {
    const allUsers = await db
      .select({
        id: users.id,
        email: users.email,
        role: users.role,
        employeeId: users.employeeId,
        isActive: users.isActive,
        createdAt: users.createdAt,
      })
      .from(users)
      .limit(pageSize)
      .offset((page - 1) * pageSize)

    return allUsers
  },

  async updateUser(id: string, data: Partial<{ isActive: boolean; role: typeof users.$inferInsert['role']; employeeId: string }>) {
    const [user] = await db
      .update(users)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning()

    if (!user) throw new AppError('User not found', 404)
    return user
  },
}
