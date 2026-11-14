// Super admin "Forgot password" — same rules as company staff (modules/auth/passwordReset.ts): one answer for
// every request, random token of which only the SHA-256 is stored, one use, 30 minutes, newer request cancels
// older links; setting the password signs the admin out everywhere (tokenVersion) and e-mails a notice.
import crypto from 'crypto'
import { and, eq, gt, isNull, sql } from 'drizzle-orm'
import { platformDb } from './db'
import { platformAdmins, platformAudit, platformPasswordResets } from './schema'
import { sendMail } from './mailer'
import { platformLink } from './urls'
import { AppError } from '@/middleware/errorHandler'
import { hashPassword } from '@/utils/password'
import { assertPasswordAllowed } from '@/utils/passwordPolicy'

const TTL_MS = 30 * 60_000
const hash = (t: string) => crypto.createHash('sha256').update(t).digest('hex')
const LINK_INVALID = 'This link has expired or was already used. Ask for a new one.'

export const ADMIN_RESET_MESSAGE = 'If this is a super admin e-mail, a link to set a new password is on its way — it works for 30 minutes.'

export const requestAdminReset = async (rawEmail: string, ip: string | null) => {
  const email = rawEmail.trim().toLowerCase()
  const [admin] = await platformDb.select().from(platformAdmins).where(eq(platformAdmins.email, email)).limit(1)
  if (!admin || !admin.isActive) {
    await platformDb.insert(platformAudit).values({ action: 'ADMIN_RESET_REQUEST_IGNORED', ip, details: { email } })
    return
  }
  const token = crypto.randomBytes(32).toString('base64url')
  await platformDb.transaction(async (tx) => {
    await tx.update(platformPasswordResets).set({ usedAt: new Date() })
      .where(and(eq(platformPasswordResets.adminId, admin.id), isNull(platformPasswordResets.usedAt)))
    await tx.insert(platformPasswordResets).values({ adminId: admin.id, tokenHash: hash(token), expiresAt: new Date(Date.now() + TTL_MS), ip })
    await tx.insert(platformAudit).values({ action: 'ADMIN_RESET_REQUESTED', adminId: admin.id, ip })
  })
  void sendMail({
    to: admin.email,
    subject: 'Set a new super admin password',
    lines: [
      `Hello ${admin.name},`,
      'Someone (hopefully you) asked to set a new password for your super admin account.',
      `Open this link within 30 minutes: ${platformLink('/platform/reset-password', { token })}`,
      'If you did not ask for this, ignore this e-mail — and consider telling the other super admins.',
    ],
  })
}

export const checkAdminResetToken = async (token: string) => {
  const [row] = await platformDb.select({ id: platformPasswordResets.id }).from(platformPasswordResets)
    .where(and(eq(platformPasswordResets.tokenHash, hash(token)), isNull(platformPasswordResets.usedAt), gt(platformPasswordResets.expiresAt, new Date())))
    .limit(1)
  return !!row
}

export const resetAdminPassword = async (token: string, newPassword: string, ip: string | null) => {
  const [row] = await platformDb
    .select({ resetId: platformPasswordResets.id, adminId: platformAdmins.id, email: platformAdmins.email, name: platformAdmins.name, isActive: platformAdmins.isActive })
    .from(platformPasswordResets)
    .innerJoin(platformAdmins, eq(platformPasswordResets.adminId, platformAdmins.id))
    .where(and(eq(platformPasswordResets.tokenHash, hash(token)), isNull(platformPasswordResets.usedAt), gt(platformPasswordResets.expiresAt, new Date())))
    .limit(1)
  if (!row || !row.isActive) throw new AppError(LINK_INVALID, 400, 'RESET_LINK_INVALID')
  assertPasswordAllowed(newPassword, { email: row.email, name: row.name })
  const passwordHash = await hashPassword(newPassword)

  await platformDb.transaction(async (tx) => {
    const [claimed] = await tx.update(platformPasswordResets).set({ usedAt: new Date() })
      .where(and(eq(platformPasswordResets.id, row.resetId), isNull(platformPasswordResets.usedAt)))
      .returning({ id: platformPasswordResets.id })
    if (!claimed) throw new AppError(LINK_INVALID, 400, 'RESET_LINK_INVALID')
    await tx.update(platformPasswordResets).set({ usedAt: new Date() })
      .where(and(eq(platformPasswordResets.adminId, row.adminId), isNull(platformPasswordResets.usedAt)))
    // tokenVersion + 1: every browser signed in with the old password is signed out
    await tx.update(platformAdmins)
      .set({ passwordHash, tokenVersion: sql`${platformAdmins.tokenVersion} + 1` })
      .where(eq(platformAdmins.id, row.adminId))
    await tx.insert(platformAudit).values({ action: 'ADMIN_PASSWORD_RESET_BY_EMAIL', adminId: row.adminId, ip })
  })

  void sendMail({
    to: row.email,
    subject: 'Your super admin password was changed',
    lines: [
      `Hello ${row.name},`,
      'Your super admin password was just changed and every browser was signed out.',
      'If this was not you, tell the other super admins at once.',
    ],
  })
}
