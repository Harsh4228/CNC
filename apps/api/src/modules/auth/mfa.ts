// Two-step sign-in for company users (authenticator app + recovery codes). Optional per user; any user can
// switch it on in Profile, Admins can reset it for someone who lost their phone (Admin → Users).
//
// Sign-in with it on: the password step answers { mfaRequired, mfaToken } instead of a session. mfaToken is a
// 5-minute token (own audience, carries the company and the user) that only /auth/login/mfa accepts together
// with a code; then the session starts exactly as after a password-only sign-in.
import jwt from 'jsonwebtoken'
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { users } from '@/db/schema'
import { env } from '@/config/env'
import { AppError } from '@/middleware/errorHandler'
import { comparePassword } from '@/utils/password'
import { currentTenant } from '@/platform/context'
import {
  newTotpSecret, verifyTotp, encryptSecret, decryptSecret, enrolment, newRecoveryCodes, useRecoveryCode, looksLikeTotp,
} from '@/utils/totp'
import { auditSafely } from './audit'
import { getPlatformBrand } from '@/platform/branding'
import { revokeUserSessions } from './session'

const MFA_AUDIENCE = 'mfa'
const MFA_TTL = '5m'

interface MfaClaims { uid: string; tid: string; shared: boolean }

/** The short token between the password step and the code step. */
export const issueMfaToken = (userId: string, sharedDevice: boolean) =>
  jwt.sign({ uid: userId, tid: currentTenant().slug, shared: sharedDevice } satisfies MfaClaims, env.JWT_SECRET, {
    audience: MFA_AUDIENCE, expiresIn: MFA_TTL,
  })

export const readMfaToken = (token: string): MfaClaims => {
  try {
    const c = jwt.verify(token, env.JWT_SECRET, { audience: MFA_AUDIENCE }) as MfaClaims
    if (c.tid !== currentTenant().slug) throw new Error('other company')
    return c
  } catch {
    throw new AppError('The sign-in took too long — enter your password again', 401, 'MFA_EXPIRED')
  }
}

const loadUser = async (userId: string) => {
  const [u] = await db.select({
    id: users.id, username: users.username, email: users.email, passwordHash: users.passwordHash,
    mfaSecret: users.mfaSecret, mfaEnabledAt: users.mfaEnabledAt, mfaRecoveryCodes: users.mfaRecoveryCodes, mfaLastStep: users.mfaLastStep,
  }).from(users).where(eq(users.id, userId)).limit(1)
  if (!u) throw new AppError('User not found', 404)
  return u
}

/**
 * Checks an app code or a recovery code for a user with two-step sign-in on, and records its use (a code never
 * works twice; a recovery code is crossed off). False when wrong.
 */
export const checkSecondFactor = async (userId: string, code: string): Promise<boolean> => {
  const u = await loadUser(userId)
  if (!u.mfaEnabledAt || !u.mfaSecret) return false
  if (looksLikeTotp(code)) {
    const step = verifyTotp(decryptSecret(u.mfaSecret), code, u.mfaLastStep)
    if (step === null) return false
    await db.update(users).set({ mfaLastStep: step }).where(eq(users.id, userId))
    return true
  }
  const left = useRecoveryCode(code, u.mfaRecoveryCodes ?? [])
  if (!left) return false
  await db.update(users).set({ mfaRecoveryCodes: left }).where(eq(users.id, userId))
  await auditSafely({ userId, action: 'MFA_RECOVERY_CODE_USED', entityType: 'user', entityId: userId, newValues: { left: left.length } })
  return true
}

export const mfaStatus = async (userId: string) => {
  const u = await loadUser(userId)
  return { enabled: !!u.mfaEnabledAt, enabledAt: u.mfaEnabledAt, recoveryCodesLeft: u.mfaEnabledAt ? (u.mfaRecoveryCodes ?? []).length : 0 }
}

/** Step 1: a new secret (not active yet) and the QR code to scan. */
export const startMfaSetup = async (userId: string) => {
  const u = await loadUser(userId)
  if (u.mfaEnabledAt) throw new AppError('Two-step sign-in is already on', 409)
  const secret = newTotpSecret()
  await db.update(users).set({ mfaSecret: encryptSecret(secret), mfaLastStep: null }).where(eq(users.id, userId))
  return enrolment(`${(await getPlatformBrand()).name} · ${currentTenant().name}`, u.username ?? u.email ?? 'account', secret)
}

/** Step 2: the first code from the app proves it is set up; recovery codes are shown once. */
export const enableMfa = async (userId: string, code: string, ip: string | null) => {
  const u = await loadUser(userId)
  if (u.mfaEnabledAt) throw new AppError('Two-step sign-in is already on', 409)
  if (!u.mfaSecret) throw new AppError('Start the setup again', 400)
  const step = verifyTotp(decryptSecret(u.mfaSecret), code, null)
  if (step === null) throw new AppError('That code is not right — check the time on your phone and try the newest code', 400)
  const { codes, hashes } = newRecoveryCodes()
  await db.update(users).set({ mfaEnabledAt: new Date(), mfaLastStep: step, mfaRecoveryCodes: hashes }).where(eq(users.id, userId))
  await auditSafely({ userId, action: 'MFA_ENABLED', entityType: 'user', entityId: userId, ipAddress: ip })
  return { recoveryCodes: codes }
}

const assertPassword = async (userId: string, password: string) => {
  const u = await loadUser(userId)
  if (!(await comparePassword(password, u.passwordHash))) throw new AppError('Password is not right', 400)
  return u
}

export const disableMfa = async (userId: string, password: string, ip: string | null) => {
  await assertPassword(userId, password)
  await db.update(users).set({ mfaSecret: null, mfaEnabledAt: null, mfaRecoveryCodes: null, mfaLastStep: null }).where(eq(users.id, userId))
  await auditSafely({ userId, action: 'MFA_DISABLED', entityType: 'user', entityId: userId, ipAddress: ip })
}

export const regenerateRecoveryCodes = async (userId: string, password: string, ip: string | null) => {
  const u = await assertPassword(userId, password)
  if (!u.mfaEnabledAt) throw new AppError('Two-step sign-in is off', 400)
  const { codes, hashes } = newRecoveryCodes()
  await db.update(users).set({ mfaRecoveryCodes: hashes }).where(eq(users.id, userId))
  await auditSafely({ userId, action: 'MFA_RECOVERY_CODES_RENEWED', entityType: 'user', entityId: userId, ipAddress: ip })
  return { recoveryCodes: codes }
}

/** An admin switches it off for someone who lost their phone; their sessions end. */
export const resetMfaForUser = async (targetUserId: string, actorId: string | null, ip: string | null) => {
  await loadUser(targetUserId)
  await db.transaction(async (tx) => {
    await tx.update(users).set({ mfaSecret: null, mfaEnabledAt: null, mfaRecoveryCodes: null, mfaLastStep: null }).where(eq(users.id, targetUserId))
    await revokeUserSessions(tx, targetUserId, 'PASSWORD_RESET')
  })
  await auditSafely({ userId: actorId, action: 'MFA_RESET_BY_ADMIN', entityType: 'user', entityId: targetUserId, ipAddress: ip })
}
