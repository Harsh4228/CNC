import {
  pgTable, uuid, varchar, boolean, timestamp, pgEnum,
  numeric, integer, text, index
} from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { items, machines, employees, operations, routingOperations, vendors } from './master.schema'
import { salesOrders, soItems } from './sales.schema'
import { materialLots } from './stores.schema'

export const woPriorityEnum = pgEnum('wo_priority', ['LOW', 'NORMAL', 'HIGH', 'URGENT'])
export const woStatusEnum = pgEnum('wo_status', ['PLANNED', 'RELEASED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED', 'CANCELLED', 'ON_HOLD'])
export const jcStatusEnum = pgEnum('jc_status', ['PENDING', 'ASSIGNED', 'IN_PROGRESS', 'PAUSED', 'COMPLETED', 'ON_HOLD'])

export const workOrders = pgTable('work_orders', {
  id: uuid('id').primaryKey().defaultRandom(),
  woNo: varchar('wo_no', { length: 50 }).notNull().unique(),
  soId: uuid('so_id').references(() => salesOrders.id),
  /** Sales Order line the work order was created from */
  soItemId: uuid('so_item_id').references(() => soItems.id, { onDelete: 'set null' }),
  itemId: uuid('item_id').notNull().references(() => items.id),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
  qtyCompleted: numeric('qty_completed', { precision: 12, scale: 3 }).notNull().default('0'),
  qtyRejected: numeric('qty_rejected', { precision: 12, scale: 3 }).notNull().default('0'),
  startDate: timestamp('start_date'),
  dueDate: timestamp('due_date'),
  priority: woPriorityEnum('priority').notNull().default('NORMAL'),
  status: woStatusEnum('status').notNull().default('PLANNED'),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const jobCards = pgTable('job_cards', {
  id: uuid('id').primaryKey().defaultRandom(),
  jcNo: varchar('jc_no', { length: 50 }).notNull().unique(),
  woId: uuid('wo_id').notNull().references(() => workOrders.id),
  operationId: uuid('operation_id').notNull().references(() => operations.id),
  routingOperationId: uuid('routing_operation_id').references(() => routingOperations.id),
  machineId: uuid('machine_id').references(() => machines.id),
  operatorId: uuid('operator_id').references(() => employees.id),
  sequence: integer('sequence').notNull(),
  plannedQty: numeric('planned_qty', { precision: 12, scale: 3 }).notNull(),
  goodQty: numeric('good_qty', { precision: 12, scale: 3 }).notNull().default('0'),
  rejectQty: numeric('reject_qty', { precision: 12, scale: 3 }).notNull().default('0'),
  setupTimeActualMin: numeric('setup_time_actual_min', { precision: 8, scale: 2 }),
  status: jcStatusEnum('status').notNull().default('PENDING'),
  materialLotId: uuid('material_lot_id').references(() => materialLots.id),
  isExternal: boolean('is_external').notNull().default(false),
  vendorId: uuid('vendor_id').references(() => vendors.id),
  sendDate: timestamp('send_date'),
  expectedReturn: timestamp('expected_return'),
  qrCode: text('qr_code'),
  startedAt: timestamp('started_at'),
  completedAt: timestamp('completed_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  // Operations of a work order in routing order; a machine's / operator's current job cards
  woSeqIdx: index('job_cards_wo_seq_idx').on(t.woId, t.sequence),
  machineStatusIdx: index('job_cards_machine_status_idx').on(t.machineId, t.status),
  operatorIdx: index('job_cards_operator_idx').on(t.operatorId),
  // FK lookups: operation, routing step, material lot, outsourcing vendor
  operationIdx: index('job_cards_operation_idx').on(t.operationId),
  routingOperationIdx: index('job_cards_routing_operation_idx').on(t.routingOperationId),
  materialLotIdx: index('job_cards_material_lot_idx').on(t.materialLotId),
  vendorIdx: index('job_cards_vendor_idx').on(t.vendorId),
}))

export const workOrdersRelations = relations(workOrders, ({ one, many }) => ({
  salesOrder: one(salesOrders, { fields: [workOrders.soId], references: [salesOrders.id] }),
  item: one(items, { fields: [workOrders.itemId], references: [items.id] }),
  jobCards: many(jobCards),
}))

export const jobCardsRelations = relations(jobCards, ({ one }) => ({
  workOrder: one(workOrders, { fields: [jobCards.woId], references: [workOrders.id] }),
  operation: one(operations, { fields: [jobCards.operationId], references: [operations.id] }),
  machine: one(machines, { fields: [jobCards.machineId], references: [machines.id] }),
  operator: one(employees, { fields: [jobCards.operatorId], references: [employees.id] }),
}))

export type WorkOrder = typeof workOrders.$inferSelect
export type NewWorkOrder = typeof workOrders.$inferInsert
export type JobCard = typeof jobCards.$inferSelect
export type NewJobCard = typeof jobCards.$inferInsert
