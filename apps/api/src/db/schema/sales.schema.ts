import {
  pgTable, uuid, varchar, boolean, timestamp, pgEnum,
  integer, numeric, text
} from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { customers, items } from './master.schema'

export const rfqStatusEnum = pgEnum('rfq_status', ['OPEN', 'QUOTED', 'ACCEPTED', 'REJECTED', 'CANCELLED'])
export const quotationStatusEnum = pgEnum('quotation_status', ['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED'])
export const soStatusEnum = pgEnum('so_status', ['OPEN', 'IN_PROGRESS', 'DISPATCHED', 'INVOICED', 'CLOSED', 'CANCELLED'])
export const complaintSeverityEnum = pgEnum('complaint_severity', ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])
export const complaintStatusEnum = pgEnum('complaint_status', ['OPEN', 'IN_PROGRESS', 'CLOSED'])

export const rfqs = pgTable('rfqs', {
  id: uuid('id').primaryKey().defaultRandom(),
  rfqNo: varchar('rfq_no', { length: 50 }).notNull().unique(),
  customerId: uuid('customer_id').notNull().references(() => customers.id),
  receivedDate: timestamp('received_date').notNull(),
  requiredBy: timestamp('required_by'),
  status: rfqStatusEnum('status').notNull().default('OPEN'),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const rfqItems = pgTable('rfq_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  rfqId: uuid('rfq_id').notNull().references(() => rfqs.id),
  itemId: uuid('item_id').notNull().references(() => items.id),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
  drawingNo: varchar('drawing_no', { length: 100 }),
  notes: text('notes'),
})

export const quotations = pgTable('quotations', {
  id: uuid('id').primaryKey().defaultRandom(),
  quotNo: varchar('quot_no', { length: 50 }).notNull().unique(),
  rfqId: uuid('rfq_id').references(() => rfqs.id),
  customerId: uuid('customer_id').notNull().references(() => customers.id),
  validUntil: timestamp('valid_until'),
  status: quotationStatusEnum('status').notNull().default('DRAFT'),
  totalAmount: numeric('total_amount', { precision: 14, scale: 2 }),
  discountPct: numeric('discount_pct', { precision: 5, scale: 2 }).default('0'),
  taxPct: numeric('tax_pct', { precision: 5, scale: 2 }).default('18'),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const quotationItems = pgTable('quotation_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  quotationId: uuid('quotation_id').notNull().references(() => quotations.id),
  itemId: uuid('item_id').notNull().references(() => items.id),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
  materialCost: numeric('material_cost', { precision: 12, scale: 4 }).default('0'),
  machineCost: numeric('machine_cost', { precision: 12, scale: 4 }).default('0'),
  toolingCost: numeric('tooling_cost', { precision: 12, scale: 4 }).default('0'),
  overheadPct: numeric('overhead_pct', { precision: 5, scale: 2 }).default('15'),
  marginPct: numeric('margin_pct', { precision: 5, scale: 2 }).default('20'),
  unitPrice: numeric('unit_price', { precision: 12, scale: 4 }),
  totalPrice: numeric('total_price', { precision: 14, scale: 2 }),
})

export const salesOrders = pgTable('sales_orders', {
  id: uuid('id').primaryKey().defaultRandom(),
  soNo: varchar('so_no', { length: 50 }).notNull().unique(),
  customerId: uuid('customer_id').notNull().references(() => customers.id),
  quotationId: uuid('quotation_id').references(() => quotations.id),
  customerPoNo: varchar('customer_po_no', { length: 100 }),
  soDate: timestamp('so_date').notNull(),
  deliveryDate: timestamp('delivery_date'),
  status: soStatusEnum('status').notNull().default('OPEN'),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const soItems = pgTable('so_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  soId: uuid('so_id').notNull().references(() => salesOrders.id),
  itemId: uuid('item_id').notNull().references(() => items.id),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
  qtyDispatched: numeric('qty_dispatched', { precision: 12, scale: 3 }).notNull().default('0'),
  unitPrice: numeric('unit_price', { precision: 12, scale: 4 }).notNull(),
  drawingRev: varchar('drawing_rev', { length: 20 }),
  deliveryDate: timestamp('delivery_date'),
})

export const customerComplaints = pgTable('customer_complaints', {
  id: uuid('id').primaryKey().defaultRandom(),
  complaintNo: varchar('complaint_no', { length: 50 }).notNull().unique(),
  customerId: uuid('customer_id').notNull().references(() => customers.id),
  soId: uuid('so_id').references(() => salesOrders.id),
  dispatchNoteId: uuid('dispatch_note_id'),
  complaintDate: timestamp('complaint_date').notNull(),
  description: text('description').notNull(),
  severity: complaintSeverityEnum('severity').notNull().default('LOW'),
  status: complaintStatusEnum('status').notNull().default('OPEN'),
  rootCause: text('root_cause'),
  correctiveAction: text('corrective_action'),
  closedAt: timestamp('closed_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const rfqsRelations = relations(rfqs, ({ one, many }) => ({
  customer: one(customers, { fields: [rfqs.customerId], references: [customers.id] }),
  items: many(rfqItems),
}))

export const quotationsRelations = relations(quotations, ({ one, many }) => ({
  customer: one(customers, { fields: [quotations.customerId], references: [customers.id] }),
  rfq: one(rfqs, { fields: [quotations.rfqId], references: [rfqs.id] }),
  items: many(quotationItems),
}))

export const salesOrdersRelations = relations(salesOrders, ({ one, many }) => ({
  customer: one(customers, { fields: [salesOrders.customerId], references: [customers.id] }),
  quotation: one(quotations, { fields: [salesOrders.quotationId], references: [quotations.id] }),
  items: many(soItems),
}))

export type Rfq = typeof rfqs.$inferSelect
export type Quotation = typeof quotations.$inferSelect
export type SalesOrder = typeof salesOrders.$inferSelect
export type SoItem = typeof soItems.$inferSelect
export type CustomerComplaint = typeof customerComplaints.$inferSelect
