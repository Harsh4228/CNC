import { Router } from 'express'
import { authController } from './controllers/auth.controller'
import { userController } from './controllers/user.controller'
import { tabletAuthController } from './controllers/tabletAuth.controller'
import { authenticate } from '@/middleware/auth'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { requestPasswordReset, resetPassword, checkResetToken, RESET_REQUESTED_MESSAGE } from './passwordReset'
import { success } from '@/utils/response'
import { setOwnEmail } from './ownEmail'
import { mfaStatus, startMfaSetup, enableMfa, disableMfa, regenerateRecoveryCodes } from './mfa'
import {
  ownEmailSchema, forgotPasswordSchema, resetPasswordSchema, resetTokenQuery, loginMfaSchema, mfaCodeSchema, mfaPasswordSchema,
  loginSchema, tabletLoginSchema, takeoverIdParams, takeoverAnswerSchema, sessionBodySchema, changePasswordSchema, setInitialPasswordSchema,
  createUserSchema, updateUserSchema, listUsersQuery, userIdParams, emptyQuery,
} from './auth.validation'

const router = Router()

router.post('/login', validate({ body: loginSchema }), authController.login)
router.post('/login/mfa', validate({ body: loginMfaSchema }), authController.loginMfa)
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
// The user's own e-mail (Profile) — where "Forgot password" sends the link
router.post('/me/email', authenticate, validate({ body: ownEmailSchema }), async (req, res, next) => {
  try { success(res, await setOwnEmail(req.user!.userId, req.body.email, req.body.password, req.ip ?? null), 'E-mail saved') } catch (err) { next(err) }
})
// Two-step sign-in of the signed-in user (Profile)
router.get('/mfa', authenticate, validate({ query: emptyQuery }), async (req, res, next) => {
  try { success(res, await mfaStatus(req.user!.userId)) } catch (err) { next(err) }
})
router.post('/mfa/setup', authenticate, validate({ body: emptyQuery }), async (req, res, next) => {
  try { success(res, await startMfaSetup(req.user!.userId)) } catch (err) { next(err) }
})
router.post('/mfa/enable', authenticate, validate({ body: mfaCodeSchema }), async (req, res, next) => {
  try { success(res, await enableMfa(req.user!.userId, req.body.code, req.ip ?? null), 'Two-step sign-in is on') } catch (err) { next(err) }
})
router.post('/mfa/disable', authenticate, validate({ body: mfaPasswordSchema }), async (req, res, next) => {
  try { await disableMfa(req.user!.userId, req.body.password, req.ip ?? null); success(res, null, 'Two-step sign-in is off') } catch (err) { next(err) }
})
router.post('/mfa/recovery-codes', authenticate, validate({ body: mfaPasswordSchema }), async (req, res, next) => {
  try { success(res, await regenerateRecoveryCodes(req.user!.userId, req.body.password, req.ip ?? null), 'New recovery codes') } catch (err) { next(err) }
})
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
// Already signed in on another screen: the new tablet waits for that screen's answer; the signed-in screen answers
router.get('/tablet/takeover/:id', validate({ params: takeoverIdParams }), tabletAuthController.takeoverStatus)
router.post('/takeover/:id', authenticate, validate({ params: takeoverIdParams, body: takeoverAnswerSchema }), tabletAuthController.answerTakeover)

export default router
