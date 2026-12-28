// Piece-level traceability and operator time recording.
//
//   batch ─┬─ pieces PI1729-12-20 (from raw-material lot / heat LOT-000123)
//               │     ├─ piece 1  → serial PI1729-12-20-001
//               │     ├─ piece 2  → serial PI1729-12-20-002 …
//               │     └─ every piece passes every operation (job card) of the routing: piece_operations
//               └─ job cards (one per routing step)
//
//   job_time_logs: what the operator was doing, when — setup, loading, cycle, unloading, inspection… on which
//   piece. One activity runs at a time per job card; starting the next one ends the previous.
//   piece_measurements: inspection results per piece and characteristic (uploaded or typed), matched to the
//   drawing's dimensions by balloon number.
//
//   lot_tasks (docs/production-tasks.md): the real work — a set of pieces of one lot at one operation, on one
//   machine, by one operator. Every piece operation belongs to exactly one task of its operation.
import {
  pgTable, uuid, varchar, integer, text, timestamp, numeric, pgEnum, index, uniqueIndex, boolean, type AnyPgColumn,
} from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { workOrders, jobCards } from './production.schema'
import { materialLots } from './stores.schema'
import { machines, employees, shifts, vendors } from './master.schema'
import { inspections, paramResultEnum } from './quality.schema'
import { drawingDimensions } from './engineering.schema'
import { users } from './auth.schema'
import { materialReturns } from './materialReturn.schema'

export const productionLotStatusEnum = pgEnum('production_lot_status', ['OPEN', 'IN_PROCESS', 'COMPLETED', 'ON_HOLD'])
/** RETURNED = sent back to the customer as it was (material_returns), out of production */
export const pieceStatusTrackEnum = pgEnum('piece_track_status', ['IN_PROCESS', 'OK', 'REJECTED', 'REWORK', 'SCRAPPED', 'RETURNED'])
/** QUEUED = in a task, not started; AT_VENDOR = outsourced, sent */
export const pieceOpStatusEnum = pgEnum('piece_op_status', ['IN_PROCESS', 'OK', 'REJECTED', 'REWORK', 'QUEUED', 'AT_VENDOR'])
/** OPEN = no machine yet */
export const lotTaskStatusEnum = pgEnum('lot_task_status', ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'PAUSED', 'DONE', 'CANCELLED'])
/** First-off (first piece after a setup): PENDING = not requested yet; REUSED = same setup as the machine's last task */
export const firstOffStatusEnum = pgEnum('first_off_status', [
  'NOT_REQUIRED', 'PENDING', 'REQUESTED', 'APPROVED', 'REJECTED', 'OVERRIDDEN', 'REUSED',
])
/**
 * Operator activities (industry time categories):
 *  SETUP, FIRST_PIECE        — per lot / changeover
 *  LOADING, CYCLE, UNLOADING — per piece (cycle = machine cutting time)
 *  INSPECTION, DEBURRING     — per piece, at the machine
 *  TOOL_CHANGE               — insert change / offset correction
 *  WAITING, OTHER            — losses (waiting for material, crane, inspector, instructions…)
 */
export const activityTypeEnum = pgEnum('activity_type', [
  'SETUP', 'FIRST_PIECE', 'LOADING', 'CYCLE', 'UNLOADING', 'INSPECTION', 'DEBURRING', 'TOOL_CHANGE', 'WAITING', 'OTHER',
])

export const productionLots = pgTable('production_lots', {
  id: uuid('id').primaryKey().defaultRandom(),
  lotNo: varchar('lot_no', { length: 50 }).notNull().unique(),
  woId: uuid('wo_id').notNull().references(() => workOrders.id),
  /** Raw-material lot / heat the pieces are made from */
  materialLotId: uuid('material_lot_id').references(() => materialLots.id),
  qty: integer('qty').notNull(),
  status: productionLotStatusEnum('status').notNull().default('OPEN'),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  woIdx: index('production_lots_wo_idx').on(t.woId),
}))

export const productionPieces = pgTable('production_pieces', {
  id: uuid('id').primaryKey().defaultRandom(),
  lotId: uuid('lot_id').notNull().references(() => productionLots.id, { onDelete: 'cascade' }),
  /** 1, 2, 3 … within the lot */
  pieceNo: integer('piece_no').notNull(),
  /** Batch no. + piece no., e.g. PI1729-12-20-009 — engraved / tagged on the part */
  serialNo: varchar('serial_no', { length: 70 }).notNull().unique(),
  status: pieceStatusTrackEnum('status').notNull().default('IN_PROCESS'),
  /** Summary of its measurements: OK, NG, or null when none recorded */
  inspectionResult: varchar('inspection_result', { length: 10 }),
  rejectReason: varchar('reject_reason', { length: 100 }),
  /** The return challan it went back to the customer on (status RETURNED) */
  returnId: uuid('return_id').references(() => materialReturns.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  lotPieceUq: uniqueIndex('production_pieces_lot_piece_uq').on(t.lotId, t.pieceNo),
}))

/** Pieces of one lot at one operation (job card), on one machine, by one operator. Counters are recomputed. */
export const lotTasks = pgTable('lot_tasks', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** T-26-00012 */
  taskNo: varchar('task_no', { length: 50 }).notNull().unique(),
  woId: uuid('wo_id').notNull().references(() => workOrders.id),
  /** The operation (routing step of the batch) */
  jobCardId: uuid('job_card_id').notNull().references(() => jobCards.id, { onDelete: 'cascade' }),
  lotId: uuid('lot_id').notNull().references(() => productionLots.id, { onDelete: 'cascade' }),
  /** Copied from the operation */
  sequence: integer('sequence').notNull(),
  machineId: uuid('machine_id').references(() => machines.id),
  operatorId: uuid('operator_id').references(() => employees.id),
  /** Order in the machine queue, lower first */
  queueRank: integer('queue_rank').notNull().default(0),
  status: lotTaskStatusEnum('status').notNull().default('OPEN'),
  /** Pieces in the task (pieces rejected at an earlier operation not counted) */
  plannedQty: integer('planned_qty').notNull().default(0),
  qtyOk: integer('qty_ok').notNull().default(0),
  qtyRejected: integer('qty_rejected').notNull().default(0),
  qtyRework: integer('qty_rework').notNull().default(0),
  assignedBy: uuid('assigned_by'),
  assignedAt: timestamp('assigned_at'),
  firstOffStatus: firstOffStatusEnum('first_off_status').notNull().default('PENDING'),
  firstOffPieceId: uuid('first_off_piece_id').references(() => productionPieces.id, { onDelete: 'set null' }),
  firstOffRequestedAt: timestamp('first_off_requested_at'),
  /** Login that approved / rejected / overrode the first-off */
  firstOffBy: uuid('first_off_by').references(() => users.id, { onDelete: 'set null' }),
  firstOffAt: timestamp('first_off_at'),
  firstOffNote: text('first_off_note'),
  /**
   * Pieces in this task's trial batch, frozen when the task is created. 0 = no trial batch: the older one-piece first-off
   * applies and no piece is locked (every task created before trial batches existed is 0).
   */
  trialQty: integer('trial_qty').notNull().default(0),
  /** The setting approval report that decides the trial batch (null until the batch is sent) */
  settingApprovalId: uuid('setting_approval_id'),
  /** Task whose approved first-off this one reuses (same routing step, same machine, nothing in between) */
  firstOffReusedFrom: uuid('first_off_reused_from').references((): AnyPgColumn => lotTasks.id, { onDelete: 'set null' }),
  startedAt: timestamp('started_at'),
  completedAt: timestamp('completed_at'),
  // Outsourced step
  isExternal: boolean('is_external').notNull().default(false),
  vendorId: uuid('vendor_id').references(() => vendors.id),
  challanNo: varchar('challan_no', { length: 100 }),
  sentAt: timestamp('sent_at'),
  sentQty: integer('sent_qty').notNull().default(0),
  expectedReturn: timestamp('expected_return'),
  receivedAt: timestamp('received_at'),
  notes: text('notes'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, (t) => ({
  woIdx: index('lot_tasks_wo_idx').on(t.woId),
  jobIdx: index('lot_tasks_job_idx').on(t.jobCardId),
  machineIdx: index('lot_tasks_machine_idx').on(t.machineId, t.status),
  statusIdx: index('lot_tasks_status_idx').on(t.status),
  // An operator's task list; the tasks of one lot
  operatorIdx: index('lot_tasks_operator_idx').on(t.operatorId, t.status),
  lotIdx: index('lot_tasks_lot_idx').on(t.lotId),
  // FK lookups: first-off piece / approver / reused task, outsourcing vendor
  firstOffPieceIdx: index('lot_tasks_first_off_piece_idx').on(t.firstOffPieceId),
  firstOffByIdx: index('lot_tasks_first_off_by_idx').on(t.firstOffBy),
  firstOffReusedFromIdx: index('lot_tasks_first_off_reused_from_idx').on(t.firstOffReusedFrom),
  vendorIdx: index('lot_tasks_vendor_idx').on(t.vendorId),
}))

/** One piece at one operation (job card): who, which machine, when, result. */
export const pieceOperations = pgTable('piece_operations', {
  id: uuid('id').primaryKey().defaultRandom(),
  pieceId: uuid('piece_id').notNull().references(() => productionPieces.id, { onDelete: 'cascade' }),
  jobCardId: uuid('job_card_id').notNull().references(() => jobCards.id),
  /** The piece's task at this operation (task-based batches) */
  taskId: uuid('task_id').references(() => lotTasks.id, { onDelete: 'set null' }),
  status: pieceOpStatusEnum('status').notNull().default('IN_PROCESS'),
  operatorId: uuid('operator_id').references(() => employees.id),
  machineId: uuid('machine_id').references(() => machines.id),
  startedAt: timestamp('started_at').notNull().defaultNow(),
  completedAt: timestamp('completed_at'),
  rejectReason: varchar('reject_reason', { length: 100 }),
  notes: text('notes'),
}, (t) => ({
  pieceJobUq: uniqueIndex('piece_operations_piece_job_uq').on(t.pieceId, t.jobCardId),
  jobIdx: index('piece_operations_job_idx').on(t.jobCardId),
  taskIdx: index('piece_operations_task_idx').on(t.taskId),
  operatorIdx: index('piece_operations_operator_idx').on(t.operatorId),
  machineStartedIdx: index('piece_operations_machine_started_idx').on(t.machineId, t.startedAt),
}))

/** Operator timeline: one row per activity period. Open row (ended_at null) = running now. */
export const jobTimeLogs = pgTable('job_time_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  jobCardId: uuid('job_card_id').notNull().references(() => jobCards.id),
  /** Time is booked to a task (task-based batches) */
  taskId: uuid('task_id').references(() => lotTasks.id, { onDelete: 'set null' }),
  lotId: uuid('lot_id').references(() => productionLots.id),
  pieceId: uuid('piece_id').references(() => productionPieces.id, { onDelete: 'set null' }),
  operatorId: uuid('operator_id').references(() => employees.id),
  machineId: uuid('machine_id').references(() => machines.id),
  shiftId: uuid('shift_id').references(() => shifts.id),
  activity: activityTypeEnum('activity').notNull(),
  startedAt: timestamp('started_at').notNull(),
  endedAt: timestamp('ended_at'),
  durationSec: numeric('duration_sec', { precision: 10, scale: 1 }),
  /** Why it ended: SWITCH (next activity), STOP, PAUSE, PIECE_DONE, COMPLETE */
  endReason: varchar('end_reason', { length: 20 }),
  /** The timer button's name as set up in Admin → Work timers (e.g. "Chip cleaning"); null = the activity's own name */
  label: varchar('label', { length: 60 }),
  notes: text('notes'),
}, (t) => ({
  jobIdx: index('job_time_logs_job_idx').on(t.jobCardId),
  pieceIdx: index('job_time_logs_piece_idx').on(t.pieceId),
  taskIdx: index('job_time_logs_task_idx').on(t.taskId),
  // An operator's timers (running one, shift / productivity reports)
  operatorStartedIdx: index('job_time_logs_operator_started_idx').on(t.operatorId, t.startedAt),
  // A machine's timeline (OEE, machine reports); the timers of one lot / shift
  machineStartedIdx: index('job_time_logs_machine_started_idx').on(t.machineId, t.startedAt),
  lotIdx: index('job_time_logs_lot_idx').on(t.lotId),
  shiftIdx: index('job_time_logs_shift_idx').on(t.shiftId),
}))

/** Inspection result of one characteristic on one piece. */
export const pieceMeasurements = pgTable('piece_measurements', {
  id: uuid('id').primaryKey().defaultRandom(),
  pieceId: uuid('piece_id').notNull().references(() => productionPieces.id, { onDelete: 'cascade' }),
  jobCardId: uuid('job_card_id').references(() => jobCards.id),
  inspectionId: uuid('inspection_id').references(() => inspections.id),
  dimensionId: uuid('dimension_id').references(() => drawingDimensions.id, { onDelete: 'set null' }),
  balloonNo: varchar('balloon_no', { length: 10 }),
  characteristic: varchar('characteristic', { length: 200 }).notNull(),
  nominal: varchar('nominal', { length: 100 }),
  lowerLimit: numeric('lower_limit', { precision: 14, scale: 6 }),
  upperLimit: numeric('upper_limit', { precision: 14, scale: 6 }),
  measured: numeric('measured', { precision: 14, scale: 6 }),
  /** Attribute checks (thread gauge, visual): OK / NG as written */
  measuredText: varchar('measured_text', { length: 50 }),
  result: paramResultEnum('result'),
  unit: varchar('unit', { length: 20 }),
  instrument: varchar('instrument', { length: 100 }),
  /** UPLOAD (Excel / CSV report) or MANUAL */
  source: varchar('source', { length: 10 }).notNull().default('MANUAL'),
  /** Who measured: PROCESS = the operator at the machine (tablet), FINAL = the quality team. Both are kept side by side. */
  stage: varchar('stage', { length: 8 }).notNull().default('PROCESS'),
  measuredBy: uuid('measured_by'),
  measuredAt: timestamp('measured_at').notNull().defaultNow(),
}, (t) => ({
  pieceIdx: index('piece_measurements_piece_idx').on(t.pieceId),
}))

/**
 * A reading changed by quality (Quality → Production Check): the value before and after, why, and who. The reading
 * itself carries the corrected value (so SPC and every report see only that); this keeps what it was.
 * Never edited or deleted.
 */
export const pieceMeasurementEdits = pgTable('piece_measurement_edits', {
  id: uuid('id').primaryKey().defaultRandom(),
  measurementId: uuid('measurement_id').references(() => pieceMeasurements.id, { onDelete: 'set null' }),
  pieceId: uuid('piece_id').notNull().references(() => productionPieces.id, { onDelete: 'cascade' }),
  jobCardId: uuid('job_card_id').references(() => jobCards.id, { onDelete: 'set null' }),
  dimensionId: uuid('dimension_id').references(() => drawingDimensions.id, { onDelete: 'set null' }),
  characteristic: varchar('characteristic', { length: 200 }).notNull(),
  /** Whose reading it was: PROCESS = the operator's, FINAL = quality's */
  stage: varchar('stage', { length: 8 }).notNull(),
  oldMeasured: numeric('old_measured', { precision: 14, scale: 6 }),
  oldText: varchar('old_text', { length: 50 }),
  oldResult: paramResultEnum('old_result'),
  newMeasured: numeric('new_measured', { precision: 14, scale: 6 }),
  newText: varchar('new_text', { length: 50 }),
  newResult: paramResultEnum('new_result'),
  reason: varchar('reason', { length: 200 }).notNull(),
  editedBy: uuid('edited_by').references(() => users.id),
  editedAt: timestamp('edited_at').notNull().defaultNow(),
}, (t) => ({
  pieceIdx: index('piece_measurement_edits_piece_idx').on(t.pieceId, t.editedAt),
}))

/**
 * What quality decided about a piece after measuring it: ACCEPT (with a reason when a reading is out of limits — a
 * concession), REWORK (sent back to an earlier operation) or REJECT. Never edited; the piece and its operations carry
 * the effect, this keeps who decided what and why (and how many rework rounds a piece went through).
 */
export const pieceDecisions = pgTable('piece_decisions', {
  id: uuid('id').primaryKey().defaultRandom(),
  pieceId: uuid('piece_id').notNull().references(() => productionPieces.id, { onDelete: 'cascade' }),
  woId: uuid('wo_id').notNull().references(() => workOrders.id, { onDelete: 'cascade' }),
  decision: varchar('decision', { length: 10 }).notNull(),
  /** The operation the piece had reached */
  fromJobCardId: uuid('from_job_card_id').references(() => jobCards.id, { onDelete: 'set null' }),
  /** REWORK: the operation it is sent back to */
  toJobCardId: uuid('to_job_card_id').references(() => jobCards.id, { onDelete: 'set null' }),
  reason: varchar('reason', { length: 200 }),
  notes: text('notes'),
  /** The quality readings at the time (latest per dimension) */
  okReadings: integer('ok_readings').notNull().default(0),
  ngReadings: integer('ng_readings').notNull().default(0),
  /** The NCR a rejection raised */
  ncrNo: varchar('ncr_no', { length: 50 }),
  decidedBy: uuid('decided_by').references(() => users.id),
  decidedAt: timestamp('decided_at').notNull().defaultNow(),
}, (t) => ({
  pieceIdx: index('piece_decisions_piece_idx').on(t.pieceId, t.decidedAt),
  woIdx: index('piece_decisions_wo_idx').on(t.woId),
}))

export const productionLotsRelations = relations(productionLots, ({ one, many }) => ({
  workOrder: one(workOrders, { fields: [productionLots.woId], references: [workOrders.id] }),
  materialLot: one(materialLots, { fields: [productionLots.materialLotId], references: [materialLots.id] }),
  pieces: many(productionPieces),
}))

export const productionPiecesRelations = relations(productionPieces, ({ one, many }) => ({
  lot: one(productionLots, { fields: [productionPieces.lotId], references: [productionLots.id] }),
  operations: many(pieceOperations),
  measurements: many(pieceMeasurements),
}))

export type PieceDecision = typeof pieceDecisions.$inferSelect
export type ProductionLot = typeof productionLots.$inferSelect
export type ProductionPiece = typeof productionPieces.$inferSelect
export type ActivityType = (typeof activityTypeEnum.enumValues)[number]
export type LotTask = typeof lotTasks.$inferSelect
export type LotTaskStatus = (typeof lotTaskStatusEnum.enumValues)[number]
export type FirstOffStatus = (typeof firstOffStatusEnum.enumValues)[number]
export type PieceOpStatus = (typeof pieceOpStatusEnum.enumValues)[number]
