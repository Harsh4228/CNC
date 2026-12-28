import { sql } from 'drizzle-orm'
import { pgTable, uuid, varchar, timestamp, pgEnum, numeric, integer, text, boolean, index, uniqueIndex } from 'drizzle-orm/pg-core'
import { items, vendors } from './master.schema'
import { workOrders } from './production.schema'
import { salesOrders } from './sales.schema'
import { invoices } from './dispatch.schema'

// Machining scrap (chips, turnings, cut-off ends and rejected pieces) is its own inventory, separate from material and item
// stock. A scrap TYPE (MS, SS, brass …) carries the reference price; a material points at the type its scrap becomes.
export const scrapTxnTypeEnum = pgEnum('scrap_txn_type', ['PRODUCED', 'SOLD', 'ADJUSTMENT'])
export const scrapSourceEnum = pgEnum('scrap_source', ['MACHINING', 'REJECTION', 'OFFCUT'])

export const scrapTypes = pgTable('scrap_types', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 20 }).notNull().unique(),
  name: varchar('name', { length: 100 }).notNull(),
  // Reference price the dealer pays per kg. A sale may use any price — this one drives the expected value on items.
  ratePerKg: numeric('rate_per_kg', { precision: 12, scale: 2 }),
  // Printed on the tax invoice of a sale (scrap is taxable goods). Blank: the company's default HSN and GST rate.
  hsnCode: varchar('hsn_code', { length: 8 }),
  gstRate: numeric('gst_rate', { precision: 5, scale: 2 }),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

/** Every movement of scrap stock — never edited or deleted. qty is signed (+ produced, − sold). */
export const scrapLedger = pgTable('scrap_ledger', {
  id: uuid('id').primaryKey().defaultRandom(),
  scrapTypeId: uuid('scrap_type_id').notNull().references(() => scrapTypes.id),
  txnType: scrapTxnTypeEnum('txn_type').notNull(),
  source: scrapSourceEnum('source'),
  qtyKg: numeric('qty_kg', { precision: 12, scale: 3 }).notNull(),
  balanceAfter: numeric('balance_after', { precision: 12, scale: 3 }).notNull(),
  // Where it came from (produced) or went to (sold)
  woId: uuid('wo_id').references(() => workOrders.id),
  soId: uuid('so_id').references(() => salesOrders.id),
  itemId: uuid('item_id').references(() => items.id),
  saleId: uuid('sale_id'),
  pieces: numeric('pieces', { precision: 12, scale: 3 }),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  typeIdx: index('scrap_ledger_type_idx').on(t.scrapTypeId, t.createdAt),
  woIdx: index('scrap_ledger_wo_idx').on(t.woId),
  soIdx: index('scrap_ledger_so_idx').on(t.soId),
  // Completing a batch twice must not book its scrap twice
  producedOnce: uniqueIndex('scrap_ledger_produced_once').on(t.woId, t.source).where(sql`${t.txnType} = 'PRODUCED' and ${t.woId} is not null`),
}))

/** A scrap sale: to a customer or to anyone who turns up — name and phone are enough. */
export const scrapSales = pgTable('scrap_sales', {
  id: uuid('id').primaryKey().defaultRandom(),
  saleNo: varchar('sale_no', { length: 50 }).notNull().unique(),
  scrapTypeId: uuid('scrap_type_id').notNull().references(() => scrapTypes.id),
  customerId: uuid('customer_id').references(() => vendors.id),
  buyerName: varchar('buyer_name', { length: 255 }).notNull(),
  buyerPhone: varchar('buyer_phone', { length: 20 }),
  buyerAddress: text('buyer_address'),
  vehicleNo: varchar('vehicle_no', { length: 50 }),
  /** The tax invoice this sale is billed on: one invoice can carry several scrap types (one row each here). Null = before scrap sales were invoiced. */
  invoiceId: uuid('invoice_id').references(() => invoices.id),
  // Transport and e-way bill of the load (the invoice has no dispatch note)
  transporter: varchar('transporter', { length: 255 }),
  transporterId: varchar('transporter_id', { length: 15 }),
  lrNo: varchar('lr_no', { length: 100 }),
  distanceKm: integer('distance_km'),
  ewayBillNo: varchar('eway_bill_no', { length: 100 }),
  ewayBillDate: timestamp('eway_bill_date'),
  ewayBillValidUntil: timestamp('eway_bill_valid_until'),
  qtyKg: numeric('qty_kg', { precision: 12, scale: 3 }).notNull(),
  ratePerKg: numeric('rate_per_kg', { precision: 12, scale: 2 }).notNull(),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  saleDate: timestamp('sale_date').notNull(),
  notes: text('notes'),
  /** Set when the invoice was cancelled: the scrap went back to stock (a ledger row says so) */
  cancelledAt: timestamp('cancelled_at'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  typeIdx: index('scrap_sales_type_idx').on(t.scrapTypeId),
  dateIdx: index('scrap_sales_date_idx').on(t.saleDate),
  invoiceIdx: index('scrap_sales_invoice_idx').on(t.invoiceId),
}))

export type ScrapType = typeof scrapTypes.$inferSelect
export type ScrapSale = typeof scrapSales.$inferSelect
export type ScrapLedgerRow = typeof scrapLedger.$inferSelect

/**
 * Goods we bought that were rejected at goods receipt and that we KEEP as our scrap instead of sending them back
 * (Stores → Stock → Rejected → Keep as our scrap). One of grItemId (raw material on a GRN) / receiptLineId (a bought
 * item line). debitVendor: the vendor still pays for them (a debit note follows) or we bear the loss.
 * Rejected − sent back − kept as scrap = still lying with us.
 */
export const rejectScraps = pgTable('reject_scraps', {
  id: uuid('id').primaryKey().defaultRandom(),
  grItemId: uuid('gr_item_id'),
  receiptLineId: uuid('receipt_line_id'),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
  qtyKg: numeric('qty_kg', { precision: 12, scale: 3 }).notNull(),
  scrapTypeId: uuid('scrap_type_id').notNull().references(() => scrapTypes.id),
  scrapLedgerId: uuid('scrap_ledger_id').notNull().references(() => scrapLedger.id),
  debitVendor: boolean('debit_vendor').notNull(),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  grItemIdx: index('reject_scraps_gr_item_idx').on(t.grItemId),
  receiptLineIdx: index('reject_scraps_receipt_line_idx').on(t.receiptLineId),
}))
