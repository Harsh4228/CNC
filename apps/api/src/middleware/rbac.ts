import { Request, Response, NextFunction } from 'express'
import { error } from '../utils/response'
import type { Role } from '../db/schema'

export const requireRole = (...roles: Role[]) => {
  return (req: Request, res: Response, next: NextFunction): void => {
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
}

export const requireAny = (...roles: Role[]) => {
  return (req: Request, res: Response, next: NextFunction): void => {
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
}
