// Prove-out record of an NC program version: one row per check the shop did on the way to the first good part
// (read-through, dry run, single block, first part measured, first-off sign-off). Rows are added, never changed:
// the newest row of a step is its result, the older ones stay as history. Measured values are a small table.
import { index, jsonb, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core'
import { ncProgramVersions } from './engineering.schema'

export const ncProveOutEntries = pgTable('nc_prove_out_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  ncProgramVersionId: uuid('nc_program_version_id').notNull().references(() => ncProgramVersions.id),
  /** READ_THROUGH | DRY_RUN | SINGLE_BLOCK | FIRST_PART | FIRST_OFF */
  step: varchar('step', { length: 20 }).notNull(),
  /** PASS | FAIL | NOTE */
  result: varchar('result', { length: 10 }).notNull(),
  note: text('note'),
  /** [{ feature, nominal, measured, unit }] — filled for FIRST_PART */
  measurements: jsonb('measurements'),
  /** Who did the step, as typed by the person recording it (may be the setter, not the person logged in) */
  doneByName: varchar('done_by_name', { length: 100 }),
  doneAt: timestamp('done_at').notNull().defaultNow(),
  recordedBy: uuid('recorded_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, t => ({ versionIdx: index('nc_prove_out_entries_version_idx').on(t.ncProgramVersionId) }))

export type NcProveOutEntry = typeof ncProveOutEntries.$inferSelect
