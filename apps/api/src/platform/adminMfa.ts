// Two-step sign-in for super admins — same design as company users (modules/auth/mfa.ts), on platform_admins.
// The code-step token is signed with a key of its own, so it cannot pass as any other token.
import crypto from 'crypto'
import jwt from 'jsonwebtoken'
import { eq } from 'drizzle-orm'
import { env } from '@/config/env'
import { AppError } from '@/middleware/errorHandler'
import { comparePassword } from '@/utils/password'
import {
  newTotpSecret, verifyTotp, encryptSecret, decryptSecret, enrolment, newRecoveryCodes, useRecoveryCode, looksLikeTotp,
} from '@/utils/totp'
import { platformDb } from './db'
import { platformAdmins, platformAudit } from './schema'
import { getPlatformBrand } from './branding'

const KEY = crypto.createHmac('sha256', env.JWT_SECRET).update('cnc-platform-mfa-step-v1').digest('base64')
const audit = (action: string, adminId: string, ip: string | null, details?: unknown) =>
  platformDb.insert(platformAudit).values({ action, adminId, ip, details: details ?? null })

export const issueAdminMfaToken = (adminId: string) => jwt.sign({ aid: adminId }, KEY, { audience: 'platform-mfa', expiresIn: '5m' })

export const readAdminMfaToken = (token: string): string => {
  try {
    return (jwt.verify(token, KEY, { audience: 'platform-mfa' }) as { aid: string }).aid
  } catch {
    throw new AppError('The sign-in took too long — enter your password again', 401, 'MFA_EXPIRED')
  }
}

const load = async (id: string) => {
  const [a] = await platformDb.select().from(platformAdmins).where(eq(platformAdmins.id, id)).limit(1)
  if (!a) throw new AppError('Super admin not found', 404)
  return a
}

export const checkAdminSecondFactor = async (adminId: string, code: string, ip: string | null) => {
  const a = await load(adminId)
  if (!a.mfaEnabledAt || !a.mfaSecret) return false
  if (looksLikeTotp(code)) {
    const step = verifyTotp(decryptSecret(a.mfaSecret), code, a.mfaLastStep)
    if (step === null) return false
    await platformDb.update(platformAdmins).set({ mfaLastStep: step }).where(eq(platformAdmins.id, adminId))
    return true
  }
  const left = useRecoveryCode(code, a.mfaRecoveryCodes ?? [])
  if (!left) return false
  await platformDb.update(platformAdmins).set({ mfaRecoveryCodes: left }).where(eq(platformAdmins.id, adminId))
  await audit('ADMIN_MFA_RECOVERY_CODE_USED', adminId, ip, { left: left.length })
  return true
}

export const adminMfaStatus = async (adminId: string) => {
  const a = await load(adminId)
  return { enabled: !!a.mfaEnabledAt, enabledAt: a.mfaEnabledAt, recoveryCodesLeft: a.mfaEnabledAt ? (a.mfaRecoveryCodes ?? []).length : 0 }
}

export const startAdminMfaSetup = async (adminId: string) => {
  const a = await load(adminId)
  if (a.mfaEnabledAt) throw new AppError('Two-step sign-in is already on', 409)
  const secret = newTotpSecret()
  await platformDb.update(platformAdmins).set({ mfaSecret: encryptSecret(secret), mfaLastStep: null }).where(eq(platformAdmins.id, adminId))
  return enrolment(`${(await getPlatformBrand()).name} · Super admin`, a.email, secret)
}

export const enableAdminMfa = async (adminId: string, code: string, ip: string | null) => {
  const a = await load(adminId)
  if (a.mfaEnabledAt) throw new AppError('Two-step sign-in is already on', 409)
  if (!a.mfaSecret) throw new AppError('Start the setup again', 400)
  const step = verifyTotp(decryptSecret(a.mfaSecret), code, null)
  if (step === null) throw new AppError('That code is not right — check the time on your phone and try the newest code', 400)
  const { codes, hashes } = newRecoveryCodes()
  await platformDb.update(platformAdmins).set({ mfaEnabledAt: new Date(), mfaLastStep: step, mfaRecoveryCodes: hashes }).where(eq(platformAdmins.id, adminId))
  await audit('ADMIN_MFA_ENABLED', adminId, ip)
  return { recoveryCodes: codes }
}

const assertPassword = async (adminId: string, password: string) => {
  const a = await load(adminId)
  if (!(await comparePassword(password, a.passwordHash))) throw new AppError('Password is not right', 400)
  return a
}

export const disableAdminMfa = async (adminId: string, password: string, ip: string | null) => {
  await assertPassword(adminId, password)
  await platformDb.update(platformAdmins).set({ mfaSecret: null, mfaEnabledAt: null, mfaRecoveryCodes: null, mfaLastStep: null }).where(eq(platformAdmins.id, adminId))
  await audit('ADMIN_MFA_DISABLED', adminId, ip)
}

export const regenerateAdminRecoveryCodes = async (adminId: string, password: string, ip: string | null) => {
  const a = await assertPassword(adminId, password)
  if (!a.mfaEnabledAt) throw new AppError('Two-step sign-in is off', 400)
  const { codes, hashes } = newRecoveryCodes()
  await platformDb.update(platformAdmins).set({ mfaRecoveryCodes: hashes }).where(eq(platformAdmins.id, adminId))
  await audit('ADMIN_MFA_RECOVERY_CODES_RENEWED', adminId, ip)
  return { recoveryCodes: codes }
}

/** Another super admin (or the CLI) switches it off for an admin who lost their phone; their sessions end. */
export const resetAdminMfa = async (targetId: string, actorId: string | null, ip: string | null) => {
  const a = await load(targetId)
  await platformDb.update(platformAdmins)
    .set({ mfaSecret: null, mfaEnabledAt: null, mfaRecoveryCodes: null, mfaLastStep: null, tokenVersion: a.tokenVersion + 1 })
    .where(eq(platformAdmins.id, targetId))
  await platformDb.insert(platformAudit).values({ action: 'ADMIN_MFA_RESET', adminId: actorId, ip, details: { targetId, email: a.email } })
}
