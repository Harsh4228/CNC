import {
  pgTable, uuid, varchar, timestamp, boolean,
  text, json, jsonb, integer, index, numeric,
} from 'drizzle-orm/pg-core'

export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id'),
  notificationType: varchar('notification_type', { length: 100 }).notNull(),
  title: varchar('title', { length: 255 }).notNull(),
  message: text('message').notNull(),
  dataJson: json('data_json'),
  isRead: boolean('is_read').notNull().default(false),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  // Unread badge / list of one user
  userReadIdx: index('notifications_user_read_idx').on(t.userId, t.isRead),
}))

export const systemConfigs = pgTable('system_configs', {
  id: uuid('id').primaryKey().defaultRandom(),
  configKey: varchar('config_key', { length: 100 }).notNull().unique(),
  configValue: text('config_value'),
  category: varchar('category', { length: 100 }),
  updatedBy: uuid('updated_by'),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

export const auditLogs = pgTable('audit_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id'),
  action: varchar('action', { length: 100 }).notNull(),
  entityType: varchar('entity_type', { length: 100 }).notNull(),
  entityId: uuid('entity_id'),
  oldValuesJson: json('old_values_json'),
  newValuesJson: json('new_values_json'),
  ipAddress: varchar('ip_address', { length: 50 }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const numberSequences = pgTable('number_sequences', {
  id: uuid('id').primaryKey().defaultRandom(),
  entityType: varchar('entity_type', { length: 100 }).notNull().unique(),
  prefix: varchar('prefix', { length: 20 }).notNull(),
  lastNumber: integer('last_number').notNull().default(0),
  padLength: integer('pad_length').notNull().default(4),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const portalAccess = pgTable('portal_access', {
  id: uuid('id').primaryKey().defaultRandom(),
  customerId: uuid('customer_id').notNull(),
  tokenHash: varchar('token_hash', { length: 255 }).notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

// Costs of running the shop that no machine carries on its own: staff salaries, rent, office power, interest,
// insurance… (Finance → Shop costs). Their total, per machine hour, is the overhead quotes charge.
export const shopCosts = pgTable('shop_costs', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 255 }).notNull(),
  // SALARY | RENT | ELECTRICITY | INTEREST | INSURANCE | MAINTENANCE | ADMIN | TRANSPORT | OTHER
  category: varchar('category', { length: 30 }).notNull().default('OTHER'),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  // DAILY | MONTHLY | YEARLY — the amount is per day, per month or per year
  frequency: varchar('frequency', { length: 10 }).notNull().default('MONTHLY'),
  notes: text('notes'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

export type Notification = typeof notifications.$inferSelect
export type NumberSequence = typeof numberSequences.$inferSelect
export type SystemConfig = typeof systemConfigs.$inferSelect

/**
 * Operator actions sent with an Idempotency-Key (the tablet's offline outbox): the first answer is kept, so an
 * action sent again — a reply lost on a bad network, a replay after the tablet was offline — is never done twice.
 * Rows are removed after a few days (middleware/idempotency.ts).
 */
export const idempotencyKeys = pgTable('idempotency_keys', {
  key: varchar('key', { length: 80 }).primaryKey(),
  userId: uuid('user_id').notNull(),
  method: varchar('method', { length: 10 }).notNull(),
  path: varchar('path', { length: 300 }).notNull(),
  /** null while the first request is still running */
  statusCode: integer('status_code'),
  response: json('response'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  createdIdx: index('idempotency_keys_created_idx').on(t.createdAt),
}))

/**
 * Every WhatsApp message the company sent or tried to send (Admin → Settings → WhatsApp). `dedupeKey` makes each alert
 * go once: the same breakdown, dispatch, weekly reminder or daily summary is never sent twice to the same number.
 */
export const whatsappMessages = pgTable('whatsapp_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  event: varchar('event', { length: 40 }).notNull(),
  toPhone: varchar('to_phone', { length: 20 }).notNull(),
  template: varchar('template', { length: 100 }).notNull(),
  params: jsonb('params'),
  /** QUEUED → SENT | FAILED; SKIPPED = not sent (WhatsApp not set up on the server) */
  status: varchar('status', { length: 10 }).notNull().default('QUEUED'),
  providerMessageId: varchar('provider_message_id', { length: 120 }),
  error: varchar('error', { length: 500 }),
  dedupeKey: varchar('dedupe_key', { length: 200 }).notNull().unique(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  sentAt: timestamp('sent_at'),
}, (t) => ({
  createdIdx: index('whatsapp_messages_created_idx').on(t.createdAt),
}))
