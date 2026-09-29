import { Request, Response, NextFunction } from 'express'
import { authService, type ListUsersParams } from './auth.service'
import { success, paginated } from '@/utils/response'

export const authController = {
  login: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await authService.login(req.body)
      success(res, result, 'Login successful')
    } catch (err) { next(err) }
  },

  refresh: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await authService.refresh(req.body.refreshToken)
      success(res, result, 'Token refreshed')
    } catch (err) { next(err) }
  },

  logout: async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.body.refreshToken) await authService.logout(req.body.refreshToken)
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
      // New tokens: the old ones may carry the must-change flag, and other sessions were ended
      const tokens = await authService.changePassword(req.user!.userId, currentPassword, newPassword)
      success(res, tokens, 'Password changed successfully')
    } catch (err) { next(err) }
  },

  setInitialPassword: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tokens = await authService.setInitialPassword(req.user!.userId, req.body.newPassword)
      success(res, tokens, 'Password set')
    } catch (err) { next(err) }
  },

  createUser: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await authService.createUser(req.body)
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
      const user = await authService.updateUser(req.params.id, req.body, req.user!.userId)
      success(res, user, 'User updated')
    } catch (err) { next(err) }
  },

  deactivateUser: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await authService.deactivateUser(req.params.id, req.user!.userId)
      success(res, user, 'User deactivated')
    } catch (err) { next(err) }
  },

  resetPassword: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await authService.resetPassword(req.params.id)
      success(res, result, 'Password reset — share the temporary password with the user')
    } catch (err) { next(err) }
  },
}
