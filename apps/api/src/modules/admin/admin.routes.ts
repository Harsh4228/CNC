import { Router } from 'express'
import { authController } from '@/modules/auth/auth.controller'
import { adminController } from './admin.controller'
import { requireRole } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  createUserSchema, updateUserSchema, listUsersQuery, userIdParams,
  auditLogsQuery, updateTenantSettingsSchema, updateModulesSchema, emptyQuery, emptyBody,
} from './admin.validators'

const router = Router()

// Every admin route is ADMIN-only
router.use(requireRole('ADMIN'))

// Users (alias to auth user management)
router.get('/users', validate({ query: listUsersQuery }), authController.listUsers)
router.post('/users', validate({ body: createUserSchema }), authController.createUser)
router.get('/users/:id', validate({ params: userIdParams, query: emptyQuery }), authController.getUser)
router.put('/users/:id', validate({ params: userIdParams, body: updateUserSchema }), authController.updateUser)
router.post('/users/:id/deactivate', validate({ params: userIdParams, body: emptyBody }), authController.deactivateUser)
router.post('/users/:id/reset-password', validate({ params: userIdParams, body: emptyBody }), authController.resetPassword)

// Audit Logs
router.get('/audit-logs', validate({ query: auditLogsQuery }), adminController.listAuditLogs)

// Tenant / System Settings
router.get('/tenant/settings', validate({ query: emptyQuery }), adminController.getTenantSettings)
router.put('/tenant/settings', validate({ body: updateTenantSettingsSchema }), adminController.updateTenantSettings)

// Module Toggles
router.get('/modules', validate({ query: emptyQuery }), adminController.getModules)
router.put('/modules', validate({ body: updateModulesSchema }), adminController.updateModules)

export default router
