// auth request validation schemas.
// Wire with validate() / validateQuery() / validateParams() from @/middleware/validate
import { z } from 'zod'
import { optUuid, bool, listQueryWith, idParams } from '@/utils/validation'
import { employeeWorkFields } from '@/modules/hr/employeeFields'

import { passwordProblem, PASSWORD_MIN, PASSWORD_MAX_BYTES } from '@/utils/passwordPolicy'
export { PASSWORD_MIN, PASSWORD_MAX_BYTES }

/**
 * A password someone types for another user (initial / reset) or for themselves — same rule (utils/passwordPolicy.ts:
 * length, common / leaked passwords, keyboard patterns). Checks against the user's own name / login run in the
 * handlers that know the user (assertPasswordAllowed).
 */
export const newPasswordRule = z.string().max(256).superRefine((p, ctx) => {
  const problem = passwordProblem(p)
  if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem })
})

const email = z.string().trim().toLowerCase().email('Valid email required').max(255)
// New passwords only — the login schema keeps accepting what it always did, so existing accounts still sign in
const password = newPasswordRule
/** Built-in or custom role code (checked against the roles table) */
export const role = z.string().trim().min(1, 'Pick a role').max(30)

// Login keeps a loose password rule so legacy accounts with shorter passwords can still sign in.
// `username` is the employee ID (OPI323232) or an email (customer portal / older accounts); `email` is still accepted.
export const tabletLoginSchema = z.object({
  machineId: z.string().uuid(),
  machinePin: z.string().regex(/^\d{4,6}$/, 'Invalid PIN'),
  employeeId: z.string().uuid(),
  operatorPin: z.string().regex(/^\d{4,6}$/, 'Invalid PIN'),
  /** Signing in again after the other screen allowed it (or did not answer in time) */
  takeoverId: z.string().uuid().optional().nullable(),
})
export const takeoverIdParams = z.object({ id: z.string().uuid() })
export const takeoverAnswerSchema = z.object({ allow: z.boolean() })

export const loginSchema = z.object({
  username: z.string().trim().min(1, 'Username is required').max(255).optional(),
  email: z.string().trim().max(255).optional(),
  password: z.string().min(1, 'Password is required').max(128),
  // Shop-floor PC / tablet several people use: signed out after a short time without use
  sharedDevice: z.boolean().optional(),
}).refine(d => !!(d.username || d.email), { message: 'Username is required', path: ['username'] })
  .transform(({ username, email: legacyEmail, password, sharedDevice }) => ({ login: (username || legacyEmail)!, password, sharedDevice }))

// Refresh / logout read the session from its HttpOnly cookie; the body is empty (older clients may still send
// a refreshToken field — it is ignored)
export const sessionBodySchema = z.object({ refreshToken: z.string().max(2048).optional() })

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required').max(128),
  newPassword: password,
}).refine(d => d.currentPassword !== d.newPassword, {
  message: 'New password must differ from the current password',
  path: ['newPassword'],
})

/** The user's own e-mail for "Forgot password" (empty = remove), confirmed with their password */
export const ownEmailSchema = z.object({
  email: z.union([z.literal(''), z.string().trim().toLowerCase().email('Enter a valid e-mail').max(255)]),
  password: z.string().min(1, 'Enter your password').max(128),
})

/** Two-step sign-in: the code from the app (6 digits) or a recovery code (XXXX-XXXX) */
const mfaCode = z.string().trim().min(6, 'Enter the code').max(20)
export const loginMfaSchema = z.object({ mfaToken: z.string().min(20).max(2048), code: mfaCode })
export const mfaCodeSchema = z.object({ code: mfaCode })
export const mfaPasswordSchema = z.object({ password: z.string().min(1, 'Enter your password').max(128) })

/** Forgot password: the login (employee ID or e-mail) the user remembers. */
export const forgotPasswordSchema = z.object({ login: z.string().trim().min(1, 'Enter your username or e-mail').max(255) })
const resetToken = z.string().regex(/^[A-Za-z0-9_-]{32,64}$/, 'This link is not valid')
export const resetTokenQuery = z.object({ token: resetToken })
export const resetPasswordSchema = z.object({ token: resetToken, newPassword: newPasswordRule })

/** Forced first-login change: only the new password (the initial one was proven at login). */
export const setInitialPasswordSchema = z.object({ newPassword: password })

/**
 * Admin → User Management → New user: a login for an employee HR already added, or for a new person (their employee
 * record is made with it). The username is the employee ID. Operators sign in on the tablet with a PIN, everyone
 * else with an initial password.
 */
/** ?role= for the next free employee ID */
export const nextCodeQuery = z.object({ role: z.string().trim().min(1).max(30) })

export const createUserSchema = z.object({
  /** An employee HR already added who has no login yet … */
  employeeId: z.string().uuid('Pick the employee this login is for').optional(),
  /** … or a new person: their employee record is made with the login (as HR → Add Employee does) */
  newEmployee: z.object(employeeWorkFields).optional(),
  /** The employee ID / username the form showed (new person only); kept when still free */
  employeeCode: z.string().trim().max(20).optional(),
  role,
  email: z.preprocess(v => (typeof v === 'string' && !v.trim() ? undefined : v), email.optional()),
  password: password.optional(),
  tabletPin: z.string().regex(/^\d{4,6}$/, 'Use 4 to 6 digits').optional(),
}).superRefine((v, ctx) => {
  if (!v.employeeId && !v.newEmployee) ctx.addIssue({ code: 'custom', path: ['employeeId'], message: 'Pick the employee this login is for, or enter a new person' })
  if (v.employeeId && v.newEmployee) ctx.addIssue({ code: 'custom', path: ['employeeId'], message: 'Either an existing employee or a new person, not both' })
  if (v.role === 'OPERATOR') {
    if (!v.tabletPin) ctx.addIssue({ code: 'custom', path: ['tabletPin'], message: 'Operators sign in with a tablet PIN: enter 4 to 6 digits' })
  } else if (!v.password) {
    ctx.addIssue({ code: 'custom', path: ['password'], message: 'Enter the first password' })
  }
})

// Only these fields may be changed through user update — never email or passwordHash.
export const updateUserSchema = z.object({
  role: role.optional(),
  employeeId: optUuid.optional(),
  isActive: bool.optional(),
  /** The linked employee's details (name, mobile, department…), edited from Admin → User Management as well */
  employee: z.object(employeeWorkFields).partial().optional(),
})

export const listUsersQuery = listQueryWith({ role: role.optional() })

export const userIdParams = idParams
export const emptyQuery = z.object({})
