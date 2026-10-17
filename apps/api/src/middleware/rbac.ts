import { Request, Response, NextFunction } from 'express'
import { error } from '../utils/response'
import { hasAnyPermission, CUSTOMER_ROLE } from '../modules/access/rolePermissions'

/**
 * Allows the request when the caller's role holds ANY of the permissions (modules/access/permissions.ts).
 * Which role holds what is managed in Admin → Roles & Permissions; ADMIN holds everything.
 */
export const requirePermission = (...permissions: string[]) =>
  (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      error(res, 'Authentication required', 401)
      return
    }
    if (!hasAnyPermission(req.user.role, permissions)) {
      error(res, 'You do not have permission for this', 403)
      return
    }
    next()
  }

/** Fixed role check — only for what is not a permission (e.g. the customer portal). */
export const requireAny = (...roles: string[]) =>
  (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      error(res, 'Authentication required', 401)
      return
    }
    if (!roles.includes(req.user.role)) {
      error(res, 'Insufficient permissions', 403)
      return
    }
    next()
  }

/** Any staff login (every role but the customer portal, built-in or custom) — shared lookups and reads. */
export const requireInternal = (req: Request, res: Response, next: NextFunction): void => {
  if (!req.user) {
    error(res, 'Authentication required', 401)
    return
  }
  if (req.user.role === CUSTOMER_ROLE) {
    error(res, 'Insufficient permissions', 403)
    return
  }
  next()
}
