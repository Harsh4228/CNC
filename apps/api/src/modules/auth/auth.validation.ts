// auth request validation schemas.
// Wire with validate() / validateQuery() / validateParams() from @/middleware/validate
import { z } from 'zod'
import { optUuid, bool, listQueryWith, idParams } from '@/utils/validation'

export const PASSWORD_MIN = 8
/** bcrypt uses only the first 72 bytes: a longer new password would match anything sharing those 72 bytes. */
export const PASSWORD_MAX_BYTES = 72
const fitsBcrypt = (p: string) => Buffer.byteLength(p, 'utf8') <= PASSWORD_MAX_BYTES
const TOO_LONG = `Password is too long — at most ${PASSWORD_MAX_BYTES} bytes (72 plain letters / digits, fewer with accented or non-Latin letters)`

/** A password someone types for another user (initial / reset) or for themselves — same rule. */
export const newPasswordRule = z.string().min(PASSWORD_MIN, `Password must be at least ${PASSWORD_MIN} characters`).max(128)
  .refine(fitsBcrypt, TOO_LONG)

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
})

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

/** Forced first-login change: only the new password (the initial one was proven at login). */
export const setInitialPasswordSchema = z.object({ newPassword: password })

export const createUserSchema = z.object({
  email,
  password,
  role,
  employeeId: optUuid.optional(),
})

// Only these fields may be changed through user update — never email or passwordHash.
export const updateUserSchema = z.object({
  role: role.optional(),
  employeeId: optUuid.optional(),
  isActive: bool.optional(),
})

export const listUsersQuery = listQueryWith({ role: role.optional() })

export const userIdParams = idParams
export const emptyQuery = z.object({})
