import { Request, Response, NextFunction } from 'express'
import { verifyAccessToken, JwtPayload } from '../utils/jwt'
import { error } from '../utils/response'

declare global {
  namespace Express {
    interface Request {
      user?: JwtPayload
    }
  }
}

export const authenticate = (req: Request, res: Response, next: NextFunction): void => {
  const authHeader = req.headers.authorization

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    error(res, 'Authentication required', 401)
    return
  }

  const token = authHeader.substring(7)

  let decoded: JwtPayload
  try {
    decoded = verifyAccessToken(token)
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'TokenExpiredError') {
      error(res, 'Token expired', 401)
    } else {
      error(res, 'Invalid token', 401)
    }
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
