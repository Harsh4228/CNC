import { Router } from 'express'
import { authController } from './controllers/auth.controller'
import { userController } from './controllers/user.controller'
import { tabletAuthController } from './controllers/tabletAuth.controller'
import { authenticate } from '@/middleware/auth'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { requestPasswordReset, resetPassword, checkResetToken, RESET_REQUESTED_MESSAGE } from './passwordReset'
import { success } from '@/utils/response'
import {
  forgotPasswordSchema, resetPasswordSchema, resetTokenQuery,
  loginSchema, tabletLoginSchema, sessionBodySchema, changePasswordSchema, setInitialPasswordSchema,
  createUserSchema, updateUserSchema, listUsersQuery, userIdParams, emptyQuery,
} from './auth.validation'

const router = Router()

router.post('/login', validate({ body: loginSchema }), authController.login)
router.post('/refresh', validate({ body: sessionBodySchema }), authController.refresh)
// Forgot password (no sign-in): same answer for every login; the e-mailed link sets a new password once
router.post('/forgot-password', validate({ body: forgotPasswordSchema }), async (req, res, next) => {
  try {
    await requestPasswordReset(req.body.login, req.ip ?? null)
    success(res, null, RESET_REQUESTED_MESSAGE)
  } catch (err) { next(err) }
})
router.get('/reset-password', validate({ query: resetTokenQuery }), async (req, res, next) => {
  try { success(res, { valid: await checkResetToken(String(req.query.token)) }) } catch (err) { next(err) }
})
router.post('/reset-password', validate({ body: resetPasswordSchema }), async (req, res, next) => {
  try {
    await resetPassword(req.body.token, req.body.newPassword, req.ip ?? null)
    success(res, null, 'Password set — sign in with your new password')
  } catch (err) { next(err) }
})
router.post('/logout', validate({ body: sessionBodySchema }), authController.logout)
// Signed-in devices (Profile): list, sign out one, keep only this device
router.get('/sessions', authenticate, validate({ query: emptyQuery }), authController.listSessions)
router.post('/sessions/revoke-others', authenticate, validate({ body: sessionBodySchema }), authController.revokeOtherSessions)
router.delete('/sessions/:id', authenticate, validate({ params: userIdParams }), authController.revokeSession)
router.get('/me', authenticate, validate({ query: emptyQuery }), authController.me)
// The web client POSTs; PUT kept for API compatibility
router.put('/change-password', authenticate, validate({ body: changePasswordSchema }), authController.changePassword)
router.post('/change-password', authenticate, validate({ body: changePasswordSchema }), authController.changePassword)
// First login / after an HR reset: only the new password (allowed while the account has an initial password)
router.post('/set-initial-password', authenticate, validate({ body: setInitialPasswordSchema }), authController.setInitialPassword)
router.post('/users', authenticate, requirePermission('admin.users'), validate({ body: createUserSchema }), userController.createUser)
router.get('/users', authenticate, requirePermission('admin.users'), validate({ query: listUsersQuery }), userController.listUsers)
router.put('/users/:id', authenticate, requirePermission('admin.users'), validate({ params: userIdParams, body: updateUserSchema }), userController.updateUser)

router.get('/tablet/machines',  validate({ query: emptyQuery }), tabletAuthController.listMachines)
router.get('/tablet/operators', validate({ query: emptyQuery }), tabletAuthController.listOperators)
router.post('/tablet/login', validate({ body: tabletLoginSchema }), tabletAuthController.tabletLogin)

export default router
