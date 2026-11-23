import {
  pgTable, uuid, varchar, boolean, timestamp, pgEnum,
  integer, numeric, text, jsonb, date, index
} from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { customers, items } from './master.schema'

export const rfqStatusEnum = pgEnum('rfq_status', ['OPEN', 'QUOTED', 'ACCEPTED', 'REJECTED', 'CANCELLED'])
// SUPERSEDED = replaced by a newer revision (R1, R2 …). EXPIRED is derived from valid_until on read.
export const quotationStatusEnum = pgEnum('quotation_status', ['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'SUPERSEDED'])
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
  // Pieces made per setup (e.g. 1000/yr in monthly call-offs → 100); null = the whole qty
  lotSize: integer('lot_size'),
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
  // Terms printed on the customer's quotation (filled from Quote settings when the quote is created)
  paymentTerms: text('payment_terms'),
  deliveryTerms: text('delivery_terms'),
  freightTerms: text('freight_terms'),
  otherTerms: text('other_terms'),
  // Revisions: R0 is the original; each revise copies the quote to R(n+1) and supersedes the old one
  revisionNo: integer('revision_no').notNull().default(0),
  rootQuotationId: uuid('root_quotation_id'),
  // Why a quote was lost (set on reject): PRICE | DELIVERY | TECHNICAL | NO_RESPONSE | OTHER
  lostReason: varchar('lost_reason', { length: 20 }),
  lostNote: text('lost_note'),
  competitorPrice: numeric('competitor_price', { precision: 14, scale: 2 }),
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
  outsourcingCost: numeric('outsourcing_cost', { precision: 12, scale: 4 }).notNull().default('0'),
  // Job-work items: the handling charge per piece, in place of material cost
  handlingCost: numeric('handling_cost', { precision: 12, scale: 4 }).notNull().default('0'),
  // Packing / freight / other per piece
  otherCost: numeric('other_cost', { precision: 12, scale: 4 }).notNull().default('0'),
  // Expected rejection: cost ÷ (1 − scrap%)
  scrapPct: numeric('scrap_pct', { precision: 5, scale: 2 }).notNull().default('0'),
  // One-time cost (CAM programming, fixture, first-article) spread over the quoted qty
  nreCost: numeric('nre_cost', { precision: 14, scale: 2 }).notNull().default('0'),
  /** Packing & forwarding, % of the ex-works unit price */
  packingPct: numeric('packing_pct', { precision: 5, scale: 2 }).notNull().default('0'),
  /** Freight ₹ per piece (passed on at cost, no margin) */
  freightCost: numeric('freight_cost', { precision: 12, scale: 4 }).notNull().default('0'),
  overheadPct: numeric('overhead_pct', { precision: 5, scale: 2 }).default('15'),
  // Overhead ₹ per piece (shop costs per machine minute × machine time); null = overheadPct of the cost
  overheadCost: numeric('overhead_cost', { precision: 12, scale: 4 }),
  marginPct: numeric('margin_pct', { precision: 5, scale: 2 }).default('20'),
  unitPrice: numeric('unit_price', { precision: 12, scale: 4 }),
  totalPrice: numeric('total_price', { precision: 14, scale: 2 }),
  // Pieces per setup used for the setup share; null = qty
  lotSize: integer('lot_size'),
  // What the price was built from (frozen at costing time)
  routingId: uuid('routing_id'),
  drawingRevisionId: uuid('drawing_revision_id'),
  drawingNo: varchar('drawing_no', { length: 100 }),
  drawingRevision: varchar('drawing_revision', { length: 20 }),
  // Priced from a routing that was not approved yet → quote cannot be sent
  isEstimate: boolean('is_estimate').notNull().default(false),
  // Per-operation cost build-up: rates, setup / cycle, tooling, outsourcing, warnings
  costBreakdown: jsonb('cost_breakdown'),
  costedAt: timestamp('costed_at'),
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
  // Carried from the accepted quote line: production makes the quoted drawing revision on the item's routing
  drawingRevisionId: uuid('drawing_revision_id'),
  routingId: uuid('routing_id'),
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

/**
 * Customer delivery schedule of one order line: dated quantities (the monthly schedules auto OEMs send). Dispatched
 * pieces of the line cover the earliest dates first; a date not covered by then is short / overdue.
 */
export const soDeliverySchedules = pgTable('so_delivery_schedules', {
  id: uuid('id').primaryKey().defaultRandom(),
  soItemId: uuid('so_item_id').notNull().references(() => soItems.id, { onDelete: 'cascade' }),
  dueDate: date('due_date', { mode: 'string' }).notNull(),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
  notes: varchar('notes', { length: 255 }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  soItemDateIdx: index('so_delivery_schedules_item_date_idx').on(t.soItemId, t.dueDate),
  dateIdx: index('so_delivery_schedules_date_idx').on(t.dueDate),
}))

export type SoDeliverySchedule = typeof soDeliverySchedules.$inferSelect
