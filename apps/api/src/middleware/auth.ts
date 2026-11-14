import { Request, Response, NextFunction } from 'express'
import { verifyAccessToken, JwtPayload } from '../utils/jwt'
import { error } from '../utils/response'
import { sessionState, TOKEN_STALE } from '../modules/auth/session'
import { portalAccessLive } from '../modules/portal/portalAccess'
import { readFilesCookie } from '../modules/auth/sessionCookie'
import { runInTenant, type TenantContext } from '../platform/context'
import { usableTenant } from '../platform/registry'

declare global {
  namespace Express {
    interface Request {
      user?: JwtPayload
    }
  }
}

/** 401 with the machine-readable code the web client acts on (lib/session.ts). */
const unauthorized = (res: Response, message: string, code: string) => {
  res.status(401).json({ success: false, message, code })
}

/** Only /portal/auth issues session-less tokens, and always for the customer portal role. */
const PORTAL_ROLE = 'CUSTOMER'

export type AccessTokenClaims = JwtPayload & { portal?: boolean; customerId?: string }

/** Who a verified access token stands for right now (shared by HTTP requests and socket handshakes). */
export type TokenCheck =
  | { ok: true; kind: 'staff'; sid: string; role: string; stale: boolean }
  | { ok: true; kind: 'portal'; role: string }
  | { ok: false; message: string; code: string }

/**
 * Staff tokens carry their session (sid): it must still be live. `stale` = the role / password state changed
 * since the token was issued (HTTP answers TOKEN_STALE so the browser renews it). Customer-portal tokens have
 * no session: they are accepted only with the CUSTOMER role and while their portal access still exists.
 * Throws when the database cannot be read.
 */
export const checkAccessToken = async (decoded: AccessTokenClaims): Promise<TokenCheck> => {
  if (decoded.sid) {
    const state = await sessionState(decoded.sid)
    if (!state || !state.live) return { ok: false, message: 'You were signed out — sign in again', code: state?.code ?? 'SESSION_REVOKED' }
    const stale = state.role !== decoded.role || state.mustChangePassword !== !!decoded.mustChangePassword
    return { ok: true, kind: 'staff', sid: decoded.sid, role: state.role, stale }
  }
  if (decoded.portal === true && decoded.role === PORTAL_ROLE) {
    if (!(await portalAccessLive(decoded.userId, decoded.customerId))) {
      return { ok: false, message: 'Your portal access has ended — sign in again', code: 'SESSION_REVOKED' }
    }
    return { ok: true, kind: 'portal', role: decoded.role }
  }
  // A staff token from before sessions existed (or a portal flag on a staff role): the browser signs in again
  return { ok: false, message: 'Invalid token', code: 'TOKEN_INVALID' }
}

/**
 * Bearer access token → req.user. Staff tokens carry their session (sid): it must still be live, so a logout,
 * "sign out other devices", deactivation or password reset stops the token at once (checks are cached ~15 s).
 * Customer-portal tokens have no session: they expire, and end when their portal access is removed.
 */
export const authenticate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    unauthorized(res, 'Authentication required', 'TOKEN_MISSING')
    return
  }

  let decoded: AccessTokenClaims
  try {
    decoded = verifyAccessToken(authHeader.substring(7))
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'TokenExpiredError') unauthorized(res, 'Token expired', 'TOKEN_EXPIRED')
    else unauthorized(res, 'Invalid token', 'TOKEN_INVALID')
    return
  }

  let check: TokenCheck
  try {
    check = await checkAccessToken(decoded)
  } catch (err) {
    next(err)
    return
  }
  if (!check.ok) {
    unauthorized(res, check.message, check.code)
    return
  }
  // Role / password state changed since this token was issued: the browser renews it and retries
  if (check.kind === 'staff' && check.stale) {
    unauthorized(res, 'Your account changed — refreshing', TOKEN_STALE)
    return
  }

  // An initial password (new account / HR reset) must be replaced before anything else is allowed
  if (decoded.mustChangePassword && !PASSWORD_CHANGE_ALLOWED.test(req.originalUrl.split('?')[0])) {
    error(res, PASSWORD_CHANGE_REQUIRED, 403)
    return
  }
  req.user = decoded
  next()
}

/**
 * /uploads: drawings, NC programs and PPAP files are opened as plain links, so the access token comes from the
 * files cookie (or a Bearer header). Only a live staff session that has set its password gets a file — a customer
 * portal login, a signed-out session or an expired token gets a 401.
 */
export const requireFileAccess = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const header = req.headers.authorization
  const token = header?.startsWith('Bearer ') ? header.substring(7) : readFilesCookie(req)
  const denied = (message: string) => { res.status(401).type('text/plain').send(message) }
  if (!token) return denied('Sign in to the MES to open this file.')

  let decoded: AccessTokenClaims
  try {
    decoded = verifyAccessToken(token)
  } catch {
    return denied('Your sign-in for files has expired: go back to the MES tab and open the file again.')
  }
  let tenant: TenantContext
  try {
    tenant = await usableTenant(decoded.tid!)
    const check = await runInTenant(tenant, () => checkAccessToken(decoded))
    if (!check.ok || check.kind !== 'staff' || decoded.mustChangePassword) return denied('Sign in to the MES to open this file.')
  } catch (err) {
    return next(err)
  }
  // Each company's files are in UPLOAD_DIR/<company>/; only the company adopted from the single-company install
  // also has its older files directly in UPLOAD_DIR. Anything else is another company's file: not found.
  const parts = req.path.split('/').filter(Boolean)
  const own = parts.length >= 2 && parts[0] === tenant.slug
  const legacy = parts.length === 1 && tenant.legacyRootUploads
  if (!own && !legacy) {
    res.status(404).type('text/plain').send('File not found.')
    return
  }
  next()
}

/** Message the web client recognises to open the "set your password" screen. */
export const PASSWORD_CHANGE_REQUIRED = 'Password change required'
const PASSWORD_CHANGE_ALLOWED = /\/auth\/(me|change-password|set-initial-password|logout)\/?$/
