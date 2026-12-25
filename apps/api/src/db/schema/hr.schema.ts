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
/** SELF: the person checked in / out themselves (top bar button, with the device's location when allowed) */
export const attendanceSourceEnum = pgEnum('attendance_source', ['MANUAL', 'TABLET', 'IMPORT', 'SELF'])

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
  /** Where a self check-in / check-out was done (device GPS, metres of accuracy); null = not shared. Private: hr.pii */
  inLat: numeric('in_lat', { precision: 9, scale: 6 }),
  inLng: numeric('in_lng', { precision: 9, scale: 6 }),
  inAccuracyM: integer('in_accuracy_m'),
  outLat: numeric('out_lat', { precision: 9, scale: 6 }),
  outLng: numeric('out_lng', { precision: 9, scale: 6 }),
  outAccuracyM: integer('out_accuracy_m'),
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

/** How a person is paid (HR → Salary → Pay settings). Kept apart from the employee row: it is pay data (hr.pii). */
export const wageTypeEnum = pgEnum('wage_type', ['MONTHLY', 'DAILY'])

export const employeePay = pgTable('employee_pay', {
  id: uuid('id').primaryKey().defaultRandom(),
  employeeId: uuid('employee_id').notNull().unique().references(() => employees.id),
  wageType: wageTypeEnum('wage_type').notNull().default('MONTHLY'),
  /** ₹ per month (MONTHLY) or per day worked (DAILY) */
  wageAmount: numeric('wage_amount', { precision: 12, scale: 2 }).notNull(),
  /** ₹ per overtime hour; null = twice the ordinary hourly rate (Factories Act s.59) */
  otRatePerHour: numeric('ot_rate_per_hour', { precision: 10, scale: 2 }),
  pfApplicable: boolean('pf_applicable').notNull().default(false),
  esiApplicable: boolean('esi_applicable').notNull().default(false),
  updatedBy: uuid('updated_by'),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

export const salaryRunStatusEnum = pgEnum('salary_run_status', ['DRAFT', 'FINAL'])

/** One salary run per month: DRAFT while it can be recalculated, FINAL once approved (then it never changes) */
export const salaryRuns = pgTable('salary_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  month: integer('month').notNull(),
  year: integer('year').notNull(),
  status: salaryRunStatusEnum('status').notNull().default('DRAFT'),
  totalGross: numeric('total_gross', { precision: 14, scale: 2 }).notNull().default('0'),
  totalNet: numeric('total_net', { precision: 14, scale: 2 }).notNull().default('0'),
  createdBy: uuid('created_by'),
  calculatedAt: timestamp('calculated_at').notNull().defaultNow(),
  finalizedBy: uuid('finalized_by'),
  finalizedAt: timestamp('finalized_at'),
}, (t) => ({
  monthUq: uniqueIndex('salary_runs_month_uq').on(t.year, t.month),
}))

const rupees = (name: string) => numeric(name, { precision: 12, scale: 2 }).notNull().default('0')

/** One person's salary in a run, with every figure it was worked out from (a snapshot: later changes do not move it) */
export const salaryRunLines = pgTable('salary_run_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  runId: uuid('run_id').notNull().references(() => salaryRuns.id, { onDelete: 'cascade' }),
  employeeId: uuid('employee_id').notNull().references(() => employees.id),
  wageType: wageTypeEnum('wage_type').notNull(),
  wageAmount: rupees('wage_amount'),
  daysInMonth: integer('days_in_month').notNull(),
  /** Paid days: worked + leave + week off + holiday (monthly); days worked (daily) */
  paidDays: numeric('paid_days', { precision: 5, scale: 1 }).notNull(),
  daysWorked: numeric('days_worked', { precision: 5, scale: 1 }).notNull(),
  absentDays: numeric('absent_days', { precision: 5, scale: 1 }).notNull().default('0'),
  otHours: numeric('ot_hours', { precision: 7, scale: 2 }).notNull().default('0'),
  otRate: rupees('ot_rate'),
  basicEarned: rupees('basic_earned'),
  otAmount: rupees('ot_amount'),
  incentive: rupees('incentive'),
  otherAddition: rupees('other_addition'),
  gross: rupees('gross'),
  pf: rupees('pf'),
  esi: rupees('esi'),
  advance: rupees('advance'),
  otherDeduction: rupees('other_deduction'),
  netPay: rupees('net_pay'),
  notes: varchar('notes', { length: 255 }),
}, (t) => ({
  runEmployeeUq: uniqueIndex('salary_run_lines_run_employee_uq').on(t.runId, t.employeeId),
  employeeIdx: index('salary_run_lines_employee_idx').on(t.employeeId),
}))

export type SalaryRun = typeof salaryRuns.$inferSelect
