// auth request validation schemas.
// Wire with validate() / validateQuery() / validateParams() from @/middleware/validate
import { z } from 'zod'
import { roleEnum } from '@/db/schema'
import { optUuid, bool, listQueryWith, idParams } from '@/utils/validation'

export const PASSWORD_MIN = 8

const email = z.string().trim().toLowerCase().email('Valid email required').max(255)
const password = z.string().min(PASSWORD_MIN, `Password must be at least ${PASSWORD_MIN} characters`).max(128)
export const role = z.enum(roleEnum.enumValues)

// Login keeps a loose password rule so legacy accounts with shorter passwords can still sign in.
export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Password is required').max(128),
})

export const refreshSchema = z.object({
  refreshToken: z.string().min(1, 'Refresh token required').max(2048),
})

// Logout works with or without a token (the web client may not send one).
export const logoutSchema = z.object({
  refreshToken: z.string().max(2048).optional(),
})

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required').max(128),
  newPassword: password,
}).refine(d => d.currentPassword !== d.newPassword, {
  message: 'New password must differ from the current password',
  path: ['newPassword'],
})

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
