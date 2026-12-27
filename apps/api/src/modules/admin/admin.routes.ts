import { Router, type RequestHandler } from 'express'
import { getWorkTimers, saveWorkTimers, saveWorkTimersSchema } from '@/modules/shopfloor/workTimers'
import { userController } from '@/modules/auth/controllers/user.controller'
import { auditLogController as auditLog } from './controllers/auditLog.controller'
import { tenantSettingsController as tenantSettings } from './controllers/tenantSettings.controller'
import { whatsappSettingsController as whatsapp, saveWhatsAppSchema, testWhatsAppSchema } from './whatsappSettings'
import { companyRulesController as companyRules, groupParams } from './companyRules'
import { countersController as counters, setCounterSchema } from './counters'
import { numberingSchema, salaryRulesSchema, attendanceRulesSchema, invoicingSchema, docPrefixSchema, purchaseRulesSchema } from '@/services/companySettings'
import { requireModule } from '@/platform/tenantMiddleware'
import { moduleController as modules } from './controllers/module.controller'
import { requirePermission, requireInternal } from '@/middleware/rbac'
import { uploadFile } from '@/middleware/upload'
import { operatorAvatarController as avatar } from './operatorAvatar'
import { userPhoto } from '@/modules/auth/userPhoto'
import { setupStatus } from './setupStatus'
import { firstWeekStatus } from './firstWeek'
import { loadSampleData, removeSampleData, sampleDataLoaded } from './sampleData'
import { permanentDeleteController, permanentDeleteSchema } from './permanentDelete'
import { requirePasswordConfirmation } from '@/middleware/confirmPassword'
import { resetMfaForUser } from '@/modules/auth/mfa'
import { assertMayManageAccount } from '@/modules/auth/accounts'
import { validate } from '@/middleware/validate'
import { success } from '@/utils/response'
import { getStopReasons, saveStopReasons, saveStopReasonsSchema } from '@/modules/shopfloor/stopReasons'
import {
  createUserSchema, nextCodeQuery, checkCodeQuery, updateUserSchema, listUsersQuery, userIdParams,
  auditLogsQuery, updateTenantSettingsSchema, updateModulesSchema, emptyQuery, emptyBody,
} from './admin.validation'

import { aiUsageController, aiUsageQuery } from './aiUsage'
const router = Router()

// Each area needs its permission (Admin → Roles & Permissions); ADMIN holds them all
const users = requirePermission('admin.users')
const settings = requirePermission('admin.settings')

// Users (alias to auth user management)
router.get('/users', users, validate({ query: listUsersQuery }), userController.listUsers)
router.get('/users/next-code', users, validate({ query: nextCodeQuery }), userController.nextCode)
router.get('/users/check-code', users, validate({ query: checkCodeQuery }), userController.checkCode)
router.post('/users', users, validate({ body: createUserSchema }), userController.createUser)
router.get('/users/:id', users, validate({ params: userIdParams, query: emptyQuery }), userController.getUser)
router.put('/users/:id', users, validate({ params: userIdParams, body: updateUserSchema }), userController.updateUser)
router.post('/users/:id/deactivate', users, validate({ params: userIdParams, body: emptyBody }), userController.deactivateUser)
router.post('/users/:id/reset-password', users, validate({ params: userIdParams, body: emptyBody }), userController.resetPassword)
// Lost phone: switch the user's two-step sign-in off (they set it up again); their sessions end
router.post('/users/:id/mfa-reset', users, validate({ params: userIdParams, body: emptyBody }), async (req, res, next) => {
  try {
    await assertMayManageAccount({ userId: req.user!.userId, role: req.user!.role, ip: req.ip }, req.params.id)
    await resetMfaForUser(req.params.id, req.user!.userId, req.ip ?? null)
    success(res, null, 'Two-step sign-in reset — they can sign in with their password and set it up again')
  } catch (err) { next(err) }
})
router.post('/users/:id/photo', users, ...uploadFile, validate({ params: userIdParams }), userPhoto.upload)
router.delete('/users/:id/photo', users, validate({ params: userIdParams }), userPhoto.remove)

// Audit Logs
router.get('/audit-logs', requirePermission('admin.audit'), validate({ query: auditLogsQuery }), auditLog.list)

// Tenant / System Settings
// The profile picture on every operator's badge: any staff may read it, admins set it
router.get('/operator-avatar', requireInternal, validate({ query: emptyQuery }), avatar.get)
router.post('/operator-avatar', settings, ...uploadFile, validate({ body: emptyBody }), avatar.upload)
router.delete('/operator-avatar', settings, validate({ query: emptyQuery }), avatar.remove)
// New company's setup checklist (dashboard card for its admin)
router.get('/setup-status', settings, validate({ query: emptyQuery }), async (_req, res, next) => {
  try { success(res, await setupStatus()) } catch (err) { next(err) }
})
// Company rules: document numbering, salary, attendance, invoicing (services/companySettings.ts)
router.get('/company-rules', settings, validate({ query: emptyQuery }), companyRules.get)
router.put('/company-rules/numbering', settings, validate({ body: numberingSchema }), companyRules.saveNumbering)
router.put('/company-rules/doc-prefix', settings, validate({ body: docPrefixSchema }), companyRules.saveDocPrefix)
router.put('/company-rules/purchase', settings, validate({ body: purchaseRulesSchema }), companyRules.savePurchase)
router.put('/company-rules/salary', settings, validate({ body: salaryRulesSchema }), companyRules.saveSalary)
router.put('/company-rules/attendance', settings, validate({ body: attendanceRulesSchema }), companyRules.saveAttendance)
router.put('/company-rules/invoicing', settings, validate({ body: invoicingSchema }), companyRules.saveInvoicing)
// What the company's AI use cost this month (tokens, ₹ billed, budget) — never our provider or cost
router.get('/ai-usage', settings, validate({ query: aiUsageQuery }), aiUsageController.report)
router.delete('/company-rules/:group', settings, validate({ params: groupParams }), companyRules.reset)
// Auto counters: where every running number has reached; set one back only past numbers that no longer exist
router.get('/counters', settings, validate({ query: emptyQuery }), counters.list)
router.put('/counters', settings, validate({ body: setCounterSchema }), counters.set)

// WhatsApp alerts (module "whatsapp"): settings, test message, message log
router.get('/whatsapp', settings, requireModule('whatsapp'), validate({ query: emptyQuery }), whatsapp.get)
router.put('/whatsapp', settings, requireModule('whatsapp'), validate({ body: saveWhatsAppSchema }), whatsapp.save)
router.post('/whatsapp/test', settings, requireModule('whatsapp'), validate({ body: testWhatsAppSchema }), whatsapp.test)
router.get('/whatsapp/messages', settings, requireModule('whatsapp'), validate({ query: emptyQuery }), whatsapp.messages)

// Onboarding: the first-week checklist, and sample data a trial company can load / remove
router.get('/first-week', settings, validate({ query: emptyQuery }), async (_req, res, next) => {
  try { success(res, { ...(await firstWeekStatus()), sampleData: await sampleDataLoaded() }) } catch (err) { next(err) }
})
router.post('/sample-data', settings, validate({ body: emptyBody }), async (req, res, next) => {
  try { success(res, await loadSampleData(req.user?.userId), 'Sample data loaded — look for the records marked (sample)') } catch (err) { next(err) }
})
router.delete('/sample-data', settings, validate({ query: emptyQuery }), async (req, res, next) => {
  try {
    const r = await removeSampleData(req.user?.userId)
    success(res, r, r.deactivated ? `Sample data removed; ${r.deactivated} record(s) already used were switched off instead` : 'Sample data removed')
  } catch (err) { next(err) }
})
router.get('/tenant/settings', settings, validate({ query: emptyQuery }), tenantSettings.get)
router.put('/tenant/settings', settings, validate({ body: updateTenantSettingsSchema }), tenantSettings.update)

// Machine pause / stop reasons (operator popup)
router.put('/stop-reasons', settings, validate({ body: saveStopReasonsSchema }), async (req, res, next) => {
  try {
    await saveStopReasons(req.body.reasons, req.user?.userId)
    success(res, await getStopReasons(), 'Stop reasons saved')
  } catch (err) { next(err) }
})

// Work timer buttons of the operator's job screen
router.put('/work-timers', settings, validate({ body: saveWorkTimersSchema }), async (req, res, next) => {
  try {
    await saveWorkTimers(req.body.timers, req.user?.userId)
    success(res, await getWorkTimers(), 'Work timers saved')
  } catch (err) { next(err) }
})

// Module Toggles
router.get('/modules', settings, validate({ query: emptyQuery }), modules.get)
router.put('/modules', settings, validate({ body: updateModulesSchema }), modules.update)

// Permanent delete of one or many records of a list (Admin; password again; records in use are kept)
router.post('/permanent-delete/preview', requirePermission('admin.permanentDelete'), validate({ body: permanentDeleteSchema }), permanentDeleteController.preview)
router.post('/permanent-delete', requirePermission('admin.permanentDelete'), requirePasswordConfirmation, validate({ body: permanentDeleteSchema }), permanentDeleteController.run)

export default router
