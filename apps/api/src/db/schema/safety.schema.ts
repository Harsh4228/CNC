import {
  pgTable, uuid, varchar, timestamp, pgEnum,
  text, boolean
} from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { machines, employees } from './master.schema'

export const incidentTypeEnum = pgEnum('incident_type', ['INJURY', 'NEAR_MISS', 'PROPERTY_DAMAGE', 'FIRE', 'CHEMICAL'])
export const incidentSeverityEnum = pgEnum('incident_severity', ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])
export const incidentStatusEnum = pgEnum('incident_status', ['OPEN', 'INVESTIGATING', 'CLOSED'])

export const safetyIncidents = pgTable('safety_incidents', {
  id: uuid('id').primaryKey().defaultRandom(),
  incidentNo: varchar('incident_no', { length: 50 }).notNull().unique(),
  machineId: uuid('machine_id').references(() => machines.id),
  employeeId: uuid('employee_id').references(() => employees.id),
  incidentType: incidentTypeEnum('incident_type').notNull(),
  severity: incidentSeverityEnum('severity').notNull(),
  description: text('description').notNull(),
  occurredAt: timestamp('occurred_at').notNull(),
  reportedBy: uuid('reported_by').references(() => employees.id),
  correctiveAction: text('corrective_action'),
  status: incidentStatusEnum('status').notNull().default('OPEN'),
  closedAt: timestamp('closed_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const safetyDocuments = pgTable('safety_documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  docType: varchar('doc_type', { length: 100 }).notNull(),
  docNo: varchar('doc_no', { length: 100 }),
  title: varchar('title', { length: 255 }).notNull(),
  filePath: varchar('file_path', { length: 500 }),
  validFrom: timestamp('valid_from'),
  validUntil: timestamp('valid_until'),
  issuedBy: varchar('issued_by', { length: 255 }),
  notes: text('notes'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export type SafetyIncident = typeof safetyIncidents.$inferSelect
export type SafetyDocument = typeof safetyDocuments.$inferSelect
