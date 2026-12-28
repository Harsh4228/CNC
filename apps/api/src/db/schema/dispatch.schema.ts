import {
  pgTable, uuid, varchar, timestamp, pgEnum,
  numeric, integer, text, boolean, index, check
} from 'drizzle-orm/pg-core'
import { relations, sql } from 'drizzle-orm'
import { items, vendors } from './master.schema'
import { scrapTypes } from './scrap.schema'
import { salesOrders, soItems } from './sales.schema'
import { workOrders, jobCards } from './production.schema'
import { inspections } from './quality.schema'

/** RETURNED = finished pieces sent back to the customer on a return challan (material_returns), not dispatched */
export const fgStatusEnum = pgEnum('fg_status', ['AVAILABLE', 'DISPATCHED', 'SCRAPPED', 'ON_HOLD', 'RETURNED'])
export const dnStatusEnum = pgEnum('dn_status', ['DRAFT', 'DISPATCHED', 'DELIVERED'])
export const invoiceStatusEnum = pgEnum('invoice_status', ['DRAFT', 'SENT', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'CANCELLED'])
export const paymentModeEnum = pgEnum('payment_mode', ['CASH', 'CHEQUE', 'NEFT', 'RTGS', 'UPI'])

export const finishedGoods = pgTable('finished_goods', {
  id: uuid('id').primaryKey().defaultRandom(),
  woId: uuid('wo_id').notNull().references(() => workOrders.id),
  jobCardId: uuid('job_card_id').references(() => jobCards.id),
  itemId: uuid('item_id').notNull().references(() => items.id),
  lotNo: varchar('lot_no', { length: 100 }),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
  inspectionId: uuid('inspection_id').references(() => inspections.id),
  storageLocation: varchar('storage_location', { length: 255 }),
  receivedAt: timestamp('received_at').notNull().defaultNow(),
  status: fgStatusEnum('status').notNull().default('AVAILABLE'),
})

export const dispatchNotes = pgTable('dispatch_notes', {
  id: uuid('id').primaryKey().defaultRandom(),
  dnNo: varchar('dn_no', { length: 50 }).notNull().unique(),
  soId: uuid('so_id').notNull().references(() => salesOrders.id),
  customerId: uuid('customer_id').notNull().references(() => vendors.id),
  dispatchDate: timestamp('dispatch_date'),
  transporter: varchar('transporter', { length: 255 }),
  vehicleNo: varchar('vehicle_no', { length: 50 }),
  lrNo: varchar('lr_no', { length: 100 }),
  ewayBillNo: varchar('eway_bill_no', { length: 100 }),
  ewayBillDate: timestamp('eway_bill_date'),
  ewayBillValidUntil: timestamp('eway_bill_valid_until'),
  /** Road distance to the customer (km): the e-way bill needs it */
  distanceKm: integer('distance_km'),
  /** Transporter's GSTIN or TRANSIN (e-way bill part A) */
  transporterId: varchar('transporter_id', { length: 15 }),
  /** Printed on the paper dispatch challan: who takes it (Transport Name), who loaded it and when */
  transportName: varchar('transport_name', { length: 100 }),
  loadingName: varchar('loading_name', { length: 100 }),
  loadingTime: varchar('loading_time', { length: 10 }),
  status: dnStatusEnum('status').notNull().default('DRAFT'),
  totalQty: numeric('total_qty', { precision: 12, scale: 3 }),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const dispatchItems = pgTable('dispatch_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  dnId: uuid('dn_id').notNull().references(() => dispatchNotes.id),
  soItemId: uuid('so_item_id').notNull().references(() => soItems.id),
  finishedGoodsId: uuid('finished_goods_id').notNull().references(() => finishedGoods.id),
  itemId: uuid('item_id').notNull().references(() => items.id),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
})

export const invoices = pgTable('invoices', {
  id: uuid('id').primaryKey().defaultRandom(),
  invNo: varchar('inv_no', { length: 50 }).notNull().unique(),
  // Null on an invoice that is not for an order: a scrap sale
  soId: uuid('so_id').references(() => salesOrders.id),
  dnId: uuid('dn_id').references(() => dispatchNotes.id),
  customerId: uuid('customer_id').notNull().references(() => vendors.id),
  invoiceDate: timestamp('invoice_date').notNull(),
  dueDate: timestamp('due_date'),
  subtotal: numeric('subtotal', { precision: 14, scale: 2 }).notNull(),
  taxAmount: numeric('tax_amount', { precision: 14, scale: 2 }).notNull().default('0'),
  // The tax split: CGST + SGST inside the seller's state, IGST across states (they add up to taxAmount)
  cgstAmount: numeric('cgst_amount', { precision: 14, scale: 2 }).notNull().default('0'),
  sgstAmount: numeric('sgst_amount', { precision: 14, scale: 2 }).notNull().default('0'),
  igstAmount: numeric('igst_amount', { precision: 14, scale: 2 }).notNull().default('0'),
  placeOfSupply: varchar('place_of_supply', { length: 100 }),
  discountAmount: numeric('discount_amount', { precision: 14, scale: 2 }).notNull().default('0'),
  totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).notNull(),
  paidAmount: numeric('paid_amount', { precision: 14, scale: 2 }).notNull().default('0'),
  /** Total of the ISSUED credit notes against this invoice: balance due = total − paid − credited − adjusted */
  creditedAmount: numeric('credited_amount', { precision: 14, scale: 2 }).notNull().default('0'),
  /**
   * The customer's credit used on this invoice (+), or credit moved off it to another invoice / refunded (−).
   * Changed only through customer_credit_moves (billing.schema.ts); see modules/finance/billMoney.ts.
   */
  adjustedAmount: numeric('adjusted_amount', { precision: 14, scale: 2 }).notNull().default('0'),
  /** E-invoice: what the government portal (IRP) returned for this invoice */
  irn: varchar('irn', { length: 64 }),
  ackNo: varchar('ack_no', { length: 20 }),
  ackDate: timestamp('ack_date'),
  signedQrCode: text('signed_qr_code'),
  irnCancelledAt: timestamp('irn_cancelled_at'),
  status: invoiceStatusEnum('status').notNull().default('DRAFT'),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const invoiceItems = pgTable('invoice_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id),
  soItemId: uuid('so_item_id').references(() => soItems.id),
  // A line is an item, or (a scrap sale) a scrap type sold by the kg: one of the two, never neither
  itemId: uuid('item_id').references(() => items.id),
  scrapTypeId: uuid('scrap_type_id').references(() => scrapTypes.id),
  hsnCode: varchar('hsn_code', { length: 8 }),
  description: text('description'),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
  unitPrice: numeric('unit_price', { precision: 12, scale: 4 }).notNull(),
  taxPct: numeric('tax_pct', { precision: 5, scale: 2 }).default('18'),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
}, (t) => ({
  oneKind: check('invoice_items_item_or_scrap', sql`${t.itemId} is not null or ${t.scrapTypeId} is not null`),
  scrapIdx: index('invoice_items_scrap_type_idx').on(t.scrapTypeId),
}))

export const payments = pgTable('payments', {
  id: uuid('id').primaryKey().defaultRandom(),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id),
  paymentDate: timestamp('payment_date').notNull(),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  paymentMode: paymentModeEnum('payment_mode').notNull(),
  referenceNo: varchar('reference_no', { length: 100 }),
  notes: text('notes'),
  createdBy: uuid('created_by'),
})

export const dispatchNotesRelations = relations(dispatchNotes, ({ one, many }) => ({
  salesOrder: one(salesOrders, { fields: [dispatchNotes.soId], references: [salesOrders.id] }),
  customer: one(vendors, { fields: [dispatchNotes.customerId], references: [vendors.id] }),
  items: many(dispatchItems),
}))

export const invoicesRelations = relations(invoices, ({ one, many }) => ({
  salesOrder: one(salesOrders, { fields: [invoices.soId], references: [salesOrders.id] }),
  customer: one(vendors, { fields: [invoices.customerId], references: [vendors.id] }),
  items: many(invoiceItems),
  payments: many(payments),
}))

export type FinishedGood = typeof finishedGoods.$inferSelect
export type DispatchNote = typeof dispatchNotes.$inferSelect
export type Invoice = typeof invoices.$inferSelect
export type Payment = typeof payments.$inferSelect

/**
 * Goods a customer sent back (Dispatch → Customer returns). Each line is one dispatched line; once inspected it is
 * decided: how many go back to stock as good, how many are held for rework, how many are scrapped — and,
 * commercially, how many will be replaced (the sales order line is re-opened for them) and the rest credited
 * through a credit note that points at this return.
 */
export const customerReturnStatusEnum = pgEnum('customer_return_status', ['OPEN', 'CLOSED'])

export const customerReturns = pgTable('customer_returns', {
  id: uuid('id').primaryKey().defaultRandom(),
  returnNo: varchar('return_no', { length: 50 }).notNull().unique(),
  customerId: uuid('customer_id').notNull().references(() => vendors.id),
  dnId: uuid('dn_id').notNull().references(() => dispatchNotes.id),
  complaintId: uuid('complaint_id'),
  receivedAt: timestamp('received_at').notNull(),
  /** The customer's rejection note / return challan number */
  customerRef: varchar('customer_ref', { length: 100 }),
  vehicleNo: varchar('vehicle_no', { length: 50 }),
  status: customerReturnStatusEnum('status').notNull().default('OPEN'),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  closedAt: timestamp('closed_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  customerIdx: index('customer_returns_customer_idx').on(t.customerId),
  dnIdx: index('customer_returns_dn_idx').on(t.dnId),
  complaintIdx: index('customer_returns_complaint_idx').on(t.complaintId),
}))

export const customerReturnItems = pgTable('customer_return_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  returnId: uuid('return_id').notNull().references(() => customerReturns.id, { onDelete: 'cascade' }),
  dispatchItemId: uuid('dispatch_item_id').notNull().references(() => dispatchItems.id),
  itemId: uuid('item_id').notNull().references(() => items.id),
  qtyReceived: numeric('qty_received', { precision: 12, scale: 3 }).notNull(),
  reason: text('reason'),
  /** Set when inspected and decided; the three add up to qty_received */
  okQty: numeric('ok_qty', { precision: 12, scale: 3 }),
  reworkQty: numeric('rework_qty', { precision: 12, scale: 3 }),
  scrapQty: numeric('scrap_qty', { precision: 12, scale: 3 }),
  /** Of the received pieces, how many the customer gets again (the order line re-opens for them) */
  replaceQty: numeric('replace_qty', { precision: 12, scale: 3 }),
  /** Stock rows made by the decision: good pieces (available) and rework pieces (on hold) */
  okStockId: uuid('ok_stock_id').references(() => finishedGoods.id),
  reworkStockId: uuid('rework_stock_id').references(() => finishedGoods.id),
  /** Scrap ledger row of the scrapped pieces (null when the item has no weight / scrap type) */
  scrapLedgerId: uuid('scrap_ledger_id'),
  decidedBy: uuid('decided_by'),
  decidedAt: timestamp('decided_at'),
}, (t) => ({
  returnIdx: index('customer_return_items_return_idx').on(t.returnId),
  dispatchItemIdx: index('customer_return_items_dispatch_item_idx').on(t.dispatchItemId),
}))

export type CustomerReturn = typeof customerReturns.$inferSelect
