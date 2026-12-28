// Physical stock count: the store keeper counts what is on the shelf, the system shows the difference, and posting the count
// corrects the stock with one adjustment per line (the ledgers are never edited: a correction is a new row with the reason).
import { pgTable, uuid, varchar, text, timestamp, numeric, index } from 'drizzle-orm/pg-core'
import { users } from './auth.schema'

/** OPEN (counting) → POSTED (stock corrected, the count is frozen) or CANCELLED */
export const stockCounts = pgTable('stock_counts', {
  id: uuid('id').primaryKey().defaultRandom(),
  countNo: varchar('count_no', { length: 50 }).notNull().unique(),
  /** What the sheet covers: MATERIAL (raw material lots), ITEM (item lots), SCRAP, or ALL */
  scope: varchar('scope', { length: 10 }).notNull(),
  status: varchar('status', { length: 10 }).notNull().default('OPEN'),
  notes: text('notes'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  postedBy: uuid('posted_by').references(() => users.id),
  postedAt: timestamp('posted_at'),
}, (t) => ({
  statusIdx: index('stock_counts_status_idx').on(t.status),
}))

/** One lot (or one scrap type) on the sheet: what the system said when the sheet was made, and what was counted */
export const stockCountLines = pgTable('stock_count_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  countId: uuid('count_id').notNull().references(() => stockCounts.id, { onDelete: 'cascade' }),
  /** MATERIAL_LOT, ITEM_LOT or SCRAP */
  kind: varchar('kind', { length: 12 }).notNull(),
  /** The lot's id (material or item lot) or the scrap type's id */
  refId: uuid('ref_id').notNull(),
  code: varchar('code', { length: 60 }).notNull(),
  name: varchar('name', { length: 255 }).notNull(),
  lotNo: varchar('lot_no', { length: 50 }),
  unit: varchar('unit', { length: 20 }).notNull(),
  systemQty: numeric('system_qty', { precision: 12, scale: 3 }).notNull(),
  countedQty: numeric('counted_qty', { precision: 12, scale: 3 }),
  note: varchar('note', { length: 200 }),
  countedBy: uuid('counted_by').references(() => users.id),
  countedAt: timestamp('counted_at'),
  /** Posted: the correction booked (counted − what the system had at that moment) */
  adjustedQty: numeric('adjusted_qty', { precision: 12, scale: 3 }),
}, (t) => ({
  countIdx: index('stock_count_lines_count_idx').on(t.countId),
}))

export type StockCount = typeof stockCounts.$inferSelect
export type StockCountLine = typeof stockCountLines.$inferSelect
