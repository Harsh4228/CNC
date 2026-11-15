// Re-confirmation before deleting sensitive master data (machines, items, customers…): the signed-in user types
// their own password again (OWASP ASVS 4.2 / "step-up" re-authentication). It travels in the
// X-Confirm-Password header — DELETE requests have no body, and request headers are never logged — and is
// checked on the server, so the web app cannot skip it. Wrong passwords are counted per user (5 / 15 min) and
// audited.
import type { Request, Response, NextFunction } from 'express'
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { users } from '@/db/schema'
import { comparePassword } from '@/utils/password'
import { AppError } from './errorHandler'
import { auditSafely } from '@/modules/auth/audit'
import { currentTenant } from '@/platform/context'

export const CONFIRM_PASSWORD_HEADER = 'x-confirm-password'
export const PASSWORD_CONFIRMATION_REQUIRED = 'PASSWORD_CONFIRMATION_REQUIRED'

const WINDOW_MS = 15 * 60_000
const MAX_WRONG = 5
/** company:user → wrong tries in the current window */
const wrong = new Map<string, { count: number; since: number }>()

export const requirePasswordConfirmation = async (req: Request, _res: Response, next: NextFunction) => {
  try {
    const userId = req.user?.userId
    if (!userId) throw new AppError('Authentication required', 401)
    const key = `${currentTenant().slug}:${userId}`
    const w = wrong.get(key)
    if (w && Date.now() - w.since < WINDOW_MS && w.count >= MAX_WRONG) {
      throw new AppError('Too many wrong passwords — wait 15 minutes and try again', 429)
    }
    const raw = req.get(CONFIRM_PASSWORD_HEADER)
    // The browser sends it URI-encoded (headers are Latin-1 only; passwords may contain any character)
    let password = ''
    try { password = raw ? decodeURIComponent(raw) : '' } catch { password = '' }
    if (!password) throw new AppError('Enter your password to confirm', 403, PASSWORD_CONFIRMATION_REQUIRED)

    const [u] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, userId)).limit(1)
    if (!u || !(await comparePassword(password, u.passwordHash))) {
      const cur = w && Date.now() - w.since < WINDOW_MS ? w : { count: 0, since: Date.now() }
      wrong.set(key, { count: cur.count + 1, since: cur.since })
      await auditSafely({ userId, action: 'DELETE_CONFIRM_FAILED', entityType: 'user', entityId: userId, ipAddress: req.ip ?? null, newValues: { path: req.originalUrl.split('?')[0] } })
      throw new AppError('Password is not right — nothing was deleted', 403, PASSWORD_CONFIRMATION_REQUIRED)
    }
    wrong.delete(key)
    next()
  } catch (err) { next(err) }
}
