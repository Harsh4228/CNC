import {
  pgTable, uuid, varchar, timestamp, pgEnum,
  numeric, integer, text, boolean, index
} from 'drizzle-orm/pg-core'
import { relations, sql } from 'drizzle-orm'
import { machines, employees, shifts, tools } from './master.schema'
import { jobCards } from './production.schema'

export const jcActionEnum = pgEnum('jc_action', ['START', 'PAUSE', 'RESUME', 'STOP', 'COMPLETE'])
export const downtimeReasonEnum = pgEnum('downtime_reason', [
  'BREAKDOWN', 'NO_MATERIAL', 'POWER_CUT', 'CHANGEOVER',
  'WAITING_INSPECTION', 'NO_OPERATOR', 'PLANNED_MAINTENANCE', 'OTHER',
  'LUNCH_BREAK', 'URGENT_JOB', 'P1_LOT',
  // The columns of the shop's daily machine idle / down-time sheet
  'AIR_FAULT', 'CUTTING_OIL', 'NO_LOAD', 'SCRAP_REMOVE',
  // Machine connection: the machine stopped and nobody said why yet (the operator is asked on the tablet)
  'NOT_GIVEN',
])
/** Operator breaks: the operator picks the kind; the machine either keeps running or is stopped with a reason */
export const breakTypeEnum = pgEnum('break_type', ['LUNCH', 'TEA', 'WASHROOM', 'OTHER'])
/** OPERATOR_CHANGE = inside a shift; SHIFT_CHANGE = a shift ends and the next starts; LATE_START = first operator arrived after the shift began */
export const handoverKindEnum = pgEnum('handover_kind', ['OPERATOR_CHANGE', 'SHIFT_CHANGE', 'LATE_START'])
export const rejectCategoryEnum = pgEnum('reject_category', [
  'DIMENSION', 'MATERIAL', 'TOOL_WEAR', 'OPERATOR_ERROR', 'SETUP', 'MACHINE', 'OTHER'
])

export const jobCardLogs = pgTable('job_card_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  jobCardId: uuid('job_card_id').notNull().references(() => jobCards.id),
  operatorId: uuid('operator_id').notNull().references(() => employees.id),
  machineId: uuid('machine_id').notNull().references(() => machines.id),
  shiftId: uuid('shift_id').notNull().references(() => shifts.id),
  action: jcActionEnum('action').notNull(),
  timestamp: timestamp('timestamp').notNull().defaultNow(),
  notes: text('notes'),
}, (t) => ({
  jobIdx: index('job_card_logs_job_idx').on(t.jobCardId),
  operatorTimeIdx: index('job_card_logs_operator_time_idx').on(t.operatorId, t.timestamp),
  machineTimeIdx: index('job_card_logs_machine_time_idx').on(t.machineId, t.timestamp),
  shiftIdx: index('job_card_logs_shift_idx').on(t.shiftId),
}))

export const pieceLogs = pgTable('piece_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  jobCardId: uuid('job_card_id').notNull().references(() => jobCards.id),
  operatorId: uuid('operator_id').notNull().references(() => employees.id),
  shiftId: uuid('shift_id').notNull().references(() => shifts.id),
  goodQty: numeric('good_qty', { precision: 12, scale: 3 }).notNull().default('0'),
  rejectQty: numeric('reject_qty', { precision: 12, scale: 3 }).notNull().default('0'),
  loggedAt: timestamp('logged_at').notNull().defaultNow(),
}, (t) => ({
  jobIdx: index('piece_logs_job_idx').on(t.jobCardId),
  operatorTimeIdx: index('piece_logs_operator_time_idx').on(t.operatorId, t.loggedAt),
  shiftIdx: index('piece_logs_shift_idx').on(t.shiftId),
}))

export const pieceRejectLog = pgTable('piece_reject_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  pieceLogId: uuid('piece_log_id').notNull().references(() => pieceLogs.id),
  rejectReasonId: uuid('reject_reason_id').notNull(),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
})

export const downtimeLogs = pgTable('downtime_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  jobCardId: uuid('job_card_id').references(() => jobCards.id),
  machineId: uuid('machine_id').notNull().references(() => machines.id),
  operatorId: uuid('operator_id').references(() => employees.id),
  shiftId: uuid('shift_id').notNull().references(() => shifts.id),
  startTime: timestamp('start_time').notNull(),
  endTime: timestamp('end_time'),
  durationMin: numeric('duration_min', { precision: 8, scale: 2 }),
  reasonCategory: downtimeReasonEnum('reason_category').notNull(),
  description: text('description'),
  maintenanceTicketId: uuid('maintenance_ticket_id'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  // "Is this machine down right now?" — only the open downtime rows
  machineOpenIdx: index('downtime_logs_machine_open_idx').on(t.machineId).where(sql`${t.endTime} is null`),
  jobIdx: index('downtime_logs_job_idx').on(t.jobCardId),
  operatorIdx: index('downtime_logs_operator_idx').on(t.operatorId),
  shiftIdx: index('downtime_logs_shift_idx').on(t.shiftId),
}))

/** Operator break. Open row (ended_at null) = on break now. */
export const operatorBreaks = pgTable('operator_breaks', {
  id: uuid('id').primaryKey().defaultRandom(),
  operatorId: uuid('operator_id').notNull().references(() => employees.id),
  machineId: uuid('machine_id').references(() => machines.id),
  shiftId: uuid('shift_id').references(() => shifts.id),
  /** The task paused by this break (machine stopped) — resumed when the break ends */
  taskId: uuid('task_id'),
  breakType: breakTypeEnum('break_type').notNull(),
  startedAt: timestamp('started_at').notNull(),
  endedAt: timestamp('ended_at'),
  /** true: the machine kept cycling through the break; false: it was stopped (stop_reason says why) */
  machineRunning: boolean('machine_running').notNull().default(true),
  stopReason: downtimeReasonEnum('stop_reason'),
  notes: text('notes'),
  /** Login that recorded it (a manager can record it for the operator) */
  recordedBy: uuid('recorded_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  operatorIdx: index('operator_breaks_operator_idx').on(t.operatorId, t.startedAt),
  machineIdx: index('operator_breaks_machine_idx').on(t.machineId, t.startedAt),
  openIdx: index('operator_breaks_open_idx').on(t.operatorId).where(sql`${t.endedAt} is null`),
}))

/** Who took over a machine from whom, and when each side really stopped / started — the gap between is shown on the reports. */
export const shiftHandovers = pgTable('shift_handovers', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: handoverKindEnum('kind').notNull(),
  machineId: uuid('machine_id').notNull().references(() => machines.id),
  taskId: uuid('task_id'),
  fromOperatorId: uuid('from_operator_id').references(() => employees.id),
  toOperatorId: uuid('to_operator_id').notNull().references(() => employees.id),
  /** When the outgoing operator really stopped (null for a late start) */
  endedAt: timestamp('ended_at'),
  /** When the incoming operator really started */
  startedAt: timestamp('started_at').notNull(),
  /** A piece was mid-cycle at the handover (it stays on the machine, the cycle time continues) */
  midCycle: boolean('mid_cycle').notNull().default(false),
  notes: text('notes'),
  recordedBy: uuid('recorded_by'),
  /** The other operator was told (they were not the one who recorded it) */
  notifiedAt: timestamp('notified_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  machineIdx: index('shift_handovers_machine_idx').on(t.machineId, t.startedAt),
  toIdx: index('shift_handovers_to_idx').on(t.toOperatorId, t.startedAt),
  fromIdx: index('shift_handovers_from_idx').on(t.fromOperatorId, t.endedAt),
}))

export const toolConsumptionLogs = pgTable('tool_consumption_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  jobCardId: uuid('job_card_id').notNull().references(() => jobCards.id),
  toolId: uuid('tool_id').notNull().references(() => tools.id),
  piecesConsumed: numeric('pieces_consumed', { precision: 12, scale: 3 }),
  hoursConsumed: numeric('hours_consumed', { precision: 8, scale: 3 }),
  lifeRemainingAfter: numeric('life_remaining_after', { precision: 12, scale: 3 }),
  loggedAt: timestamp('logged_at').notNull().defaultNow(),
}, (t) => ({
  jobIdx: index('tool_consumption_logs_job_idx').on(t.jobCardId),
  toolIdx: index('tool_consumption_logs_tool_idx').on(t.toolId),
}))

export const jobCardLogsRelations = relations(jobCardLogs, ({ one }) => ({
  jobCard: one(jobCards, { fields: [jobCardLogs.jobCardId], references: [jobCards.id] }),
  operator: one(employees, { fields: [jobCardLogs.operatorId], references: [employees.id] }),
  machine: one(machines, { fields: [jobCardLogs.machineId], references: [machines.id] }),
}))

export type JobCardLog = typeof jobCardLogs.$inferSelect
export type PieceLog = typeof pieceLogs.$inferSelect
export type DowntimeLog = typeof downtimeLogs.$inferSelect
