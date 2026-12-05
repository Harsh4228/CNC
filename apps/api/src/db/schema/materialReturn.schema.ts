// Customer's material sent back to the customer (GST rule 55 delivery challan): the customer stops a batch part-way
// and takes the pieces as they are, or takes back material we never started. One return = one item, from one work
// order (pieces at whatever stage they reached: not started, done up to an operation, finished, from finished goods)
// or from one store lot (never issued). The pieces returned carry the return (production_pieces.return_id).
import { pgTable, uuid, varchar, timestamp, numeric, text, index, integer } from 'drizzle-orm/pg-core'
import { vendors, items } from './master.schema'
import { workOrders, jobCards } from './production.schema'
import { itemLots, itemReceiptLines } from './itemStock.schema'

export const materialReturns = pgTable('material_returns', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** RC-26-00001: our challan serial (unique, GST rule 55) */
  returnNo: varchar('return_no', { length: 100 }).notNull().unique(),
  returnDate: timestamp('return_date').notNull(),
  customerId: uuid('customer_id').notNull().references(() => vendors.id),
  itemId: uuid('item_id').notNull().references(() => items.id),
  woId: uuid('wo_id').references(() => workOrders.id),
  itemLotId: uuid('item_lot_id').references(() => itemLots.id),
  /** Rejected on arrival: the inward line whose rejected pieces go back (they never entered stock) */
  receiptLineId: uuid('receipt_line_id').references(() => itemReceiptLines.id),
  /** The bill for the work done on these pieces (returned part-way), once made. No foreign key on purpose: deleting
   *  the invoice must not delete the challan (the permanent delete follows foreign keys) — a missing or cancelled
   *  invoice simply means "not billed". */
  invoiceId: uuid('invoice_id'),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
  /** Value per piece printed on the challan (the order's rate, else the last invoiced rate) */
  valuePerPiece: numeric('value_per_piece', { precision: 12, scale: 2 }).notNull().default('0'),
  reason: text('reason').notNull(),
  vehicleNo: varchar('vehicle_no', { length: 50 }),
  transporter: varchar('transporter', { length: 255 }),
  /** Printed on the paper challan: who takes it (Transport Name), who loaded it and when (Loading Name, Time) */
  transportName: varchar('transport_name', { length: 100 }),
  loadingName: varchar('loading_name', { length: 100 }),
  loadingTime: varchar('loading_time', { length: 10 }),
  /** E-way bill: transporter's GSTIN / TRANSIN, LR, road distance to the customer */
  transporterId: varchar('transporter_id', { length: 15 }),
  lrNo: varchar('lr_no', { length: 100 }),
  distanceKm: integer('distance_km'),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  customerIdx: index('material_returns_customer_idx').on(t.customerId),
  woIdx: index('material_returns_wo_idx').on(t.woId),
  lotIdx: index('material_returns_lot_idx').on(t.itemLotId),
  receiptLineIdx: index('material_returns_receipt_line_idx').on(t.receiptLineId),
  itemIdx: index('material_returns_item_idx').on(t.itemId),
  dateIdx: index('material_returns_date_idx').on(t.returnDate),
}))

/** How many pieces went back at which stage ("Done up to Op 20 · Turning", "Finished", "Not started" …) */
export const materialReturnLines = pgTable('material_return_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  returnId: uuid('return_id').notNull().references(() => materialReturns.id, { onDelete: 'cascade' }),
  stage: varchar('stage', { length: 255 }).notNull(),
  /** The last operation done on these pieces (null = not started / from the store / finished goods) */
  jobCardId: uuid('job_card_id').references(() => jobCards.id),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
}, (t) => ({
  returnIdx: index('material_return_lines_return_idx').on(t.returnId),
}))

export type MaterialReturn = typeof materialReturns.$inferSelect
