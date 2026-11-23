import {
  pgTable, uuid, varchar, timestamp, pgEnum,
  numeric, integer, text, boolean, date, index, uniqueIndex
} from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { employees, shifts } from './master.schema'
import { jobCards } from './production.schema'

export const incentiveStatusEnum = pgEnum('incentive_status', ['DRAFT', 'APPROVED', 'PAID'])

export const employeeProductivity = pgTable('employee_productivity', {
  id: uuid('id').primaryKey().defaultRandom(),
  employeeId: uuid('employee_id').notNull().references(() => employees.id),
  jobCardId: uuid('job_card_id').notNull().references(() => jobCards.id),
  workDate: timestamp('work_date').notNull(),
  standardTimeMin: numeric('standard_time_min', { precision: 8, scale: 2 }),
  actualTimeMin: numeric('actual_time_min', { precision: 8, scale: 2 }),
  goodQty: numeric('good_qty', { precision: 12, scale: 3 }),
  rejectQty: numeric('reject_qty', { precision: 12, scale: 3 }),
  efficiencyPct: numeric('efficiency_pct', { precision: 6, scale: 2 }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const incentiveRecords = pgTable('incentive_records', {
  id: uuid('id').primaryKey().defaultRandom(),
  employeeId: uuid('employee_id').notNull().references(() => employees.id),
  periodFrom: timestamp('period_from').notNull(),
  periodTo: timestamp('period_to').notNull(),
  baseAmount: numeric('base_amount', { precision: 12, scale: 2 }).notNull(),
  efficiencyBonus: numeric('efficiency_bonus', { precision: 12, scale: 2 }).notNull().default('0'),
  qualityBonus: numeric('quality_bonus', { precision: 12, scale: 2 }).notNull().default('0'),
  totalAmount: numeric('total_amount', { precision: 12, scale: 2 }).notNull(),
  status: incentiveStatusEnum('status').notNull().default('DRAFT'),
  approvedBy: uuid('approved_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const trainingRecords = pgTable('training_records', {
  id: uuid('id').primaryKey().defaultRandom(),
  employeeId: uuid('employee_id').notNull().references(() => employees.id),
  trainingType: varchar('training_type', { length: 100 }),
  topic: varchar('topic', { length: 255 }).notNull(),
  conductedBy: varchar('conducted_by', { length: 255 }),
  conductedAt: timestamp('conducted_at').notNull(),
  validUntil: timestamp('valid_until'),
  certificatePath: varchar('certificate_path', { length: 500 }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

/** One mark per employee per day. HALF_DAY counts as half a day worked; LEAVE / WEEK_OFF / HOLIDAY are not "absent". */
export const attendanceStatusEnum = pgEnum('attendance_status', ['PRESENT', 'HALF_DAY', 'ABSENT', 'LEAVE', 'WEEK_OFF', 'HOLIDAY'])
/** Where the mark came from: typed by HR, taken over from the operator's tablet activity, or imported */
export const attendanceSourceEnum = pgEnum('attendance_source', ['MANUAL', 'TABLET', 'IMPORT'])

/**
 * Daily attendance register (HR → Attendance). `workDate` is the plant's calendar day the shift STARTS on, so a
 * night shift 20:30 → 08:30 belongs to the evening it began. In / out are real instants (UTC).
 */
export const attendance = pgTable('attendance', {
  id: uuid('id').primaryKey().defaultRandom(),
  employeeId: uuid('employee_id').notNull().references(() => employees.id),
  workDate: date('work_date', { mode: 'string' }).notNull(),
  shiftId: uuid('shift_id').references(() => shifts.id),
  status: attendanceStatusEnum('status').notNull(),
  inAt: timestamp('in_at'),
  outAt: timestamp('out_at'),
  overtimeMin: integer('overtime_min').notNull().default(0),
  source: attendanceSourceEnum('source').notNull().default('MANUAL'),
  notes: varchar('notes', { length: 255 }),
  /** Login that last saved the mark */
  markedBy: uuid('marked_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, (t) => ({
  employeeDayUq: uniqueIndex('attendance_employee_day_uq').on(t.employeeId, t.workDate),
  dayIdx: index('attendance_day_idx').on(t.workDate),
  shiftIdx: index('attendance_shift_idx').on(t.shiftId),
}))

export type EmployeeProductivity = typeof employeeProductivity.$inferSelect
export type IncentiveRecord = typeof incentiveRecords.$inferSelect
export type TrainingRecord = typeof trainingRecords.$inferSelect
export type Attendance = typeof attendance.$inferSelect
