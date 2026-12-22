// The item's CAM workspace draft: where the programmer left off on a part. One per item, kept on the server (not in one
// browser) so another person, another PC or the tablet can carry on. It is work in progress, never a record the shop
// makes parts from: the programs, routing steps and NC versions stay where they are and have their own approvals.
import { index, integer, jsonb, pgTable, timestamp, uniqueIndex, uuid, varchar, text } from 'drizzle-orm/pg-core'
import { items } from './master.schema'

export const itemWorkspaceDrafts = pgTable('item_workspace_drafts', {
  id: uuid('id').primaryKey().defaultRandom(),
  itemId: uuid('item_id').notNull().references(() => items.id, { onDelete: 'cascade' }),
  // How the work was started: OPEN = on the model file the item already has, BLANK = no model yet (setup and notes only)
  mode: varchar('mode', { length: 10 }).notNull().default('OPEN'),
  // The drawing revision whose model the draft was made on (plain uuid like item_routings.drawing_revision_id)
  revisionId: uuid('revision_id'),
  // Last step the person was on (cam workspace step key), so "Continue" lands there
  step: varchar('step', { length: 20 }),
  // The by-hand work as typed so far: operations, work zero, offset, conventional flag (shape checked by the API)
  state: jsonb('state').notNull().default({}),
  notes: text('notes'),
  // Set when the draft's operations were added to the item's routing
  sentToRoutingAt: timestamp('sent_to_routing_at'),
  sentOperationCount: integer('sent_operation_count'),
  updatedBy: uuid('updated_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, (t) => ({
  onePerItem: uniqueIndex('item_workspace_drafts_one_per_item').on(t.itemId),
  revisionIdx: index('item_workspace_drafts_revision_idx').on(t.revisionId),
}))
