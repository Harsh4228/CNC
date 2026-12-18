// Saved By-hand operation lists, per 3D model revision. The payload is exactly what the By-hand screen sends to the
// code maker (manualSchema / latheHandSchema), so loading a list is the same as filling the screen. `features` is a
// snapshot of the holes and pockets the list was made on, which lets a copy to a similar part match by size and place.
import { boolean, index, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core'
import { users } from './auth.schema'
import { drawingRevisions } from './engineering.schema'

export const camListKindEnum = pgEnum('cam_list_kind', ['VMC', 'LATHE'])

export const camOperationLists = pgTable('cam_operation_lists', {
  id: uuid('id').primaryKey().defaultRandom(),
  revisionId: uuid('revision_id').notNull().references(() => drawingRevisions.id),
  name: varchar('name', { length: 150 }).notNull(),
  kind: camListKindEnum('kind').notNull(),
  payload: jsonb('payload').notNull(),
  features: jsonb('features').notNull().default([]),
  /** A template is listed for every model; family is the free-text part family, itemCategory the ERP item category */
  isTemplate: boolean('is_template').notNull().default(false),
  family: varchar('family', { length: 100 }),
  itemCategory: varchar('item_category', { length: 100 }),
  notes: text('notes'),
  createdBy: uuid('created_by').references(() => users.id),
  updatedBy: uuid('updated_by').references(() => users.id),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, t => ({
  revIdx: index('cam_operation_lists_rev_idx').on(t.revisionId),
  nameIdx: uniqueIndex('cam_operation_lists_rev_name_idx').on(t.revisionId, t.kind, t.name),
  templateIdx: index('cam_operation_lists_template_idx').on(t.isTemplate, t.family),
}))
