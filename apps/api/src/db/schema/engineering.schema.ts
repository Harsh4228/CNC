import {
  pgTable, uuid, varchar, boolean, timestamp, pgEnum, integer, text
} from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { items, customers, machines } from './master.schema'

export const ppapStatusEnum = pgEnum('ppap_status', ['PENDING', 'SUBMITTED', 'APPROVED', 'REJECTED'])

export const drawings = pgTable('drawings', {
  id: uuid('id').primaryKey().defaultRandom(),
  itemId: uuid('item_id').notNull().references(() => items.id),
  currentRevision: varchar('current_revision', { length: 20 }),
})

export const drawingRevisions = pgTable('drawing_revisions', {
  id: uuid('id').primaryKey().defaultRandom(),
  drawingId: uuid('drawing_id').notNull().references(() => drawings.id),
  revision: varchar('revision', { length: 20 }).notNull(),
  filePath: varchar('file_path', { length: 500 }),
  changeNotes: text('change_notes'),
  approvedBy: uuid('approved_by'),
  approvedAt: timestamp('approved_at'),
  isCurrent: boolean('is_current').notNull().default(false),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const ncPrograms = pgTable('nc_programs', {
  id: uuid('id').primaryKey().defaultRandom(),
  itemId: uuid('item_id').notNull().references(() => items.id),
  machineId: uuid('machine_id').notNull().references(() => machines.id),
  programNo: varchar('program_no', { length: 100 }).notNull().unique(),
  description: text('description'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const ncProgramVersions = pgTable('nc_program_versions', {
  id: uuid('id').primaryKey().defaultRandom(),
  ncProgramId: uuid('nc_program_id').notNull().references(() => ncPrograms.id),
  version: integer('version').notNull(),
  filePath: varchar('file_path', { length: 500 }),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  isCurrent: boolean('is_current').notNull().default(false),
})

export const ppapRequirements = pgTable('ppap_requirements', {
  id: uuid('id').primaryKey().defaultRandom(),
  customerId: uuid('customer_id').notNull().references(() => customers.id),
  itemId: uuid('item_id').references(() => items.id),
  docType: varchar('doc_type', { length: 100 }).notNull(),
  isRequired: boolean('is_required').notNull().default(true),
})

export const ppapDocuments = pgTable('ppap_documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  itemId: uuid('item_id').notNull().references(() => items.id),
  customerId: uuid('customer_id').notNull().references(() => customers.id),
  docType: varchar('doc_type', { length: 100 }).notNull(),
  filePath: varchar('file_path', { length: 500 }),
  status: ppapStatusEnum('status').notNull().default('PENDING'),
  submittedAt: timestamp('submitted_at'),
  approvedAt: timestamp('approved_at'),
  notes: text('notes'),
})

export const drawingsRelations = relations(drawings, ({ one, many }) => ({
  item: one(items, { fields: [drawings.itemId], references: [items.id] }),
  revisions: many(drawingRevisions),
}))

export const ncProgramsRelations = relations(ncPrograms, ({ one, many }) => ({
  item: one(items, { fields: [ncPrograms.itemId], references: [items.id] }),
  machine: one(machines, { fields: [ncPrograms.machineId], references: [machines.id] }),
  versions: many(ncProgramVersions),
}))

export type Drawing = typeof drawings.$inferSelect
export type DrawingRevision = typeof drawingRevisions.$inferSelect
export type NcProgram = typeof ncPrograms.$inferSelect
export type PpapDocument = typeof ppapDocuments.$inferSelect
