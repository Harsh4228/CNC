// Self-service "Forgot password" for company staff (OWASP Forgot Password Cheat Sheet):
//  - the answer to a request is always the same, whether the account exists, has an e-mail or not — nobody can
//    find out which logins exist; the e-mail goes out in the background so the answer time does not tell either;
//  - the link carries a random 256-bit token; only its SHA-256 is stored; it works once, for 30 minutes, and a
//    newer request cancels older links;
//  - setting the new password ends every session of the account and the user gets a "password changed" e-mail;
//  - accounts without an e-mail (most shop-floor staff sign in with their employee ID) get a new password from
//    HR / their admin as before — the screens say so. Operators use a tablet PIN, not a password.
import crypto from 'crypto'
import { and, eq, gt, isNull } from 'drizzle-orm'
import { db } from '@/config/database'
import { users, employees, passwordResets } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { hashPassword } from '@/utils/password'
import { assertPasswordAllowed } from '@/utils/passwordPolicy'
import { currentTenant } from '@/platform/context'
import { companyLink } from '@/platform/urls'
import { sendMail } from '@/platform/mailer'
import { loginLookupKey } from './accounts'
import { revokeUserSessions } from './session'
import { auditInTx, auditSafely } from './audit'

const TOKEN_TTL_MS = 30 * 60_000
const hash = (token: string) => crypto.createHash('sha256').update(token).digest('hex')

/** The one answer every request gets. */
export const RESET_REQUESTED_MESSAGE =
  'If this account has an e-mail address, a link to set a new password is on its way — it works for 30 minutes. ' +
  'No e-mail? Ask your HR or administrator to set a new password for you.'

export const requestPasswordReset = async (login: string, ip: string | null) => {
  const key = loginLookupKey(login)
  const [user] = await db
    .select({ id: users.id, email: users.email, role: users.role, isActive: users.isActive, name: employees.name, username: users.username })
    .from(users)
    .leftJoin(employees, eq(users.employeeId, employees.id))
    .where(key.includes('@') ? eq(users.email, key) : eq(users.username, key))
    .limit(1)

  if (!user || !user.isActive || !user.email || user.role === 'OPERATOR' || user.role === 'CUSTOMER') {
    await auditSafely({
      userId: user?.id ?? null, action: 'PASSWORD_RESET_REQUEST_IGNORED', entityType: 'user', entityId: user?.id ?? null, ipAddress: ip,
      newValues: { login: login.trim().slice(0, 100), reason: !user ? 'UNKNOWN' : !user.isActive ? 'INACTIVE' : !user.email ? 'NO_EMAIL' : user.role },
    })
    return
  }

  const token = crypto.randomBytes(32).toString('base64url')
  await db.transaction(async (tx) => {
    // A new link replaces any earlier one
    await tx.update(passwordResets).set({ usedAt: new Date() })
      .where(and(eq(passwordResets.userId, user.id), isNull(passwordResets.usedAt)))
    await tx.insert(passwordResets).values({ userId: user.id, tokenHash: hash(token), expiresAt: new Date(Date.now() + TOKEN_TTL_MS), ip })
    await auditInTx(tx, { userId: user.id, action: 'PASSWORD_RESET_REQUESTED', entityType: 'user', entityId: user.id, ipAddress: ip })
  })

  const company = currentTenant()
  void sendMail({
    to: user.email,
    subject: `Set a new password — ${company.name}`,
    lines: [
      `Hello ${user.name ?? user.username ?? ''},`.replace(/, ,$/, ','),
      `Someone (hopefully you) asked to set a new password for your ${company.name} account${user.username ? ` (${user.username})` : ''}.`,
      `Open this link within 30 minutes: ${companyLink(company.slug, '/reset-password', { token })}`,
      'If you did not ask for this, ignore this e-mail — your password stays as it is.',
    ],
  })
}

/** A reset link that is still usable (for the reset page to say "expired" before the user types anything). */
export const checkResetToken = async (token: string) => {
  const [row] = await db.select({ id: passwordResets.id }).from(passwordResets)
    .where(and(eq(passwordResets.tokenHash, hash(token)), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, new Date())))
    .limit(1)
  return !!row
}

const LINK_INVALID = 'This link has expired or was already used. Ask for a new one.'

export const resetPassword = async (token: string, newPassword: string, ip: string | null) => {
  const [row] = await db
    .select({
      resetId: passwordResets.id, userId: users.id, isActive: users.isActive, username: users.username, email: users.email,
      name: employees.name,
    })
    .from(passwordResets)
    .innerJoin(users, eq(passwordResets.userId, users.id))
    .leftJoin(employees, eq(users.employeeId, employees.id))
    .where(and(eq(passwordResets.tokenHash, hash(token)), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, new Date())))
    .limit(1)
  if (!row || !row.isActive) throw new AppError(LINK_INVALID, 400, 'RESET_LINK_INVALID')

  const company = currentTenant()
  assertPasswordAllowed(newPassword, { username: row.username, email: row.email, name: row.name, company: company.name })
  const passwordHash = await hashPassword(newPassword)

  await db.transaction(async (tx) => {
    // Claims the link: a second use (double submit, replay) finds it used and stops here
    const [claimed] = await tx.update(passwordResets).set({ usedAt: new Date() })
      .where(and(eq(passwordResets.id, row.resetId), isNull(passwordResets.usedAt)))
      .returning({ id: passwordResets.id })
    if (!claimed) throw new AppError(LINK_INVALID, 400, 'RESET_LINK_INVALID')
    await tx.update(passwordResets).set({ usedAt: new Date() })
      .where(and(eq(passwordResets.userId, row.userId), isNull(passwordResets.usedAt)))
    await tx.update(users).set({ passwordHash, mustChangePassword: false, updatedAt: new Date() }).where(eq(users.id, row.userId))
    // Whoever had the old password is signed out everywhere
    await revokeUserSessions(tx, row.userId, 'PASSWORD_RESET')
    await auditInTx(tx, { userId: row.userId, action: 'PASSWORD_RESET_BY_EMAIL', entityType: 'user', entityId: row.userId, ipAddress: ip })
  })

  if (row.email) void notifyPasswordChanged(row.email, row.name ?? row.username)
}

/** "Your password was changed" — the owner learns about a change they did not make. */
export const notifyPasswordChanged = (email: string, name: string | null) => {
  const company = currentTenant()
  return sendMail({
    to: email,
    subject: `Your password was changed — ${company.name}`,
    lines: [
      `Hello ${name ?? ''},`.replace(' ,', ','),
      `The password of your ${company.name} account was just changed, and every other device was signed out.`,
      'If this was not you, tell your administrator at once so they can lock the account and set a new password.',
    ],
  })
}
