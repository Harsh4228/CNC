import {
  pgTable, uuid, varchar, timestamp, pgEnum,
  numeric, integer, text, boolean, index
} from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { tools, gauges, employees, cuttingInserts, vendors, machines } from './master.schema'
import { jobCards } from './production.schema'
import { inspections } from './quality.schema'

export const fixtureAssetTypeEnum = pgEnum('fixture_asset_type', ['DIE', 'MOLD', 'FIXTURE', 'JIG', 'TEMPLATE'])
export const fixtureOwnershipEnum = pgEnum('fixture_ownership', ['INTERNAL', 'CUSTOMER'])
export const fixtureStatusEnum = pgEnum('fixture_status', ['AVAILABLE', 'IN_USE', 'MAINTENANCE', 'RETIRED'])
export const calibrationResultEnum = pgEnum('calibration_result', ['PASS', 'FAIL'])

export const toolingTxnTypeEnum = pgEnum('tooling_txn_type', ['OPENING', 'RECEIPT', 'ISSUE', 'RETURN', 'ADJUSTMENT', 'COUNT', 'SCRAP'])

/**
 * Every stock movement of a tool or cutting insert, never edited or deleted: who, when, how many, why and the balance
 * after it. An issue names the job and the operator, which is what ties tooling use to a job.
 */
export const toolingLedger = pgTable('tooling_ledger', {
  id: uuid('id').primaryKey().defaultRandom(),
  toolId: uuid('tool_id').references(() => tools.id),
  insertId: uuid('insert_id').references(() => cuttingInserts.id),
  txnType: toolingTxnTypeEnum('txn_type').notNull(),
  // Signed: + in, − out
  qty: integer('qty').notNull(),
  balanceAfter: integer('balance_after').notNull(),
  jobCardId: uuid('job_card_id').references(() => jobCards.id),
  employeeId: uuid('employee_id').references(() => employees.id),
  // The machine it was used / rejected on (operator changes at the machine); older lines: the job card's machine
  machineId: uuid('machine_id').references(() => machines.id),
  toolIssueId: uuid('tool_issue_id'),
  vendorId: uuid('vendor_id').references(() => vendors.id),
  challanNo: varchar('challan_no', { length: 100 }),
  unitPrice: numeric('unit_price', { precision: 12, scale: 2 }),
  reason: text('reason'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  toolIdx: index('tooling_ledger_tool_idx').on(t.toolId, t.createdAt),
  insertIdx: index('tooling_ledger_insert_idx').on(t.insertId, t.createdAt),
  jobIdx: index('tooling_ledger_job_idx').on(t.jobCardId),
}))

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

/**
 * Insert issue register (the crib's book): inserts handed to a person, and what came back later — good ones (back on
 * the shelf) and used ones handed in for scrap. Open while issued > good back + scrap back.
 */
export const insertIssues = pgTable('insert_issues', {
  id: uuid('id').primaryKey().defaultRandom(),
  insertId: uuid('insert_id').notNull().references(() => cuttingInserts.id),
  issuedTo: uuid('issued_to').notNull().references(() => employees.id),
  qty: integer('qty').notNull(),
  issuedAt: timestamp('issued_at').notNull().defaultNow(),
  jobCardId: uuid('job_card_id').references(() => jobCards.id),
  notes: text('notes'),
  goodReturned: integer('good_returned').notNull().default(0),
  scrapReturned: integer('scrap_returned').notNull().default(0),
  returnedAt: timestamp('returned_at'),
  receivedBy: uuid('received_by').references(() => employees.id),
  returnNotes: text('return_notes'),
  createdBy: uuid('created_by'),
}, (t) => ({
  insertIdx: index('insert_issues_insert_idx').on(t.insertId, t.issuedAt),
  personIdx: index('insert_issues_person_idx').on(t.issuedTo),
}))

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
  customerId: uuid('customer_id').references(() => vendors.id),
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
