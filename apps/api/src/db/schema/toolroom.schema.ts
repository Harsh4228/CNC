import {
  pgTable, uuid, varchar, timestamp, pgEnum,
  numeric, integer, text, boolean
} from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { tools, gauges, employees, customers } from './master.schema'
import { jobCards } from './production.schema'
import { inspections } from './quality.schema'

export const fixtureAssetTypeEnum = pgEnum('fixture_asset_type', ['DIE', 'MOLD', 'FIXTURE', 'JIG', 'TEMPLATE'])
export const fixtureOwnershipEnum = pgEnum('fixture_ownership', ['INTERNAL', 'CUSTOMER'])
export const fixtureStatusEnum = pgEnum('fixture_status', ['AVAILABLE', 'IN_USE', 'MAINTENANCE', 'RETIRED'])
export const calibrationResultEnum = pgEnum('calibration_result', ['PASS', 'FAIL'])

export const toolIssues = pgTable('tool_issues', {
  id: uuid('id').primaryKey().defaultRandom(),
  toolId: uuid('tool_id').notNull().references(() => tools.id),
  jobCardId: uuid('job_card_id').references(() => jobCards.id),
  issuedTo: uuid('issued_to').notNull().references(() => employees.id),
  issuedQty: integer('issued_qty').notNull().default(1),
  returnedQty: integer('returned_qty').notNull().default(0),
  issuedAt: timestamp('issued_at').notNull().defaultNow(),
  returnedAt: timestamp('returned_at'),
  conditionOnReturn: varchar('condition_on_return', { length: 100 }),
})

export const gaugeIssues = pgTable('gauge_issues', {
  id: uuid('id').primaryKey().defaultRandom(),
  gaugeId: uuid('gauge_id').notNull().references(() => gauges.id),
  jobCardId: uuid('job_card_id').references(() => jobCards.id),
  inspectionId: uuid('inspection_id').references(() => inspections.id),
  issuedTo: uuid('issued_to').notNull().references(() => employees.id),
  issuedAt: timestamp('issued_at').notNull().defaultNow(),
  returnedAt: timestamp('returned_at'),
  purpose: text('purpose'),
})

export const gaugeCalibrations = pgTable('gauge_calibrations', {
  id: uuid('id').primaryKey().defaultRandom(),
  gaugeId: uuid('gauge_id').notNull().references(() => gauges.id),
  calibrationDate: timestamp('calibration_date').notNull(),
  doneBy: varchar('done_by', { length: 255 }),
  certificateNo: varchar('certificate_no', { length: 100 }),
  validUntil: timestamp('valid_until'),
  result: calibrationResultEnum('result').notNull(),
  notes: text('notes'),
  filePath: varchar('file_path', { length: 500 }),
})

export const fixtureAssets = pgTable('fixture_assets', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  assetType: fixtureAssetTypeEnum('asset_type').notNull(),
  ownership: fixtureOwnershipEnum('ownership').notNull().default('INTERNAL'),
  customerId: uuid('customer_id').references(() => customers.id),
  currentLocation: varchar('current_location', { length: 255 }),
  status: fixtureStatusEnum('status').notNull().default('AVAILABLE'),
  lastUsedAt: timestamp('last_used_at'),
  nextMaintenanceDue: timestamp('next_maintenance_due'),
  notes: text('notes'),
})

export const fixtureMaintenanceLog = pgTable('fixture_maintenance_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  fixtureId: uuid('fixture_id').notNull().references(() => fixtureAssets.id),
  maintenanceType: varchar('maintenance_type', { length: 100 }),
  doneBy: uuid('done_by').references(() => employees.id),
  doneAt: timestamp('done_at').notNull(),
  nextDue: timestamp('next_due'),
  notes: text('notes'),
  cost: numeric('cost', { precision: 12, scale: 2 }),
})

export type ToolIssue = typeof toolIssues.$inferSelect
export type GaugeIssue = typeof gaugeIssues.$inferSelect
export type GaugeCalibration = typeof gaugeCalibrations.$inferSelect
export type FixtureAsset = typeof fixtureAssets.$inferSelect
