import { pgTable, uuid, varchar, boolean, timestamp, pgEnum } from 'drizzle-orm/pg-core'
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

export const refreshTokens = pgTable('refresh_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: varchar('token_hash', { length: 255 }).notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const usersRelations = relations(users, ({ one, many }) => ({
  employee: one(employees, { fields: [users.employeeId], references: [employees.id] }),
  refreshTokens: many(refreshTokens),
}))

export const refreshTokensRelations = relations(refreshTokens, ({ one }) => ({
  user: one(users, { fields: [refreshTokens.userId], references: [users.id] }),
}))

export type User = typeof users.$inferSelect
export type NewUser = typeof users.$inferInsert
export type Role = 'ADMIN' | 'MANAGER' | 'OPERATOR' | 'QUALITY' | 'STORE_KEEPER' | 'FINANCE' | 'HR' | 'SAFETY' | 'CUSTOMER'
