import { pgTable, uuid, varchar, boolean, timestamp, pgEnum, index } from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { employees } from './master.schema'

export const roleEnum = pgEnum('role', [
  'ADMIN', 'MANAGER', 'OPERATOR', 'QUALITY', 'STORE_KEEPER',
  'FINANCE', 'HR', 'SAFETY', 'CUSTOMER'
])

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  // Staff log in with the username (= their employee ID, e.g. OPI323232); email is optional
  // (customer portal logins and older accounts still sign in with it)
  username: varchar('username', { length: 50 }).unique(),
  email: varchar('email', { length: 255 }).unique(),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  role: roleEnum('role').notNull(),
  employeeId: uuid('employee_id').references(() => employees.id),
  // Set for an initial password (new account or HR reset): the user must choose their own before using the app
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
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

export const usersRelations = relations(users, ({ one, many }) => ({
  employee: one(employees, { fields: [users.employeeId], references: [employees.id] }),
  sessions: many(userSessions),
}))

export const userSessionsRelations = relations(userSessions, ({ one }) => ({
  user: one(users, { fields: [userSessions.userId], references: [users.id] }),
}))

export type User = typeof users.$inferSelect
export type NewUser = typeof users.$inferInsert
export type Role = 'ADMIN' | 'MANAGER' | 'OPERATOR' | 'QUALITY' | 'STORE_KEEPER' | 'FINANCE' | 'HR' | 'SAFETY' | 'CUSTOMER'
