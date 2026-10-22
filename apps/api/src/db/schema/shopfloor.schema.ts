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
  'WAITING_INSPECTION', 'NO_OPERATOR', 'PLANNED_MAINTENANCE', 'OTHER'
])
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
