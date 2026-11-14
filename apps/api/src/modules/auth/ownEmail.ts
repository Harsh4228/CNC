// A user's own e-mail address (Profile → E-mail for password resets). Staff mostly sign in with an employee ID
// and have no e-mail; without one, "Forgot password" cannot send them a link. Changing it needs the current
// password (someone at an unlocked PC must not redirect the reset link), and the old address is told.
import { and, eq, ne } from 'drizzle-orm'
import { db } from '@/config/database'
import { users, employees } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { comparePassword } from '@/utils/password'
import { currentTenant } from '@/platform/context'
import { sendMail } from '@/platform/mailer'
import { auditSafely } from './audit'

export const setOwnEmail = async (userId: string, rawEmail: string, password: string, ip: string | null) => {
  const email = rawEmail.trim().toLowerCase() || null
  const [u] = await db.select({ passwordHash: users.passwordHash, email: users.email, role: users.role, name: employees.name, username: users.username })
    .from(users).leftJoin(employees, eq(users.employeeId, employees.id)).where(eq(users.id, userId)).limit(1)
  if (!u) throw new AppError('User not found', 404)
  if (u.role === 'OPERATOR') throw new AppError('Operators sign in with a tablet PIN — ask your supervisor or HR for a new PIN', 400)
  if (!(await comparePassword(password, u.passwordHash))) throw new AppError('Password is not right', 400)
  if (email === u.email) return { email }
  if (email) {
    const [taken] = await db.select({ id: users.id }).from(users).where(and(eq(users.email, email), ne(users.id, userId))).limit(1)
    if (taken) throw new AppError('Another login of this company already uses this e-mail', 409)
  }
  await db.update(users).set({ email, updatedAt: new Date() }).where(eq(users.id, userId))
  await auditSafely({ userId, action: 'OWN_EMAIL_CHANGED', entityType: 'user', entityId: userId, ipAddress: ip, oldValues: { email: u.email }, newValues: { email } })
  if (u.email) {
    void sendMail({
      to: u.email,
      subject: `Your e-mail was changed — ${currentTenant().name}`,
      lines: [
        `Hello ${u.name ?? u.username ?? ''},`,
        `The e-mail of your ${currentTenant().name} account was changed${email ? ` to ${email}` : ' (removed)'}. Password-reset links now go ${email ? 'there' : 'nowhere'}.`,
        'If this was not you, tell your administrator at once.',
      ],
    })
  }
  return { email }
}
