import { Router } from 'express'
import { authController } from '@/modules/auth/auth.controller'
import { adminController } from './admin.controller'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import {
  createUserSchema, updateUserSchema, listUsersQuery, userIdParams,
  auditLogsQuery, updateTenantSettingsSchema, updateModulesSchema, emptyQuery, emptyBody,
} from './admin.validators'

const router = Router()

// Each area needs its permission (Admin → Roles & Permissions); ADMIN holds them all
const users = requirePermission('admin.users')
const settings = requirePermission('admin.settings')

// Users (alias to auth user management)
router.get('/users', users, validate({ query: listUsersQuery }), authController.listUsers)
router.post('/users', users, validate({ body: createUserSchema }), authController.createUser)
router.get('/users/:id', users, validate({ params: userIdParams, query: emptyQuery }), authController.getUser)
router.put('/users/:id', users, validate({ params: userIdParams, body: updateUserSchema }), authController.updateUser)
router.post('/users/:id/deactivate', users, validate({ params: userIdParams, body: emptyBody }), authController.deactivateUser)
router.post('/users/:id/reset-password', users, validate({ params: userIdParams, body: emptyBody }), authController.resetPassword)

// Audit Logs
router.get('/audit-logs', requirePermission('admin.audit'), validate({ query: auditLogsQuery }), adminController.listAuditLogs)

// Tenant / System Settings
router.get('/tenant/settings', settings, validate({ query: emptyQuery }), adminController.getTenantSettings)
router.put('/tenant/settings', settings, validate({ body: updateTenantSettingsSchema }), adminController.updateTenantSettings)

// Module Toggles
router.get('/modules', settings, validate({ query: emptyQuery }), adminController.getModules)
router.put('/modules', settings, validate({ body: updateModulesSchema }), adminController.updateModules)

export default router
