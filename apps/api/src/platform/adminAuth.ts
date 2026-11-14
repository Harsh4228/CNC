// Super admin sign-in (platform panel). Separate from company logins in every way:
//  - accounts live in the platform database (platform_admins), created with `bun run platform:admin`;
//  - the token is signed with a key derived from JWT_SECRET for this purpose only, so a company token can never
//    pass as a platform token or the reverse;
//  - it travels only in an HttpOnly, SameSite=strict cookie limited to /api/v1/platform (page scripts never see
//    it), and changing requests must also carry X-Requested-With (a cross-site form cannot set that header);
//  - tokenVersion is checked on every request, so a password change or "sign out everywhere" ends old tokens.
import crypto from 'crypto'
import jwt from 'jsonwebtoken'
import { eq } from 'drizzle-orm'
import type { Request, Response, NextFunction, CookieOptions } from 'express'
import { env } from '@/config/env'
import { AppError } from '@/middleware/errorHandler'
import { platformDb } from './db'
import { platformAdmins } from './schema'

const SECRET = crypto.createHmac('sha256', env.JWT_SECRET).update('cnc-platform-admin-v1').digest('base64')
const TTL_SEC = 8 * 3600
export const PLATFORM_COOKIE = 'cnc_platform'

export interface PlatformAdmin { id: string; email: string; name: string }

declare global {
  namespace Express {
    interface Request {
      platformAdmin?: PlatformAdmin
    }
  }
}

const cookieOptions = (): CookieOptions => ({
  httpOnly: true,
  secure: env.AUTH_COOKIE_SECURE ? env.AUTH_COOKIE_SECURE === 'true' : env.NODE_ENV === 'production',
  sameSite: 'strict',
  path: '/api/v1/platform',
})

export const setPlatformCookie = (res: Response, admin: { id: string; tokenVersion: number }) => {
  const token = jwt.sign({ aid: admin.id, ver: admin.tokenVersion }, SECRET, { expiresIn: TTL_SEC, audience: 'platform' })
  res.cookie(PLATFORM_COOKIE, token, { ...cookieOptions(), maxAge: TTL_SEC * 1000 })
}

export const clearPlatformCookie = (res: Response) => res.clearCookie(PLATFORM_COOKIE, cookieOptions())

const readCookie = (req: Request) => {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const eq = part.indexOf('=')
    if (eq > 0 && part.slice(0, eq).trim() === PLATFORM_COOKIE) {
      try { return decodeURIComponent(part.slice(eq + 1).trim()) } catch { return null }
    }
  }
  return null
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

export const requirePlatformAdmin = async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!SAFE_METHODS.has(req.method) && !req.headers['x-requested-with']) {
      throw new AppError('Missing request header', 403)
    }
    const token = readCookie(req)
    if (!token) throw new AppError('Sign in to the admin panel', 401, 'PLATFORM_AUTH')
    let claims: { aid: string; ver: number }
    try {
      claims = jwt.verify(token, SECRET, { audience: 'platform' }) as { aid: string; ver: number }
    } catch {
      clearPlatformCookie(res)
      throw new AppError('Your admin session has ended — sign in again', 401, 'PLATFORM_AUTH')
    }
    const [admin] = await platformDb.select().from(platformAdmins).where(eq(platformAdmins.id, claims.aid)).limit(1)
    if (!admin || !admin.isActive || admin.tokenVersion !== claims.ver) {
      clearPlatformCookie(res)
      throw new AppError('Your admin session has ended — sign in again', 401, 'PLATFORM_AUTH')
    }
    req.platformAdmin = { id: admin.id, email: admin.email, name: admin.name }
    next()
  } catch (err) { next(err) }
}
