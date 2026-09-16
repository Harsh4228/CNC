import { Request, Response, NextFunction } from 'express'
import { authService } from '../services/auth.service'
import { success, error, paginated } from '../utils/response'

export const authController = {
  async login(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await authService.login(req.body)
      success(res, result, 'Login successful')
    } catch (err) {
      next(err)
    }
  },

  async refresh(req: Request, res: Response, next: NextFunction) {
    try {
      const { refreshToken } = req.body
      if (!refreshToken) {
        error(res, 'Refresh token required', 400)
        return
      }
      const result = await authService.refresh(refreshToken)
      success(res, result, 'Token refreshed')
    } catch (err) {
      next(err)
    }
  },

  async logout(req: Request, res: Response, next: NextFunction) {
    try {
      const { refreshToken } = req.body
      if (refreshToken) {
        await authService.logout(refreshToken)
      }
      success(res, null, 'Logged out successfully')
    } catch (err) {
      next(err)
    }
  },

  async me(req: Request, res: Response, next: NextFunction) {
    try {
      const user = await authService.getMe(req.user!.userId)
      success(res, user)
    } catch (err) {
      next(err)
    }
  },

  async changePassword(req: Request, res: Response, next: NextFunction) {
    try {
      const { currentPassword, newPassword } = req.body
      await authService.changePassword(req.user!.userId, currentPassword, newPassword)
      success(res, null, 'Password changed successfully')
    } catch (err) {
      next(err)
    }
  },

  async createUser(req: Request, res: Response, next: NextFunction) {
    try {
      const user = await authService.createUser(req.body)
      success(res, user, 'User created', 201)
    } catch (err) {
      next(err)
    }
  },

  async listUsers(req: Request, res: Response, next: NextFunction) {
    try {
      const page = parseInt(req.query.page as string) || 1
      const pageSize = parseInt(req.query.pageSize as string) || 20
      const users = await authService.listUsers(page, pageSize)
      paginated(res, users, users.length, page, pageSize)
    } catch (err) {
      next(err)
    }
  },

  async updateUser(req: Request, res: Response, next: NextFunction) {
    try {
      const user = await authService.updateUser(req.params.id, req.body)
      success(res, user, 'User updated')
    } catch (err) {
      next(err)
    }
  },
}
