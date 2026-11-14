import jwt from 'jsonwebtoken'
import { env } from '../config/env'
import { currentTenant } from '../platform/context'

export interface JwtPayload {
  userId: string
  email: string | null
  username?: string | null
  role: string
  /** Logged in with an initial password: only /auth/me, change-password and logout are allowed */
  mustChangePassword?: boolean
  /** Login session (user_sessions.id); absent on customer-portal tokens */
  sid?: string
  /** Company (tenant slug) the token belongs to — set when signing, from the request's company */
  tid?: string
}

/** Company tokens carry this audience; platform (super admin) tokens are signed with another key altogether. */
const AUDIENCE = 'tenant'

export const generateAccessToken = (payload: JwtPayload): string =>
  jwt.sign({ ...payload, tid: currentTenant().slug }, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],
    audience: AUDIENCE,
  })

/** Customer portal: no session to refresh from, so the token itself lasts the portal visit. */
export const generatePortalToken = (payload: JwtPayload): string =>
  jwt.sign({ ...payload, tid: currentTenant().slug }, env.JWT_SECRET, {
    expiresIn: env.PORTAL_TOKEN_EXPIRES_IN as jwt.SignOptions['expiresIn'],
    audience: AUDIENCE,
  })

/** Verifies a company token (signature, expiry, audience). Tokens from before companies existed are refused. */
export const verifyAccessToken = (token: string): JwtPayload & { tid: string } => {
  const decoded = jwt.verify(token, env.JWT_SECRET, { audience: AUDIENCE }) as JwtPayload
  if (!decoded.tid) throw new jwt.JsonWebTokenError('token has no company')
  return decoded as JwtPayload & { tid: string }
}

/** Expiry of a token we just signed (ms since epoch), so the browser can renew it ahead of time. */
export const tokenExpiresAt = (token: string): number => {
  const decoded = jwt.decode(token) as { exp?: number } | null
  return (decoded?.exp ?? 0) * 1000
}

/** '7d' / '12h' / '30m' / '45s' (or plain seconds) → milliseconds; `fallback` when the text is not understood. */
export const durationMs = (text: string, fallback: number): number => {
  const m = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)?$/i.exec(text.trim())
  if (!m) return fallback
  const unit = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[(m[2] ?? 's').toLowerCase() as 'ms' | 's' | 'm' | 'h' | 'd']
  return Number(m[1]) * unit
}
