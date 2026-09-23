import { Request, Response, NextFunction } from 'express'
import { adminService, type AuditLogParams } from './admin.service'
import { paginated, success } from '@/utils/response'

export const adminController = {
  listAuditLogs: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await adminService.listAuditLogs(req.query as unknown as AuditLogParams)
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  getTenantSettings: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await adminService.getTenantSettings())
    } catch (err) { next(err) }
  },

  updateTenantSettings: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const settings = await adminService.updateTenantSettings(req.body, req.user?.userId)
      success(res, settings, 'Settings updated')
    } catch (err) { next(err) }
  },

  getModules: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await adminService.getModules())
    } catch (err) { next(err) }
  },

  updateModules: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await adminService.updateModules(req.body.enabled, req.user?.userId)
      success(res, result, 'Module toggles updated')
    } catch (err) { next(err) }
  },
}
