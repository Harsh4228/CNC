// CAM model edits, per 3D model revision: an overlay on top of the customer's model file, which is never changed.
// `stock` is the blank (one shape, or null = the automatic stock), `features` the holes, pockets, bosses and edge marks
// added to the working model, `fixtures` the vice, chuck, jaws and clamps placed round the part. All three are validated
// documents (camModelEdits.validation.ts); one row per revision, replaced as a whole when saved.
import { index, jsonb, pgTable, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { users } from './auth.schema'
import { drawingRevisions } from './engineering.schema'

export const camModelEdits = pgTable('cam_model_edits', {
  id: uuid('id').primaryKey().defaultRandom(),
  revisionId: uuid('revision_id').notNull().references(() => drawingRevisions.id),
  stock: jsonb('stock'),
  features: jsonb('features').notNull().default([]),
  fixtures: jsonb('fixtures').notNull().default([]),
  // Assembly files: which body is the part and which are fixtures ({ occurrence, fixtures }); null = the largest body, no fixtures
  assembly: jsonb('assembly'),
  updatedBy: uuid('updated_by').references(() => users.id),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, t => ({
  revIdx: uniqueIndex('cam_model_edits_rev_idx').on(t.revisionId),
  updatedIdx: index('cam_model_edits_updated_idx').on(t.updatedAt),
}))
