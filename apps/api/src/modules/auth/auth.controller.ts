import { Request, Response, NextFunction } from 'express'
import { authService, type ListUsersParams } from './auth.service'
import { success, paginated } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import { readSessionCookie, setSessionCookie, clearSessionCookie } from './sessionCookie'
import { NO_SESSION } from './session.service'

/** Sets the (rotated) refresh-token cookie and returns the rest for the JSON body — the token never goes in it. */
const withCookie = <T extends { refreshToken: string | null; session: { expiresAt: string } }>(res: Response, result: T) => {
  const { refreshToken, ...body } = result
  if (refreshToken) setSessionCookie(res, refreshToken, new Date(result.session.expiresAt))
  return body
}

const accountActor = (req: Request) => ({ userId: req.user!.userId, role: req.user!.role, ip: req.ip ?? null })

/** Session of the signed-in request (access tokens of staff logins carry it). */
const sessionIdOf = (req: Request) => {
  if (!req.user?.sid) throw new AppError('This action needs a staff sign-in', 400, NO_SESSION)
  return req.user.sid
}

export const authController = {
  login: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await authService.login(req.body, {
        userAgent: req.get('user-agent') ?? null,
        ip: req.ip ?? null,
        previousRefreshToken: readSessionCookie(req),
      })
      success(res, withCookie(res, result), 'Login successful')
    } catch (err) { next(err) }
  },

  refresh: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await authService.refresh(readSessionCookie(req))
      success(res, withCookie(res, result), 'Token refreshed')
    } catch (err) {
      // A dead session's cookie is useless — drop it so the browser stops sending it
      if (err instanceof AppError && err.statusCode === 401) clearSessionCookie(res)
      next(err)
    }
  },

  logout: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await authService.logout(readSessionCookie(req))
      clearSessionCookie(res)
      success(res, null, 'Logged out successfully')
    } catch (err) { next(err) }
  },

  me: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await authService.getMe(req.user!.userId))
    } catch (err) { next(err) }
  },

  changePassword: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { currentPassword, newPassword } = req.body
      // New access token (the old one may carry the must-change flag); other devices were signed out
      const result = await authService.changePassword(req.user!.userId, sessionIdOf(req), currentPassword, newPassword)
      success(res, result, 'Password changed successfully')
    } catch (err) { next(err) }
  },

  setInitialPassword: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await authService.setInitialPassword(req.user!.userId, sessionIdOf(req), req.body.newPassword)
      success(res, result, 'Password set')
    } catch (err) { next(err) }
  },

  listSessions: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await authService.listSessions(req.user!.userId, req.user!.sid))
    } catch (err) { next(err) }
  },

  revokeSession: async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.params.id === req.user!.sid) throw new AppError('Use Sign out to end this session', 400)
      await authService.revokeSession(req.user!.userId, req.params.id)
      success(res, null, 'Device signed out')
    } catch (err) { next(err) }
  },

  revokeOtherSessions: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await authService.revokeOtherSessions(req.user!.userId, sessionIdOf(req))
      success(res, null, 'Signed out of all other devices')
    } catch (err) { next(err) }
  },

  createUser: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await authService.createUser(req.body, accountActor(req))
      success(res, user, 'User created', 201)
    } catch (err) { next(err) }
  },

  listUsers: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await authService.listUsers(req.query as unknown as ListUsersParams)
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  getUser: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await authService.getUser(req.params.id))
    } catch (err) { next(err) }
  },

  updateUser: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await authService.updateUser(req.params.id, req.body, accountActor(req))
      success(res, user, 'User updated')
    } catch (err) { next(err) }
  },

  deactivateUser: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await authService.deactivateUser(req.params.id, accountActor(req))
      success(res, user, 'User deactivated')
    } catch (err) { next(err) }
  },

  resetPassword: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await authService.resetPassword(req.params.id, accountActor(req))
      success(res, result, 'Password reset — share the temporary password with the user')
    } catch (err) { next(err) }
  },
}
