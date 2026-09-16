import {
  pgTable, uuid, varchar, timestamp, pgEnum,
  numeric, integer, text, boolean
} from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { employees } from './master.schema'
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

export type EmployeeProductivity = typeof employeeProductivity.$inferSelect
export type IncentiveRecord = typeof incentiveRecords.$inferSelect
export type TrainingRecord = typeof trainingRecords.$inferSelect
