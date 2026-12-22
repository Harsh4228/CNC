// A part made in the CAD modeller: its feature tree (JSON, shape checked by the API) and the model revision its last
// "Make STEP" produced. The tree is the working source; the STEP revision is what CAM reads and what stays on record.
import { index, jsonb, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core'
import { items } from './master.schema'

export const cadModels = pgTable('cad_models', {
  id: uuid('id').primaryKey().defaultRandom(),
  // The item it is for (optional: a part can be started before its item exists)
  itemId: uuid('item_id').references(() => items.id, { onDelete: 'set null' }),
  name: varchar('name', { length: 200 }).notNull(),
  doc: jsonb('doc').notNull(),
  // The drawing revision holding the STEP file made from this tree (plain uuid like item_workspace_drafts.revision_id)
  stepRevisionId: uuid('step_revision_id'),
  stepMadeAt: timestamp('step_made_at'),
  createdBy: uuid('created_by'),
  updatedBy: uuid('updated_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, (t) => ({
  itemIdx: index('cad_models_item_idx').on(t.itemId),
}))
