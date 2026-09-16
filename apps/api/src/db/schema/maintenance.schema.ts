import {
  pgTable, uuid, varchar, timestamp, pgEnum,
  numeric, integer, text, boolean, json
} from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { machines, employees } from './master.schema'

export const ticketTypeEnum = pgEnum('ticket_type', ['BREAKDOWN', 'PREVENTIVE', 'PREDICTIVE', 'MODIFICATION'])
export const ticketPriorityEnum = pgEnum('ticket_priority', ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])
export const ticketStatusEnum = pgEnum('ticket_status', ['OPEN', 'IN_PROGRESS', 'ON_HOLD', 'RESOLVED', 'CLOSED'])
export const sparePartTxnTypeEnum = pgEnum('spare_part_txn_type', ['ISSUE', 'PURCHASE', 'RETURN', 'ADJUSTMENT'])
export const utilityReadingTypeEnum = pgEnum('utility_reading_type', ['ENERGY_KWH', 'RUNNING_HOURS'])

export const maintenanceTickets = pgTable('maintenance_tickets', {
  id: uuid('id').primaryKey().defaultRandom(),
  ticketNo: varchar('ticket_no', { length: 50 }).notNull().unique(),
  machineId: uuid('machine_id').notNull().references(() => machines.id),
  ticketType: ticketTypeEnum('ticket_type').notNull(),
  reportedBy: uuid('reported_by').references(() => employees.id),
  reportedAt: timestamp('reported_at').notNull().defaultNow(),
  assignedTo: uuid('assigned_to').references(() => employees.id),
  priority: ticketPriorityEnum('priority').notNull().default('MEDIUM'),
  status: ticketStatusEnum('status').notNull().default('OPEN'),
  description: text('description').notNull(),
  resolution: text('resolution'),
  downtimeLogId: uuid('downtime_log_id'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const maintenanceWorkLogs = pgTable('maintenance_work_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  ticketId: uuid('ticket_id').notNull().references(() => maintenanceTickets.id),
  technicianId: uuid('technician_id').notNull().references(() => employees.id),
  startTime: timestamp('start_time').notNull(),
  endTime: timestamp('end_time'),
  workDone: text('work_done'),
  sparePartsUsedJson: json('spare_parts_used_json'),
  notes: text('notes'),
})

export const spareParts = pgTable('spare_parts', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  machineId: uuid('machine_id').references(() => machines.id),
  unit: varchar('unit', { length: 20 }).notNull(),
  quantity: numeric('quantity', { precision: 10, scale: 3 }).notNull().default('0'),
  minQuantity: numeric('min_quantity', { precision: 10, scale: 3 }),
  storageLocation: varchar('storage_location', { length: 255 }),
  unitCost: numeric('unit_cost', { precision: 12, scale: 2 }),
  supplier: varchar('supplier', { length: 255 }),
  partNo: varchar('part_no', { length: 100 }),
  isActive: boolean('is_active').notNull().default(true),
})

export const sparePartTransactions = pgTable('spare_part_transactions', {
  id: uuid('id').primaryKey().defaultRandom(),
  sparePartId: uuid('spare_part_id').notNull().references(() => spareParts.id),
  maintenanceTicketId: uuid('maintenance_ticket_id').references(() => maintenanceTickets.id),
  txnType: sparePartTxnTypeEnum('txn_type').notNull(),
  qty: numeric('qty', { precision: 10, scale: 3 }).notNull(),
  unitCost: numeric('unit_cost', { precision: 12, scale: 2 }),
  txnDate: timestamp('txn_date').notNull().defaultNow(),
  createdBy: uuid('created_by'),
})

export const machineUtilityReadings = pgTable('machine_utility_readings', {
  id: uuid('id').primaryKey().defaultRandom(),
  machineId: uuid('machine_id').notNull().references(() => machines.id),
  readingType: utilityReadingTypeEnum('reading_type').notNull(),
  readingValue: numeric('reading_value', { precision: 12, scale: 3 }).notNull(),
  readingDate: timestamp('reading_date').notNull(),
  readBy: uuid('read_by').references(() => employees.id),
})

export const maintenanceTicketsRelations = relations(maintenanceTickets, ({ one, many }) => ({
  machine: one(machines, { fields: [maintenanceTickets.machineId], references: [machines.id] }),
  assignedEmployee: one(employees, { fields: [maintenanceTickets.assignedTo], references: [employees.id] }),
  workLogs: many(maintenanceWorkLogs),
}))

export type MaintenanceTicket = typeof maintenanceTickets.$inferSelect
export type SparePart = typeof spareParts.$inferSelect
