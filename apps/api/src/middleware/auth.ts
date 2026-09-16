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

  try {
    const decoded = verifyAccessToken(token)
    req.user = decoded
    next()
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'TokenExpiredError') {
      error(res, 'Token expired', 401)
    } else {
      error(res, 'Invalid token', 401)
    }
  }
}
