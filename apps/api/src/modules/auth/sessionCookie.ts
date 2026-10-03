// The refresh token travels only in this HttpOnly cookie: page scripts cannot read it (XSS), and it is sent only
// to the auth endpoints that need it (path), never to other sites (SameSite).
import type { Request, Response, CookieOptions } from 'express'
import { env } from '@/config/env'

export const SESSION_COOKIE = 'cnc_session'

const options = (): CookieOptions => ({
  httpOnly: true,
  secure: env.AUTH_COOKIE_SECURE
    ? env.AUTH_COOKIE_SECURE === 'true'
    : env.NODE_ENV === 'production' || env.AUTH_COOKIE_SAMESITE === 'none',
  sameSite: env.AUTH_COOKIE_SAMESITE,
  path: '/api/v1/auth',
})

export const setSessionCookie = (res: Response, refreshToken: string, expiresAt: Date) => {
  res.cookie(SESSION_COOKIE, refreshToken, { ...options(), expires: expiresAt })
}

export const clearSessionCookie = (res: Response) => {
  res.clearCookie(SESSION_COOKIE, options())
}

export const readSessionCookie = (req: Request): string | null => {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const eq = part.indexOf('=')
    if (eq > 0 && part.slice(0, eq).trim() === SESSION_COOKIE) {
      try { return decodeURIComponent(part.slice(eq + 1).trim()) } catch { return null }
    }
  }
  return null
}
