import { Request, Response, NextFunction } from 'express'
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { users, employees } from '@/db/schema'
import { hashPassword, comparePassword } from '@/utils/password'
import { success } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import { permissionsOf } from '@/modules/access/rolePermissions'
import { readSessionCookie, setSessionCookie, clearSessionCookie, setFilesCookie } from '../sessionCookie'
import {
  NO_SESSION, createSession, rotateSession, revokeByToken, revokeSession, revokeUserSessions, listUserSessions, sessionInfo,
  type NewSessionContext,
} from '../session'
import { auditSafely } from '../audit'
import { loginLookupKey, accessFor, findUserById } from '../accounts'
import type { LoginInput } from '../auth.types'
import { companyInfo, currentTenant } from '@/platform/context'
import { assertPasswordAllowed } from '@/utils/passwordPolicy'
import { notifyPasswordChanged } from '../passwordReset'
import { issueMfaToken, readMfaToken, checkSecondFactor } from '../mfa'

// Compared against when the username does not exist, so an unknown username takes as long as a wrong password
// (the answer time does not tell which usernames exist). Hash of a random value nobody knows.
const DUMMY_HASH = '$2a$12$XD.vMCyATUywp8hsEz9wnunTJhRpWEJ5hiDMpiw5dp7Gu/Jgt94Du'

/** A new access token also renews the /uploads cookie (plain file links carry no Authorization header). */
const withFilesCookie = <T extends { accessToken: string; accessExpiresAt: string }>(res: Response, result: T) => {
  setFilesCookie(res, result.accessToken, new Date(result.accessExpiresAt))
  return result
}

/** Sets the (rotated) refresh-token cookie and returns the rest for the JSON body — the token never goes in it. */
const withCookie = <T extends { refreshToken: string | null; session: { expiresAt: string }; accessToken: string; accessExpiresAt: string }>(res: Response, result: T) => {
  const { refreshToken, ...body } = withFilesCookie(res, result)
  if (refreshToken) setSessionCookie(res, refreshToken, new Date(result.session.expiresAt))
  return body
}

type SignInUser = Parameters<typeof accessFor>[0] & { id: string; role: string }

/** Starts the session after every sign-in check passed (password, and the code when two-step sign-in is on). */
const startSignedIn = async (
  res: Response,
  user: SignInUser & Record<string, unknown>,
  ctx: NewSessionContext & { previousRefreshToken?: string | null },
) => {
  await revokeByToken(ctx.previousRefreshToken, 'REPLACED')
  const { session, refreshToken } = await createSession(user.id, ctx)
  await auditSafely({
    userId: user.id, action: 'LOGIN', entityType: 'user', entityId: user.id, ipAddress: ctx.ip,
    newValues: { sessionId: session.id, sharedDevice: ctx.sharedDevice },
  })
  // Everything but the hash goes to the browser (isActive included — the Profile shows it)
  const result = {
    ...accessFor(user, session.id), refreshToken, session: sessionInfo(session),
    user: { ...user, permissions: permissionsOf(user.role), company: companyInfo() },
  }
  return withCookie(res, result)
}

/** Session of the signed-in request (access tokens of staff logins carry it). */
const sessionIdOf = (req: Request) => {
  if (!req.user?.sid) throw new AppError('This action needs a staff sign-in', 400, NO_SESSION)
  return req.user.sid
}

export const authController = {
  /**
   * Staff sign in with their username (employee ID, case-insensitive); an "@" means an email login.
   * Starts a new session; the session this browser had before (previous cookie) ends — also when another
   * person signs in on a shared device.
   */
  login: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const input: LoginInput = req.body
      const ctx: Omit<NewSessionContext, 'sharedDevice'> & { previousRefreshToken?: string | null } = {
        userAgent: req.get('user-agent') ?? null,
        ip: req.ip ?? null,
        previousRefreshToken: readSessionCookie(req),
      }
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
          photoUrl: users.photoUrl,
          passwordHash: users.passwordHash,
          mfaEnabledAt: users.mfaEnabledAt,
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
      // awaited so the rejection reaches the catch below (next(err)), as it did when this ran in a service
      if (!user) return await failed('UNKNOWN_USER', 'Invalid username or password')
      if (!valid) return await failed('WRONG_PASSWORD', 'Invalid username or password')
      if (!user.isActive) return await failed('DEACTIVATED', 'Account is deactivated')
      // Operators must use the shop-floor tablet login — block the web form entirely
      if (user.role === 'OPERATOR') throw new AppError('Operators must sign in using the shop-floor tablet login.', 403)

      // Two-step sign-in on: the password was right, now the code (no session until then)
      if (user.mfaEnabledAt) {
        await auditSafely({ userId: user.id, action: 'LOGIN_PASSWORD_OK_CODE_ASKED', entityType: 'user', entityId: user.id, ipAddress: ctx.ip })
        success(res, { mfaRequired: true, mfaToken: issueMfaToken(user.id, !!input.sharedDevice) }, 'Enter the code from your authenticator app')
        return
      }
      const { passwordHash: _hash, ...profile } = user
      success(res, await startSignedIn(res, profile, { ...ctx, sharedDevice: !!input.sharedDevice }), 'Login successful')
    } catch (err) { next(err) }
  },

  /** Second step of a sign-in with two-step sign-in on: the code from the app, or a recovery code. */
  loginMfa: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const claims = readMfaToken(req.body.mfaToken)
      const ip = req.ip ?? null
      const [user] = await db
        .select({
          id: users.id, username: users.username, email: users.email, role: users.role, employeeId: users.employeeId,
          isActive: users.isActive, mustChangePassword: users.mustChangePassword, photoUrl: users.photoUrl,
          mfaEnabledAt: users.mfaEnabledAt, name: employees.name,
        })
        .from(users)
        .leftJoin(employees, eq(users.employeeId, employees.id))
        .where(eq(users.id, claims.uid))
        .limit(1)
      if (!user || !user.isActive) throw new AppError('Account is deactivated', 401)
      if (!(await checkSecondFactor(user.id, req.body.code))) {
        await auditSafely({ userId: user.id, action: 'LOGIN_FAILED', entityType: 'user', entityId: user.id, ipAddress: ip, newValues: { reason: 'WRONG_CODE' } })
        throw new AppError('That code is not right — use the newest code from your app, or a recovery code', 401, 'MFA_INVALID')
      }
      const ctx = { userAgent: req.get('user-agent') ?? null, ip, previousRefreshToken: readSessionCookie(req), sharedDevice: claims.shared }
      success(res, await startSignedIn(res, user, ctx), 'Login successful')
    } catch (err) { next(err) }
  },

  /**
   * Renews the session from its cookie: a new access token, a rotated refresh token (null when the browser
   * already holds the newest one) and the user as stored now (role changes reach the browser this way).
   */
  refresh: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { session, user, refreshToken: nextRefreshToken } = await rotateSession(readSessionCookie(req))
      const profile = await findUserById(user.id)
      const result = { ...accessFor(user, session.id), refreshToken: nextRefreshToken, session: sessionInfo(session), user: profile }
      success(res, withCookie(res, result), 'Token refreshed')
    } catch (err) {
      // A dead session's cookie is useless — drop it so the browser stops sending it
      if (err instanceof AppError && err.statusCode === 401) clearSessionCookie(res)
      next(err)
    }
  },

  logout: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await revokeByToken(readSessionCookie(req), 'LOGOUT')
      clearSessionCookie(res)
      success(res, null, 'Logged out successfully')
    } catch (err) { next(err) }
  },

  me: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await findUserById(req.user!.userId)
      if (!user) throw new AppError('User not found', 404)
      success(res, user)
    } catch (err) { next(err) }
  },

  /**
   * The user's own new password (Profile). Clears the must-change flag, signs out every other device and
   * returns a fresh access token so this session continues.
   */
  changePassword: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { currentPassword, newPassword } = req.body
      // New access token (the old one may carry the must-change flag); other devices were signed out
      const userId = req.user!.userId
      const sessionId = sessionIdOf(req)
      const [user] = await db
        .select({ passwordHash: users.passwordHash, username: users.username, email: users.email, name: employees.name })
        .from(users)
        .leftJoin(employees, eq(users.employeeId, employees.id))
        .where(eq(users.id, userId))
        .limit(1)

      if (!user) throw new AppError('User not found', 404)

      const valid = await comparePassword(currentPassword, user.passwordHash)
      if (!valid) throw new AppError('Current password is incorrect', 400)
      assertPasswordAllowed(newPassword, { username: user.username, email: user.email, name: user.name, company: currentTenant().name })

      const passwordHash = await hashPassword(newPassword)
      const [updated] = await db.update(users)
        .set({ passwordHash, mustChangePassword: false, updatedAt: new Date() })
        .where(eq(users.id, userId))
        .returning({ id: users.id, email: users.email, username: users.username, role: users.role, mustChangePassword: users.mustChangePassword })
      await revokeUserSessions(db, userId, 'PASSWORD_CHANGED', sessionId)
      await auditSafely({ userId, action: 'PASSWORD_CHANGED', entityType: 'user', entityId: userId, newValues: { sessionId, otherSessionsEnded: true } })
      if (user.email) void notifyPasswordChanged(user.email, user.name ?? user.username)
      const result = withFilesCookie(res, accessFor(updated, sessionId))
      success(res, result, 'Password changed successfully')
    } catch (err) { next(err) }
  },

  /**
   * First login / after an HR reset: the user proved the initial password at login, so only the new one is asked.
   * Allowed only while the account still has must_change_password; the new password must differ from the initial one.
   */
  setInitialPassword: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.userId
      const sessionId = sessionIdOf(req)
      const newPassword: string = req.body.newPassword
      const [user] = await db
        .select({
          passwordHash: users.passwordHash, mustChangePassword: users.mustChangePassword,
          username: users.username, email: users.email, name: employees.name,
        })
        .from(users)
        .leftJoin(employees, eq(users.employeeId, employees.id))
        .where(eq(users.id, userId))
        .limit(1)
      if (!user) throw new AppError('User not found', 404)
      assertPasswordAllowed(newPassword, { username: user.username, email: user.email, name: user.name, company: currentTenant().name })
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
      const result = withFilesCookie(res, accessFor(updated, sessionId))
      success(res, result, 'Password set')
    } catch (err) { next(err) }
  },

  // ── Signed-in devices (Profile) ─────────────────────────────────────────────
  listSessions: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await listUserSessions(req.user!.userId, req.user!.sid))
    } catch (err) { next(err) }
  },

  /** Signs out one of the user's other devices. */
  revokeSession: async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.params.id === req.user!.sid) throw new AppError('Use Sign out to end this session', 400)
      const userId = req.user!.userId
      const sessionId = req.params.id
      const ended = await revokeSession(db, sessionId, 'SIGNED_OUT_ELSEWHERE', userId)
      if (!ended) throw new AppError('Session not found or already ended', 404)
      await auditSafely({ userId, action: 'SESSION_REVOKED', entityType: 'user', entityId: userId, newValues: { sessionId } })
      success(res, null, 'Device signed out')
    } catch (err) { next(err) }
  },

  /** "Keep only this device": signs out every other session of the user. */
  revokeOtherSessions: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.userId
      const currentSessionId = sessionIdOf(req)
      await revokeUserSessions(db, userId, 'SIGNED_OUT_ELSEWHERE', currentSessionId)
      await auditSafely({ userId, action: 'OTHER_SESSIONS_REVOKED', entityType: 'user', entityId: userId, newValues: { keptSessionId: currentSessionId } })
      success(res, null, 'Signed out of all other devices')
    } catch (err) { next(err) }
  },
}
