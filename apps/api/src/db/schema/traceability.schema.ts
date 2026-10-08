// Piece-level traceability and operator time recording.
//
//   work order ─┬─ production lot PL-26-00007 (from raw-material lot / heat LOT-000123)
//               │     ├─ piece 1  → serial PL-26-00007-001
//               │     ├─ piece 2  → serial PL-26-00007-002 …
//               │     └─ every piece passes every operation (job card) of the routing: piece_operations
//               └─ job cards (one per routing step)
//
//   job_time_logs: what the operator was doing, when — setup, loading, cycle, unloading, inspection… on which
//   piece. One activity runs at a time per job card; starting the next one ends the previous.
//   piece_measurements: inspection results per piece and characteristic (uploaded or typed), matched to the
//   drawing's dimensions by balloon number.
import { pgTable, uuid, varchar, integer, text, timestamp, numeric, pgEnum, index, uniqueIndex } from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { workOrders, jobCards } from './production.schema'
import { materialLots } from './stores.schema'
import { machines, employees, shifts } from './master.schema'
import { inspections, paramResultEnum } from './quality.schema'
import { drawingDimensions } from './engineering.schema'

export const productionLotStatusEnum = pgEnum('production_lot_status', ['OPEN', 'IN_PROCESS', 'COMPLETED', 'ON_HOLD'])
export const pieceStatusTrackEnum = pgEnum('piece_track_status', ['IN_PROCESS', 'OK', 'REJECTED', 'REWORK', 'SCRAPPED'])
export const pieceOpStatusEnum = pgEnum('piece_op_status', ['IN_PROCESS', 'OK', 'REJECTED', 'REWORK'])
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
  /** Lot no. + piece no., e.g. PL-26-00007-009 — engraved / tagged on the part */
  serialNo: varchar('serial_no', { length: 70 }).notNull().unique(),
  status: pieceStatusTrackEnum('status').notNull().default('IN_PROCESS'),
  /** Summary of its measurements: OK, NG, or null when none recorded */
  inspectionResult: varchar('inspection_result', { length: 10 }),
  rejectReason: varchar('reject_reason', { length: 100 }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  lotPieceUq: uniqueIndex('production_pieces_lot_piece_uq').on(t.lotId, t.pieceNo),
}))

/** One piece at one operation (job card): who, which machine, when, result. */
export const pieceOperations = pgTable('piece_operations', {
  id: uuid('id').primaryKey().defaultRandom(),
  pieceId: uuid('piece_id').notNull().references(() => productionPieces.id, { onDelete: 'cascade' }),
  jobCardId: uuid('job_card_id').notNull().references(() => jobCards.id),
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
}))

/** Operator timeline: one row per activity period. Open row (ended_at null) = running now. */
export const jobTimeLogs = pgTable('job_time_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  jobCardId: uuid('job_card_id').notNull().references(() => jobCards.id),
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
  notes: text('notes'),
}, (t) => ({
  jobIdx: index('job_time_logs_job_idx').on(t.jobCardId),
  pieceIdx: index('job_time_logs_piece_idx').on(t.pieceId),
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
  measuredBy: uuid('measured_by'),
  measuredAt: timestamp('measured_at').notNull().defaultNow(),
}, (t) => ({
  pieceIdx: index('piece_measurements_piece_idx').on(t.pieceId),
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

export type ProductionLot = typeof productionLots.$inferSelect
export type ProductionPiece = typeof productionPieces.$inferSelect
export type ActivityType = (typeof activityTypeEnum.enumValues)[number]
