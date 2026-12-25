// Every AI call a company's users made: who, for what, which model, the tokens, what the provider charged us and what
// the company is billed (the super admin's price list and the company's adjustment applied at the time of the call,
// so a later price change never rewrites history). The client sees tokens and the billed ₹ only (services/aiMetering.ts).
import { pgTable, uuid, varchar, timestamp, integer, numeric, boolean, index } from 'drizzle-orm/pg-core'

export const aiUsage = pgTable('ai_usage', {
  id: uuid('id').primaryKey().defaultRandom(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  userId: uuid('user_id'),
  /** The feature: drawing-read, process-plan, nc-program… (what the user started) */
  kind: varchar('kind', { length: 60 }),
  /** The step inside it ("drawing extraction", "verification") */
  task: varchar('task', { length: 120 }).notNull(),
  provider: varchar('provider', { length: 20 }).notNull(),
  model: varchar('model', { length: 80 }).notNull(),
  inputTokens: integer('input_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  cacheReadTokens: integer('cache_read_tokens').notNull().default(0),
  cacheWriteTokens: integer('cache_write_tokens').notNull().default(0),
  /** What the provider charged, USD */
  costUsd: numeric('cost_usd', { precision: 14, scale: 6 }).notNull().default('0'),
  /** What the company pays, USD (price list adjustment × the company's adjustment) */
  billedUsd: numeric('billed_usd', { precision: 14, scale: 6 }).notNull().default('0'),
  /** USD → ₹ rate used, and the billed amount in ₹ */
  usdInr: numeric('usd_inr', { precision: 10, scale: 4 }).notNull().default('0'),
  billedInr: numeric('billed_inr', { precision: 14, scale: 4 }).notNull().default('0'),
  /** false: the model had no price in the list (tokens recorded, nothing billed) */
  priced: boolean('priced').notNull().default(true),
  /** What the call was for, when it belongs to one thing that is billed on its own: 'chat_quote:<request id>' */
  ref: varchar('ref', { length: 80 }),
}, (t) => ({
  createdIdx: index('ai_usage_created_idx').on(t.createdAt),
  userIdx: index('ai_usage_user_idx').on(t.userId, t.createdAt),
  refIdx: index('ai_usage_ref_idx').on(t.ref),
}))
