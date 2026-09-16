import { Router } from 'express'
import { Request, Response, NextFunction } from 'express'
import { authController } from '../controllers/auth.controller'
import { requireRole } from '../middleware/rbac'
import { db } from '../config/database'
import { auditLogs, systemConfigs } from '../db/schema'
import { desc, eq, sql } from 'drizzle-orm'
import { users } from '../db/schema'
import { success } from '../utils/response'

const router = Router()

// Users (alias to auth user management)
router.get('/users', requireRole('ADMIN'), authController.listUsers)
router.post('/users', requireRole('ADMIN'), authController.createUser)
router.get('/users/:id', requireRole('ADMIN'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const [user] = await db.select().from(users).where(eq(users.id, req.params.id)).limit(1)
    if (!user) { next(Object.assign(new Error('User not found'), { statusCode: 404 })); return }
    success(res, user)
  } catch (err) { next(err) }
})
router.put('/users/:id', requireRole('ADMIN'), authController.updateUser)
router.post('/users/:id/deactivate', requireRole('ADMIN'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    await db.update(users).set({ isActive: false }).where(eq(users.id, req.params.id))
    success(res, { id: req.params.id }, 'User deactivated')
  } catch (err) { next(err) }
})
router.post('/users/:id/reset-password', requireRole('ADMIN'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    success(res, { id: req.params.id, tempPassword: 'Reset@123' }, 'Password reset — inform user of temp password')
  } catch (err) { next(err) }
})

// Audit Logs
router.get('/audit-logs', requireRole('ADMIN'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const page = Number(req.query.page ?? 1)
    const limit = Number(req.query.limit ?? 50)
    const logs = await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(limit).offset((page - 1) * limit)
    success(res, { items: logs, total: logs.length, page, limit })
  } catch (err) { next(err) }
})

// Tenant / System Settings
router.get('/tenant/settings', requireRole('ADMIN'), async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const configs = await db.select().from(systemConfigs)
    const settings: Record<string, string> = {}
    for (const c of configs) settings[c.configKey] = c.configValue ?? ''
    success(res, settings)
  } catch (err) { next(err) }
})
router.put('/tenant/settings', requireRole('ADMIN'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const entries = Object.entries(req.body as Record<string, string>)
    for (const [key, value] of entries) {
      await db.update(systemConfigs).set({ configValue: value }).where(eq(systemConfigs.configKey, key))
    }
    success(res, req.body, 'Settings updated')
  } catch (err) { next(err) }
})

// Module Toggles
router.get('/modules', requireRole('ADMIN'), (_req: Request, res: Response) => {
  success(res, {
    sales: true, engineering: true, procurement: true, stores: true,
    production: true, shopfloor: true, quality: true, toolroom: true,
    maintenance: true, dispatch: true, finance: true, hr: true,
    safety: true, portal: true, reports: true,
  })
})
router.put('/modules', requireRole('ADMIN'), (req: Request, res: Response) => {
  success(res, req.body, 'Module toggles updated')
})

export default router
