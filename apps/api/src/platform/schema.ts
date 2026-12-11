// Platform (control-plane) database: the companies using the MES, the super admins who approve and manage them,
// and what was done to them. Company data never lives here — each company has its own database (tenants.db_name).
// Migrations: drizzle-platform/ (drizzle.platform.config.ts), applied at start-up by platform/migrate.ts.
import {
  pgTable, uuid, varchar, timestamp, boolean, text, integer, bigint, jsonb, index, numeric,
} from 'drizzle-orm/pg-core'

export const TENANT_STATUSES = ['PENDING', 'PROVISIONING', 'ACTIVE', 'SUSPENDED', 'REJECTED', 'FAILED'] as const
export type TenantStatus = typeof TENANT_STATUSES[number]

/** The first admin login of a company, as entered at sign-up; created in its database at approval, then cleared. */
export interface PendingAdmin { name: string; email: string; phone?: string | null; passwordHash: string }

export const tenants = pgTable('tenants', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** Company code: lower-case letters, digits and dashes. Typed at sign-in, used in tokens and folders. Never changes. */
  slug: varchar('slug', { length: 40 }).notNull().unique(),
  name: varchar('name', { length: 200 }).notNull(),
  status: varchar('status', { length: 20 }).$type<TenantStatus>().notNull().default('PENDING'),

  contactName: varchar('contact_name', { length: 150 }).notNull(),
  contactEmail: varchar('contact_email', { length: 200 }).notNull(),
  contactPhone: varchar('contact_phone', { length: 30 }),
  gstNumber: varchar('gst_number', { length: 20 }),
  address: text('address'),
  city: varchar('city', { length: 100 }),
  state: varchar('state', { length: 100 }),
  country: varchar('country', { length: 100 }).default('India'),
  /** What they told us at sign-up (machines, team size, what they need) */
  message: text('message'),

  /** Free label shown to the super admin (Trial, Standard, Enterprise…); access is decided by modules + limits */
  plan: varchar('plan', { length: 50 }).notNull().default('TRIAL'),
  /** Module keys the company may use (platform/modules.ts); core modules are always on */
  modules: jsonb('modules').$type<string[]>().notNull().default([]),
  /** Features switched off inside its modules (platform/features.ts), e.g. "sales.orders" */
  disabledFeatures: jsonb('disabled_features').$type<string[]>().notNull().default([]),
  /** Most active logins the company may have (null = no limit) */
  maxUsers: integer('max_users'),
  /** Most machines the company may have — pricing is per machine (null = no limit) */
  maxMachines: integer('max_machines'),
  /** Access ends at this moment (trial / paid period); null = no end */
  accessEndsAt: timestamp('access_ends_at', { withTimezone: true }),

  /** Its Postgres database (set at approval) */
  dbName: varchar('db_name', { length: 63 }).unique(),
  /** Maximum storage this company may use in GB (null = no limit). */
  storageLimitGb: integer('storage_limit_gb'),
  /** Running total of uploaded file bytes; updated atomically on every upload and delete. */
  storageUsedBytes: bigint('storage_used_bytes', { mode: 'number' }).notNull().default(0),
  legacyRootUploads: boolean('legacy_root_uploads').notNull().default(false),
  /** AI is paid per use: this company's price = the model's selling price × (1 + this %). 0 = as listed; negative = a discount. */
  aiAdjustPct: numeric('ai_adjust_pct', { precision: 7, scale: 2 }).notNull().default('0'),
  /** Most the company may spend on AI in a calendar month, in ₹ (null = no limit): at the limit AI tasks are refused until next month or a higher limit */
  aiMonthlyCapInr: numeric('ai_monthly_cap_inr', { precision: 12, scale: 2 }),
  pendingAdmin: jsonb('pending_admin').$type<PendingAdmin | null>(),

  notes: text('notes'),
  statusReason: text('status_reason'),
  signupIp: varchar('signup_ip', { length: 64 }),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  approvedBy: uuid('approved_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  statusIdx: index('tenants_status_idx').on(t.status),
}))

/**
 * AI price list, per model: what the AI provider charges us (USD per million tokens — the original cost, as published)
 * and the adjustment the super admin puts on it for clients (0 = sold at cost; + = a margin; − = a discount).
 * The margin (billed − cost) is the platform's AI income.
 */
export const aiPrices = pgTable('ai_prices', {
  model: varchar('model', { length: 80 }).primaryKey(),
  provider: varchar('provider', { length: 20 }).notNull().default('claude'),
  /** Provider cost, USD per 1,000,000 tokens */
  inputPerMtok: numeric('input_per_mtok', { precision: 12, scale: 4 }).notNull(),
  outputPerMtok: numeric('output_per_mtok', { precision: 12, scale: 4 }).notNull(),
  cacheReadPerMtok: numeric('cache_read_per_mtok', { precision: 12, scale: 4 }).notNull().default('0'),
  cacheWritePerMtok: numeric('cache_write_per_mtok', { precision: 12, scale: 4 }).notNull().default('0'),
  /** Clients pay the provider cost × (1 + this %) for this model */
  adjustPct: numeric('adjust_pct', { precision: 7, scale: 2 }).notNull().default('0'),
  note: varchar('note', { length: 200 }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const platformAdmins = pgTable('platform_admins', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: varchar('email', { length: 200 }).notNull().unique(),
  name: varchar('name', { length: 150 }).notNull(),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  isActive: boolean('is_active').notNull().default(true),
  /** Raised on password change / sign-out everywhere: older tokens stop working */
  tokenVersion: integer('token_version').notNull().default(0),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  // Two-step sign-in, as for company users (utils/totp.ts)
  mfaSecret: text('mfa_secret'),
  mfaEnabledAt: timestamp('mfa_enabled_at', { withTimezone: true }),
  mfaRecoveryCodes: jsonb('mfa_recovery_codes').$type<string[]>(),
  mfaLastStep: integer('mfa_last_step'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

/** Platform-wide settings set in the super admin panel (key → JSON value), e.g. the product's name and logo. */
export const platformSettings = pgTable('platform_settings', {
  key: varchar('key', { length: 100 }).primaryKey(),
  value: jsonb('value'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

/** Super admin "Forgot password": one-time e-mailed link, only its SHA-256 stored, 30 minutes. */
export const platformPasswordResets = pgTable('platform_password_resets', {
  id: uuid('id').primaryKey().defaultRandom(),
  adminId: uuid('admin_id').notNull().references(() => platformAdmins.id, { onDelete: 'cascade' }),
  tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  ip: varchar('ip', { length: 64 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const platformAudit = pgTable('platform_audit', {
  id: uuid('id').primaryKey().defaultRandom(),
  adminId: uuid('admin_id'),
  tenantId: uuid('tenant_id'),
  action: varchar('action', { length: 60 }).notNull(),
  details: jsonb('details'),
  ip: varchar('ip', { length: 64 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  tenantIdx: index('platform_audit_tenant_idx').on(t.tenantId, t.createdAt),
}))
