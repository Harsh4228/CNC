import {
  pgTable, uuid, varchar, boolean, timestamp, pgEnum, integer, text
} from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { items, customers, machines, operations, routingOperations } from './master.schema'

export const ppapStatusEnum = pgEnum('ppap_status', ['PENDING', 'SUBMITTED', 'APPROVED', 'REJECTED'])

export const drawingTypeEnum = pgEnum('drawing_type', ['PART', 'ASSEMBLY', 'PROCESS', 'INSPECTION'])

export const dimensionTypeEnum = pgEnum('dimension_type', [
  'DIAMETER', 'RADIUS', 'LENGTH', 'ANGLE', 'THREAD', 'GDT', 'DEPTH', 'CHAMFER', 'OTHER',
])

// A drawing belongs to one item (itemId null = uploaded, not yet assigned). An item can have many drawings;
// exactly one is primary — the item's routing is built for the primary drawing's revision.
// The customer comes from the item, never from the drawing.
export const drawings = pgTable('drawings', {
  id: uuid('id').primaryKey().defaultRandom(),
  itemId: uuid('item_id').references(() => items.id),
  drawingNo: varchar('drawing_no', { length: 100 }).notNull().unique(),
  title: varchar('title', { length: 255 }),
  drawingType: drawingTypeEnum('drawing_type').notNull().default('PART'),
  isPrimary: boolean('is_primary').notNull().default(false),
  currentRevision: varchar('current_revision', { length: 20 }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const drawingRevisions = pgTable('drawing_revisions', {
  id: uuid('id').primaryKey().defaultRandom(),
  drawingId: uuid('drawing_id').notNull().references(() => drawings.id),
  revision: varchar('revision', { length: 20 }).notNull(),
  filePath: varchar('file_path', { length: 500 }),
  changeNotes: text('change_notes'),
  // When the customer sent this revision, and their reference (ECN / letter no)
  receivedDate: timestamp('received_date'),
  customerRef: varchar('customer_ref', { length: 100 }),
  approvedBy: uuid('approved_by'),
  approvedAt: timestamp('approved_at'),
  isCurrent: boolean('is_current').notNull().default(false),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

// ─── Drawing Extraction ───────────────────────────────────────────────────────

export const drawingExtractions = pgTable('drawing_extractions', {
  id: uuid('id').primaryKey().defaultRandom(),
  revisionId: uuid('revision_id').notNull().references(() => drawingRevisions.id, { onDelete: 'cascade' }).unique(),
  // Title block fields
  documentNo: varchar('document_no', { length: 300 }),
  drawingNo: varchar('drawing_no', { length: 100 }),
  drawingTitle: text('drawing_title'),
  drawnBy: varchar('drawn_by', { length: 100 }),
  checkedBy: varchar('checked_by', { length: 100 }),
  approvedByName: varchar('approved_by_name', { length: 100 }),
  issueDate: varchar('issue_date', { length: 50 }),
  issueNo: varchar('issue_no', { length: 20 }),
  material: varchar('material', { length: 300 }),
  scale: varchar('scale', { length: 50 }),
  company: varchar('company', { length: 200 }),
  unit: varchar('unit', { length: 10 }).notNull().default('mm'),
  generalTolerance: varchar('general_tolerance', { length: 200 }),
  balloonCount: integer('balloon_count'),
  notes: text('notes'),          // JSON: string[]
  pageCount: integer('page_count'),
  extractedAt: timestamp('extracted_at').notNull().defaultNow(),
})

// ─── Drawing Dimensions ───────────────────────────────────────────────────────

export const drawingDimensions = pgTable('drawing_dimensions', {
  id: uuid('id').primaryKey().defaultRandom(),
  revisionId: uuid('revision_id').notNull().references(() => drawingRevisions.id, { onDelete: 'cascade' }),
  balloonNo: varchar('balloon_no', { length: 10 }),
  dimensionName: varchar('dimension_name', { length: 100 }).notNull(),
  dimensionType: dimensionTypeEnum('dimension_type').notNull().default('OTHER'),
  // Parametric drawings (table-based — one row per size variant)
  isParametric: boolean('is_parametric').notNull().default(false),
  sizeVariant: varchar('size_variant', { length: 50 }),       // e.g. '2"', '6"'
  sapCode: varchar('sap_code', { length: 100 }),              // e.g. 'BTA0090A007001'
  // Values
  nominalValue: varchar('nominal_value', { length: 100 }),
  tolerancePlus: varchar('tolerance_plus', { length: 50 }),
  toleranceMinus: varchar('tolerance_minus', { length: 50 }),
  unit: varchar('unit', { length: 20 }).notNull().default('mm'),
  // GD&T
  gdtSymbol: varchar('gdt_symbol', { length: 20 }),
  datumReference: varchar('datum_reference', { length: 20 }),
  // Classification
  isCritical: boolean('is_critical').notNull().default(false),
  standardReference: varchar('standard_reference', { length: 200 }),
  notes: text('notes'),
  // Process mapping — link to a specific routing operation (gives sequence + machine type)
  routingOperationId: uuid('routing_operation_id').references(() => routingOperations.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

// ─── NC Programs ──────────────────────────────────────────────────────────────

export const ncPrograms = pgTable('nc_programs', {
  id: uuid('id').primaryKey().defaultRandom(),
  itemId: uuid('item_id').notNull().references(() => items.id),
  machineId: uuid('machine_id').notNull().references(() => machines.id),
  // Link to the specific routing operation this program executes
  routingOperationId: uuid('routing_operation_id').references(() => routingOperations.id, { onDelete: 'set null' }),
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

// ─── Relations ────────────────────────────────────────────────────────────────

export const drawingsRelations = relations(drawings, ({ one, many }) => ({
  item: one(items, { fields: [drawings.itemId], references: [items.id] }),
  revisions: many(drawingRevisions),
}))

export const drawingRevisionsRelations = relations(drawingRevisions, ({ one, many }) => ({
  drawing: one(drawings, { fields: [drawingRevisions.drawingId], references: [drawings.id] }),
  extraction: one(drawingExtractions, { fields: [drawingRevisions.id], references: [drawingExtractions.revisionId] }),
  dimensions: many(drawingDimensions),
}))

export const drawingExtractionsRelations = relations(drawingExtractions, ({ one }) => ({
  revision: one(drawingRevisions, { fields: [drawingExtractions.revisionId], references: [drawingRevisions.id] }),
}))

export const drawingDimensionsRelations = relations(drawingDimensions, ({ one }) => ({
  revision: one(drawingRevisions, { fields: [drawingDimensions.revisionId], references: [drawingRevisions.id] }),
  routingOperation: one(routingOperations, { fields: [drawingDimensions.routingOperationId], references: [routingOperations.id] }),
}))

export const ncProgramsRelations = relations(ncPrograms, ({ one, many }) => ({
  item: one(items, { fields: [ncPrograms.itemId], references: [items.id] }),
  machine: one(machines, { fields: [ncPrograms.machineId], references: [machines.id] }),
  routingOperation: one(routingOperations, { fields: [ncPrograms.routingOperationId], references: [routingOperations.id] }),
  versions: many(ncProgramVersions),
}))

export type Drawing = typeof drawings.$inferSelect
export type DrawingRevision = typeof drawingRevisions.$inferSelect
export type DrawingExtraction = typeof drawingExtractions.$inferSelect
export type DrawingDimension = typeof drawingDimensions.$inferSelect
export type NcProgram = typeof ncPrograms.$inferSelect
export type PpapDocument = typeof ppapDocuments.$inferSelect
