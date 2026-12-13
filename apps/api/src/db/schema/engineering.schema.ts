import {
  pgTable, uuid, varchar, boolean, timestamp, pgEnum, integer, numeric, text, jsonb, index, uniqueIndex, type AnyPgColumn, smallint
} from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { items, vendors, machines, operations, routingOperations, gauges } from './master.schema'

export const ppapStatusEnum = pgEnum('ppap_status', ['PENDING', 'SUBMITTED', 'APPROVED', 'REJECTED'])

// CASTING = casting / forging (blank) drawing, MODEL_3D = 3D model file (STEP, IGES, STL…) — kept with the item, never the primary
export const drawingTypeEnum = pgEnum('drawing_type', ['PART', 'ASSEMBLY', 'PROCESS', 'INSPECTION', 'CASTING', 'MODEL_3D'])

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
  title: varchar('title', { length: 300 }),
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
  // 3D model (STEP / IGES / STL…) of this same revision — same drawing number, same revision letter
  modelFilePath: varchar('model_file_path', { length: 500 }),
  // Finish-drawing revision → the casting / forging drawing revision it is made from (the package of this revision)
  castingRevisionId: uuid('casting_revision_id').references((): AnyPgColumn => drawingRevisions.id),
  changeNotes: text('change_notes'),
  // When the customer sent this revision, and their reference (ECN / letter no)
  receivedDate: timestamp('received_date'),
  customerRef: varchar('customer_ref', { length: 100 }),
  approvedBy: uuid('approved_by'),
  approvedAt: timestamp('approved_at'),
  isCurrent: boolean('is_current').notNull().default(false),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

// ─── Drawing Extraction Runs (v2 pipeline) ────────────────────────────────────
// One row per AI reading: which providers / models / prompt versions produced it, the raw answers of both calls,
// the final result, review flags and limits per size. Kept as history (a re-read adds a run).

export const drawingExtractionRuns = pgTable('drawing_extraction_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  // null until the drawing is saved (new item from drawing: read before the revision exists)
  revisionId: uuid('revision_id').references(() => drawingRevisions.id, { onDelete: 'cascade' }),
  fileName: varchar('file_name', { length: 200 }),
  pipeline: varchar('pipeline', { length: 10 }).notNull().default('v2'),
  status: varchar('status', { length: 20 }).notNull(),                     // OK | VERIFY_SKIPPED | VERIFY_FAILED | VERIFY_DISCARDED
  extractProvider: varchar('extract_provider', { length: 20 }).notNull(),
  extractModel: varchar('extract_model', { length: 100 }).notNull(),
  extractPromptVersion: varchar('extract_prompt_version', { length: 100 }).notNull(),
  verifyProvider: varchar('verify_provider', { length: 20 }),
  verifyModel: varchar('verify_model', { length: 100 }),
  verifyPromptVersion: varchar('verify_prompt_version', { length: 100 }),
  calls: jsonb('calls'),                       // per call: mode, temperature, tokens, time, attempts, images / dpi
  draftResult: jsonb('draft_result'),          // call 1 answer
  verifiedResult: jsonb('verified_result'),    // call 2 answer (with review_log)
  finalResult: jsonb('final_result'),          // what was used, in the prompt's shape
  flagsByBalloon: jsonb('flags_by_balloon'),   // { "12": [{ code, message }] }
  runFlags: jsonb('run_flags'),                // [{ code, message }]
  computedLimits: jsonb('computed_limits'),    // { size: [{ balloon, nominal, lsl, usl, … }] }
  flaggedCount: integer('flagged_count').notNull().default(0),
  durationMs: integer('duration_ms'),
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
  // How the data was read and what else the drawing told us
  method: varchar('method', { length: 10 }).notNull().default('TEXT'),   // AI | TEXT
  aiModel: varchar('ai_model', { length: 60 }),
  partType: varchar('part_type', { length: 30 }),                        // TURNED | PRISMATIC | TURN_MILL | SHEET_METAL | OTHER
  partDescription: text('part_description'),
  heatTreatment: varchar('heat_treatment', { length: 300 }),
  surfaceTreatment: varchar('surface_treatment', { length: 300 }),
  generalSurfaceFinish: varchar('general_surface_finish', { length: 100 }),
  stockSuggestion: varchar('stock_suggestion', { length: 300 }),
  warnings: text('warnings'),    // JSON: string[] — what could not be read with confidence
  // Table ("parametric") drawings: one row per size, e.g. 2" → SAP code + ØA/ØB/PCD… values
  isParametric: boolean('is_parametric').notNull().default(false),
  variants: jsonb('variants'),                                            // [{ size, itemCode, values: { ØA: '52.5', … } }]
  selectedVariant: varchar('selected_variant', { length: 50 }),           // size the item is made in
  itemCode: varchar('item_code', { length: 100 }),                        // part no / SAP code of the selected size
  // Engineer-set tolerance for dimensions the drawing gives none for (e.g. '±0.5', '±0.5' for angles)
  defaultTolerance: varchar('default_tolerance', { length: 40 }),
  defaultAngleTolerance: varchar('default_angle_tolerance', { length: 40 }),
  rawResult: jsonb('raw_result'),
  // v2 pipeline run this transcription came from (provider / model / prompt version, review flags)
  runId: uuid('run_id').references(() => drawingExtractionRuns.id, { onDelete: 'set null' }),
  extractedAt: timestamp('extracted_at').notNull().defaultNow(),
})

// ─── Drawing Dimensions ───────────────────────────────────────────────────────

export const drawingDimensions = pgTable('drawing_dimensions', {
  id: uuid('id').primaryKey().defaultRandom(),
  revisionId: uuid('revision_id').notNull().references(() => drawingRevisions.id, { onDelete: 'cascade' }),
  balloonNo: varchar('balloon_no', { length: 10 }),
  // Where it is on the drawing, as fractions of the page (0..1 from the top left): anchor = the callout, balloon = the circle
  balloonPage: integer('balloon_page'),
  anchorX: numeric('anchor_x', { precision: 7, scale: 5 }),
  anchorY: numeric('anchor_y', { precision: 7, scale: 5 }),
  balloonX: numeric('balloon_x', { precision: 7, scale: 5 }),
  balloonY: numeric('balloon_y', { precision: 7, scale: 5 }),
  // How the circle looks, as the person chose it: #rrggbb and percent of the normal size. Empty = red, 100
  balloonColor: varchar('balloon_color', { length: 7 }),
  balloonSize: smallint('balloon_size'),
  // Room the value takes round the anchor, stretched by hand: width / height as fractions of the PAGE WIDTH
  markW: numeric('mark_w', { precision: 7, scale: 5 }),
  markH: numeric('mark_h', { precision: 7, scale: 5 }),
  dimensionName: varchar('dimension_name', { length: 100 }).notNull(),
  featureDescription: varchar('feature_description', { length: 300 }),  // e.g. 'Bearing seat OD'
  quantity: integer('quantity').notNull().default(1),                   // '4X' callouts
  fitClass: varchar('fit_class', { length: 20 }),                       // ISO fit e.g. h6, H7
  surfaceFinishRa: varchar('surface_finish_ra', { length: 20 }),
  source: varchar('source', { length: 10 }).notNull().default('MANUAL'), // AI | TEXT | EXCEL | MANUAL — re-extract keeps MANUAL / EXCEL rows
  // AI / TEXT / EXCEL rows are suggestions until a person verifies them; manual entry counts as verified
  verifiedAt: timestamp('verified_at'),
  verifiedBy: uuid('verified_by'),
  // v2 pipeline: why this row needs a closer look ([{ code, message }], see drawingPipeline/review.ts)
  reviewFlags: jsonb('review_flags'),
  // Tolerance as printed and the limits computed from it (server-side, never guessed by the AI)
  toleranceText: varchar('tolerance_text', { length: 60 }),              // '±0.5', '-1.0', 'h6', 'min'
  limitType: varchar('limit_type', { length: 12 }),                       // BILATERAL | MIN | MAX | REF | BASIC
  toleranceSource: varchar('tolerance_source', { length: 20 }),          // DRAWING | ISO286 | ISO2768 | STANDARD | NONE
  upperLimit: varchar('upper_limit', { length: 40 }),
  lowerLimit: varchar('lower_limit', { length: 40 }),
  tableColumn: varchar('table_column', { length: 40 }),                  // size-table column the value comes from
  featureKind: varchar('feature_kind', { length: 10 }),                  // EXTERNAL | INTERNAL | NA
  measuringInstrument: varchar('measuring_instrument', { length: 200 }),
  gaugeId: uuid('gauge_id').references(() => gauges.id, { onDelete: 'set null' }),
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
  // A program is written for a machine TYPE + controller (the job runs on whichever machine is free);
  // a specific machine is optional (e.g. a program proven only on one machine)
  machineType: varchar('machine_type', { length: 30 }),
  controller: varchar('controller', { length: 30 }),
  machineId: uuid('machine_id').references(() => machines.id),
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
  // Prove-out: DRAFT → PROVEN (first piece OK on the machine) → RELEASED (the one operators get; it is current)
  status: varchar('status', { length: 10 }).notNull().default('DRAFT'),
  provenAt: timestamp('proven_at'),
  provenBy: uuid('proven_by'),
  releasedAt: timestamp('released_at'),
  releasedBy: uuid('released_by'),
  isCurrent: boolean('is_current').notNull().default(false),
  // Setup plan (AI-generated, programmer-approved JSON)
  setupPlan: jsonb('setup_plan'),
  /** Who checked the AI setup plan and when — until then it is only a suggestion (no code from it, no prove) */
  setupPlanApprovedBy: uuid('setup_plan_approved_by'),
  setupPlanApprovedAt: timestamp('setup_plan_approved_at'),
  // Simulation sign-off
  simulationStatus: varchar('simulation_status', { length: 10 }),   // 'PASS' | 'FAIL'
  simulationTool: varchar('simulation_tool', { length: 20 }),        // 'NX' | 'VERICUT' | 'MASTERCAM' | 'FUSION360' | 'OTHER'
  simulationNote: text('simulation_note'),
  simulationScreenshotPath: varchar('simulation_screenshot_path', { length: 500 }),
  simulationVerifiedBy: uuid('simulation_verified_by'),
  simulationVerifiedAt: timestamp('simulation_verified_at'),
  /** The programmer's declarations for a PASS (posted code simulated, machine model, fixture, no collision…) */
  simulationChecklist: jsonb('simulation_checklist'),
  /** The machine whose model the program was simulated on */
  simulationMachineId: uuid('simulation_machine_id'),
  /** sha256 of the NC file that was simulated — any other code is not covered by this sign-off */
  simulationCodeHash: varchar('simulation_code_hash', { length: 64 }),
  // Source of the NC code
  source: varchar('source', { length: 20 }),  // 'UPLOAD' | 'AI' | 'MANUAL' | 'CAM_MERGED'
  /** Who last put code into this version (upload, editor, AI, CAM placeholder) — the checker must be someone else */
  codeUpdatedBy: uuid('code_updated_by'),
  /**
   * Sent for prove-out: the next batch runs this draft on the machine, and the first-off approval of that
   * run proves it (PROVEN). Cleared when the code changes.
   */
  trialRequestedAt: timestamp('trial_requested_at'),
  trialRequestedBy: uuid('trial_requested_by'),
  /** The production task whose first-off approval proved this version */
  provenByTaskId: uuid('proven_by_task_id'),
})

export const ppapRequirements = pgTable('ppap_requirements', {
  id: uuid('id').primaryKey().defaultRandom(),
  customerId: uuid('customer_id').notNull().references(() => vendors.id),
  itemId: uuid('item_id').references(() => items.id),
  docType: varchar('doc_type', { length: 100 }).notNull(),
  isRequired: boolean('is_required').notNull().default(true),
})

export const ppapDocuments = pgTable('ppap_documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  itemId: uuid('item_id').notNull().references(() => items.id),
  customerId: uuid('customer_id').notNull().references(() => vendors.id),
  docType: varchar('doc_type', { length: 100 }).notNull(),
  filePath: varchar('file_path', { length: 500 }),
  status: ppapStatusEnum('status').notNull().default('PENDING'),
  submittedAt: timestamp('submitted_at'),
  approvedAt: timestamp('approved_at'),
  notes: text('notes'),
})

// ─── Re-read requests (the "chat" with the AI on the Dimensions tab) ──────────
// Each reading the engineer asked for on a revision: their instructions, the balloons asked for (empty = all),
// and what came back. Kept on its own table: drawing_extractions is rewritten by every reading.

export const drawingReadRequests = pgTable('drawing_read_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  revisionId: uuid('revision_id').notNull().references(() => drawingRevisions.id, { onDelete: 'cascade' }),
  instructions: text('instructions'),
  /** "34-53" as typed; empty = the whole drawing */
  balloons: varchar('balloons', { length: 300 }),
  /** Balloons read in this reading, and the ones the drawing has that are still missing after it */
  found: integer('found'),
  stillMissing: varchar('still_missing', { length: 1000 }),
  /** OK | FAILED (with the reason in error) */
  status: varchar('status', { length: 10 }).notNull().default('OK'),
  error: text('error'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  revisionIdx: index('drawing_read_requests_revision_idx').on(t.revisionId),
}))

// ─── Customer queries on a drawing revision ──────────────────────────────────
// A question to the customer about something unclear on the drawing (a missing tolerance, 2D vs 3D mismatch).
// While any query on a revision is OPEN its routing cannot be approved, so the answer is never lost in a phone call.

export const drawingQueries = pgTable('drawing_queries', {
  id: uuid('id').primaryKey().defaultRandom(),
  revisionId: uuid('revision_id').notNull().references(() => drawingRevisions.id, { onDelete: 'cascade' }),
  /** The balloon (or area) the question is about, if any */
  balloonNo: varchar('balloon_no', { length: 20 }),
  question: text('question').notNull(),
  raisedBy: uuid('raised_by'),
  raisedAt: timestamp('raised_at').notNull().defaultNow(),
  answer: text('answer'),
  answeredBy: uuid('answered_by'),
  answeredAt: timestamp('answered_at'),
  /** OPEN | CLOSED */
  status: varchar('status', { length: 10 }).notNull().default('OPEN'),
}, (t) => ({
  revisionIdx: index('drawing_queries_revision_idx').on(t.revisionId),
}))

// ─── Work instructions ───────────────────────────────────────────────────────
// The controlling document of a step that has no NC program (conventional lathe, radial drill, grinder, deburr
// bench…): numbered cuts with tool, speed, feed and the size to hit. Same release control as a program:
// DRAFT → REVIEWED → RELEASED, the previous released version becomes SUPERSEDED; a released version is never edited.

export const workInstructions = pgTable('work_instructions', {
  id: uuid('id').primaryKey().defaultRandom(),
  itemId: uuid('item_id').notNull().references(() => items.id),
  routingOperationId: uuid('routing_operation_id').notNull().references(() => routingOperations.id, { onDelete: 'cascade' }),
  /** WI-<item code>-<op> */
  wiNo: varchar('wi_no', { length: 120 }).notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  stepIdx: uniqueIndex('work_instructions_step_uq').on(t.routingOperationId),
  itemIdx: index('work_instructions_item_idx').on(t.itemId),
}))

export interface WorkInstructionStep {
  text: string
  tool?: string | null
  speed?: string | null
  feed?: string | null
  depthOfCut?: string | null
  coolant?: string | null
  /** Size to hit and the gauge to check it with */
  check?: string | null
}

export const workInstructionVersions = pgTable('work_instruction_versions', {
  id: uuid('id').primaryKey().defaultRandom(),
  workInstructionId: uuid('work_instruction_id').notNull().references(() => workInstructions.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  /** DRAFT | REVIEWED | RELEASED | SUPERSEDED */
  status: varchar('status', { length: 12 }).notNull().default('DRAFT'),
  /** Part orientation, locating and clamping points, jaws or fixture, where to set zero */
  setupNotes: text('setup_notes'),
  /** Size and condition of the part coming from the previous step */
  inputCondition: text('input_condition'),
  steps: jsonb('steps').$type<WorkInstructionStep[]>().notNull().default([]),
  /** Gear / broaching / special machines: cutter, change gears, index plate, stroke */
  machineSettings: text('machine_settings'),
  safetyNotes: text('safety_notes'),
  changeNote: text('change_note'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
  reviewedBy: uuid('reviewed_by'),
  reviewedAt: timestamp('reviewed_at'),
  releasedBy: uuid('released_by'),
  releasedAt: timestamp('released_at'),
}, (t) => ({
  wiIdx: index('work_instruction_versions_wi_idx').on(t.workInstructionId),
  versionUq: uniqueIndex('work_instruction_versions_uq').on(t.workInstructionId, t.version),
}))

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
export type NcProgramVersion = typeof ncProgramVersions.$inferSelect
export type PpapDocument = typeof ppapDocuments.$inferSelect
export type DrawingQuery = typeof drawingQueries.$inferSelect
export type WorkInstruction = typeof workInstructions.$inferSelect
export type WorkInstructionVersion = typeof workInstructionVersions.$inferSelect
