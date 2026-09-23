import { Request, Response, NextFunction } from 'express'
import { error } from '../utils/response'
import type { Role } from '../db/schema'

/** Every staff role — i.e. everyone except external CUSTOMER logins. */
export const INTERNAL_ROLES: readonly Role[] = [
  'ADMIN', 'MANAGER', 'OPERATOR', 'QUALITY', 'STORE_KEEPER', 'FINANCE', 'HR', 'SAFETY',
]

export const requireRole = (...roles: Role[]) =>
  (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      error(res, 'Authentication required', 401)
      return
    }
    if (!roles.includes(req.user.role as Role)) {
      error(res, 'Insufficient permissions', 403)
      return
    }
    next()
  }

export const requireAny = (...roles: Role[]) =>
  (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      error(res, 'Authentication required', 401)
      return
    }
    if (!roles.some(r => r === req.user!.role)) {
      error(res, 'Insufficient permissions', 403)
      return
    }
    next()
  }

/** Any authenticated staff member (blocks CUSTOMER logins from internal data). */
export const requireInternal = requireAny(...INTERNAL_ROLES)
