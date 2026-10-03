import { Request, Response, NextFunction } from 'express'
import { verifyAccessToken, JwtPayload } from '../utils/jwt'
import { error } from '../utils/response'
import { sessionState, TOKEN_STALE } from '../modules/auth/session.service'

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

/**
 * Bearer access token → req.user. Staff tokens carry their session (sid): it must still be live, so a logout,
 * "sign out other devices", deactivation or password reset stops the token at once (checks are cached ~15 s).
 * Customer-portal tokens have no session (they simply expire).
 */
export const authenticate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    unauthorized(res, 'Authentication required', 'TOKEN_MISSING')
    return
  }

  let decoded: JwtPayload & { portal?: boolean }
  try {
    decoded = verifyAccessToken(authHeader.substring(7))
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'TokenExpiredError') unauthorized(res, 'Token expired', 'TOKEN_EXPIRED')
    else unauthorized(res, 'Invalid token', 'TOKEN_INVALID')
    return
  }

  if (decoded.sid) {
    try {
      const state = await sessionState(decoded.sid)
      if (!state || !state.live) {
        unauthorized(res, 'You were signed out — sign in again', state?.code ?? 'SESSION_REVOKED')
        return
      }
      // Role / password state changed since this token was issued: the browser renews it and retries
      if (state.role !== decoded.role || state.mustChangePassword !== !!decoded.mustChangePassword) {
        unauthorized(res, 'Your account changed — refreshing', TOKEN_STALE)
        return
      }
    } catch (err) {
      next(err)
      return
    }
  } else if (!decoded.portal) {
    // A staff token from before sessions existed: the browser falls back to signing in again
    unauthorized(res, 'Invalid token', 'TOKEN_INVALID')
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

/** Message the web client recognises to open the "set your password" screen. */
export const PASSWORD_CHANGE_REQUIRED = 'Password change required'
const PASSWORD_CHANGE_ALLOWED = /\/auth\/(me|change-password|set-initial-password|logout)\/?$/
