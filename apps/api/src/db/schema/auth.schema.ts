import { pgTable, uuid, varchar, boolean, timestamp, index, primaryKey, text, jsonb, integer } from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { employees } from './master.schema'

/** Roles that ship with the app (code in the roles table). Admin → Roles & Permissions can add more. */
export const SYSTEM_ROLES = [
  'ADMIN', 'MANAGER', 'OPERATOR', 'QUALITY', 'STORE_KEEPER',
  'FINANCE', 'HR', 'SAFETY', 'CUSTOMER',
] as const
export type SystemRole = (typeof SYSTEM_ROLES)[number]

// Roles: built-in ones (is_system — cannot be deleted; ADMIN always has every permission, CUSTOMER is the
// customer portal) and custom ones created in Admin → Roles & Permissions. What a role may do is in
// role_permissions (keys from modules/access/permissions.ts).
export const roles = pgTable('roles', {
  code: varchar('code', { length: 30 }).primaryKey(),
  name: varchar('name', { length: 60 }).notNull(),
  /** First letters of the employee IDs / usernames HR generates for this role, e.g. OPI → OPI323232 */
  idPrefix: varchar('id_prefix', { length: 3 }).notNull().unique(),
  description: text('description'),
  isSystem: boolean('is_system').notNull().default(false),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

export const rolePermissions = pgTable('role_permissions', {
  roleCode: varchar('role_code', { length: 30 }).notNull().references(() => roles.code, { onDelete: 'cascade' }),
  permission: varchar('permission', { length: 60 }).notNull(),
}, (t) => ({
  pk: primaryKey({ columns: [t.roleCode, t.permission] }),
}))

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  // Staff log in with the username (= their employee ID, e.g. OPI323232); email is optional
  // (customer portal logins and older accounts still sign in with it)
  username: varchar('username', { length: 50 }).unique(),
  email: varchar('email', { length: 255 }).unique(),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  role: varchar('role', { length: 30 }).notNull().references(() => roles.code),
  employeeId: uuid('employee_id').references(() => employees.id),
  // Set for an initial password (new account or HR reset): the user must choose their own before using the app
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  /** Optional photo (Admin → Users); shown in the user list, the top bar and the tablet login. An upload path. */
  photoUrl: varchar('photo_url', { length: 500 }),
  isActive: boolean('is_active').notNull().default(true),
  // Two-step sign-in (utils/totp.ts): encrypted app secret; enabled once the first code was confirmed;
  // hashes of the unused recovery codes; last accepted 30-second step (a code never works twice)
  mfaSecret: text('mfa_secret'),
  mfaEnabledAt: timestamp('mfa_enabled_at'),
  mfaRecoveryCodes: jsonb('mfa_recovery_codes').$type<string[]>(),
  mfaLastStep: integer('mfa_last_step'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

// One row per sign-in (browser / device). The refresh token is opaque ("<session id>.<secret>"), lives in an
// HttpOnly cookie and only its hash is stored. Rotated on every refresh: the just-replaced hash stays valid for a
// short grace period (two tabs refreshing at once); any older token is a replay and revokes the session.
// Timeouts (modules/auth/session.service.ts): idle = last_seen_at + idle window (7 d, shared device 30 min),
// absolute = expires_at (30 d after sign-in).
export const userSessions = pgTable('user_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: varchar('token_hash', { length: 64 }).notNull(),
  previousTokenHash: varchar('previous_token_hash', { length: 64 }),
  previousValidUntil: timestamp('previous_valid_until'),
  /** Shop-floor PC / tablet used by several people: short idle timeout */
  sharedDevice: boolean('shared_device').notNull().default(false),
  userAgent: varchar('user_agent', { length: 300 }),
  ip: varchar('ip', { length: 64 }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at').notNull().defaultNow(),
  /** Absolute end of the session: the user signs in again after this */
  expiresAt: timestamp('expires_at').notNull(),
  revokedAt: timestamp('revoked_at'),
  /** LOGOUT | SIGNED_OUT_ELSEWHERE | PASSWORD_CHANGED | DEACTIVATED | IDLE | EXPIRED | REUSE | REPLACED */
  revokedReason: varchar('revoked_reason', { length: 30 }),
}, (t) => ({
  userIdx: index('user_sessions_user_idx').on(t.userId),
}))

// Self-service "Forgot password": a one-time link e-mailed to the account's address. Only the SHA-256 of the
// token is stored; it works once, for 30 minutes, and a newer request replaces older ones (modules/auth/passwordReset.ts).
export const passwordResets = pgTable('password_resets', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
  expiresAt: timestamp('expires_at').notNull(),
  usedAt: timestamp('used_at'),
  ip: varchar('ip', { length: 64 }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  userIdx: index('password_resets_user_idx').on(t.userId),
}))

export const usersRelations = relations(users, ({ one, many }) => ({
  employee: one(employees, { fields: [users.employeeId], references: [employees.id] }),
  sessions: many(userSessions),
}))

export const userSessionsRelations = relations(userSessions, ({ one }) => ({
  user: one(users, { fields: [userSessions.userId], references: [users.id] }),
}))

export type User = typeof users.$inferSelect
export type NewUser = typeof users.$inferInsert
/** A role code: a built-in one (SystemRole) or a custom one from the roles table */
export type Role = string
