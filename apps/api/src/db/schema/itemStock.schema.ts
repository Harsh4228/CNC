import { pgTable, uuid, varchar, timestamp, pgEnum, numeric, text, index, uniqueIndex, integer, jsonb } from 'drizzle-orm/pg-core'
import { relations, sql } from 'drizzle-orm'
import { items, vendors } from './master.schema'
import { workOrders } from './production.schema'
import { lotStatusEnum } from './stores.schema'
import { paramResultEnum } from './quality.schema'
import { drawingDimensions } from './engineering.schema'
import { users } from './auth.schema'

// Items that ARRIVE to be machined (a casting, a blank): bought from a vendor (the shop's own stock) or sent by a
// customer on their challan (the customer's stock — job work). Materials (bar, inserts, coolant) are a separate master.
export const itemOwnerEnum = pgEnum('item_owner', ['OWN', 'CUSTOMER'])
/** RETURN = sent back to the customer unworked (material_returns) */
export const itemTxnTypeEnum = pgEnum('item_txn_type', ['RECEIPT', 'ISSUE', 'ADJUSTMENT', 'RETURN'])
export const itemReceiptSourceEnum = pgEnum('item_receipt_source', ['VENDOR', 'CUSTOMER'])

/** One inward challan: what arrived, from whom, on which challan. */
export const itemReceipts = pgTable('item_receipts', {
  id: uuid('id').primaryKey().defaultRandom(),
  receiptNo: varchar('receipt_no', { length: 50 }).notNull().unique(),
  source: itemReceiptSourceEnum('source').notNull(),
  // VENDOR receipts carry the vendor, CUSTOMER receipts the customer (exactly one of the two)
  vendorId: uuid('vendor_id').references(() => vendors.id),
  customerId: uuid('customer_id').references(() => vendors.id),
  challanNo: varchar('challan_no', { length: 100 }).notNull(),
  challanDate: timestamp('challan_date').notNull(),
  vehicleNo: varchar('vehicle_no', { length: 50 }),
  notes: text('notes'),
  /** The customer sent these pieces to make up for ones we returned to them (our return challan, material_returns).
   *  No foreign key: material_returns already depends on this schema file. The lot stays its own (own challan, heat). */
  replacementForReturnId: uuid('replacement_for_return_id'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  // One sender cannot book the same challan number twice (case-insensitive)
  challanUnique: uniqueIndex('item_receipts_challan_uq')
    .on(t.source, sql`coalesce(${t.vendorId}, ${t.customerId})`, sql`lower(${t.challanNo})`),
  replacementIdx: index('item_receipts_replacement_idx').on(t.replacementForReturnId),
}))

export const itemReceiptLines = pgTable('item_receipt_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  receiptId: uuid('receipt_id').notNull().references(() => itemReceipts.id),
  itemId: uuid('item_id').notNull().references(() => items.id),
  qtyReceived: numeric('qty_received', { precision: 12, scale: 3 }).notNull(),
  qtyAccepted: numeric('qty_accepted', { precision: 12, scale: 3 }).notNull(),
  qtyRejected: numeric('qty_rejected', { precision: 12, scale: 3 }).notNull().default('0'),
  rejectionReason: text('rejection_reason'),
  /** What the sender's challan says (null = same as received): less arrived = short, more = excess */
  qtyOnChallan: numeric('qty_on_challan', { precision: 12, scale: 3 }),
  lotId: uuid('lot_id'),
})

/** Accepted stock of an item with its owner. A CUSTOMER lot is never the shop's stock and never in its valuation. */
export const itemLots = pgTable('item_lots', {
  id: uuid('id').primaryKey().defaultRandom(),
  lotNo: varchar('lot_no', { length: 50 }).notNull().unique(),
  itemId: uuid('item_id').notNull().references(() => items.id),
  ownerType: itemOwnerEnum('owner_type').notNull(),
  customerId: uuid('customer_id').references(() => vendors.id),
  receiptId: uuid('receipt_id').notNull().references(() => itemReceipts.id),
  qtyReceived: numeric('qty_received', { precision: 12, scale: 3 }).notNull(),
  qtyAvailable: numeric('qty_available', { precision: 12, scale: 3 }).notNull(),
  status: lotStatusEnum('status').notNull().default('AVAILABLE'),
  storageLocation: varchar('storage_location', { length: 255 }),
  // Heat / supplier lot no. of a casting, and its test certificate (upload); both optional
  supplierLotNo: varchar('supplier_lot_no', { length: 100 }),
  certificateFile: varchar('certificate_file', { length: 500 }),
  /** On hold (status QUARANTINE): nothing is issued from it until it is released — why, when, by whom */
  holdReason: text('hold_reason'),
  heldAt: timestamp('held_at'),
  heldBy: uuid('held_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  itemIdx: index('item_lots_item_idx').on(t.itemId),
  customerIdx: index('item_lots_customer_idx').on(t.customerId),
}))

/** Stock handed to a batch for machining. */
export const itemIssues = pgTable('item_issues', {
  id: uuid('id').primaryKey().defaultRandom(),
  lotId: uuid('lot_id').notNull().references(() => itemLots.id),
  woId: uuid('wo_id').notNull().references(() => workOrders.id),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
  issuedBy: uuid('issued_by'),
  issuedAt: timestamp('issued_at').notNull().defaultNow(),
}, (t) => ({
  woIdx: index('item_issues_wo_idx').on(t.woId),
  lotIdx: index('item_issues_lot_idx').on(t.lotId),
}))

/**
 * Every movement of item stock, never edited or deleted: who did it, when, how much, and the balance after it.
 * qty is signed (+ in, − out); balance_after is the item's on-hand quantity for that owner (own stock, or one customer's).
 */
export const itemStockLedger = pgTable('item_stock_ledger', {
  id: uuid('id').primaryKey().defaultRandom(),
  itemId: uuid('item_id').notNull().references(() => items.id),
  lotId: uuid('lot_id').references(() => itemLots.id),
  ownerType: itemOwnerEnum('owner_type').notNull(),
  customerId: uuid('customer_id').references(() => vendors.id),
  txnType: itemTxnTypeEnum('txn_type').notNull(),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
  balanceAfter: numeric('balance_after', { precision: 12, scale: 3 }).notNull(),
  // What caused it: the inward receipt, or the batch it was issued to
  referenceType: varchar('reference_type', { length: 30 }),
  referenceId: uuid('reference_id'),
  referenceNo: varchar('reference_no', { length: 50 }),
  // The sender's challan for a receipt (the paper the quantity came from)
  challanNo: varchar('challan_no', { length: 100 }),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  itemIdx: index('item_stock_ledger_item_idx').on(t.itemId, t.createdAt),
  customerIdx: index('item_stock_ledger_customer_idx').on(t.customerId),
}))

/**
 * One piece of an accepted stock lot (Quality → Stock Check), numbered 1…N and made when quality first opens the lot.
 * It carries quality's view of the piece: OK or REJECTED (with why) and its readings. Where a piece physically is (store
 * or a batch) is not tracked per piece: the lot's quantities say how many are in store.
 */
export const itemLotPieces = pgTable('item_lot_pieces', {
  id: uuid('id').primaryKey().defaultRandom(),
  lotId: uuid('lot_id').notNull().references(() => itemLots.id, { onDelete: 'cascade' }),
  pieceNo: integer('piece_no').notNull(),
  /** Lot no. + piece no., e.g. IL-26-00012-007 */
  serialNo: varchar('serial_no', { length: 70 }).notNull().unique(),
  status: varchar('status', { length: 10 }).notNull().default('OK'),
  rejectReason: varchar('reject_reason', { length: 300 }),
  /** Summary of its readings: OK, NG, or null when none */
  inspectionResult: varchar('inspection_result', { length: 10 }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  lotPieceUq: uniqueIndex('item_lot_pieces_lot_piece_uq').on(t.lotId, t.pieceNo),
}))

/** A reading of one dimension on one stock piece. Changing it keeps the old value in item_lot_piece_events. */
export const itemLotPieceMeasurements = pgTable('item_lot_piece_measurements', {
  id: uuid('id').primaryKey().defaultRandom(),
  pieceId: uuid('piece_id').notNull().references(() => itemLotPieces.id, { onDelete: 'cascade' }),
  dimensionId: uuid('dimension_id').references(() => drawingDimensions.id, { onDelete: 'set null' }),
  balloonNo: varchar('balloon_no', { length: 10 }),
  characteristic: varchar('characteristic', { length: 200 }).notNull(),
  lowerLimit: numeric('lower_limit', { precision: 14, scale: 6 }),
  upperLimit: numeric('upper_limit', { precision: 14, scale: 6 }),
  measured: numeric('measured', { precision: 14, scale: 6 }),
  /** Attribute checks (visual, gauge): OK / NG as written */
  measuredText: varchar('measured_text', { length: 50 }),
  result: paramResultEnum('result'),
  unit: varchar('unit', { length: 20 }),
  instrument: varchar('instrument', { length: 100 }),
  measuredBy: uuid('measured_by').references(() => users.id),
  measuredAt: timestamp('measured_at').notNull().defaultNow(),
}, (t) => ({
  pieceDimUq: uniqueIndex('item_lot_piece_measurements_piece_dim_uq').on(t.pieceId, t.dimensionId),
}))

/** What quality did to a stock piece: REJECT, RESTORE (put back as OK) or READING (a value changed, with old and new). Never edited. */
export const itemLotPieceEvents = pgTable('item_lot_piece_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  pieceId: uuid('piece_id').notNull().references(() => itemLotPieces.id, { onDelete: 'cascade' }),
  lotId: uuid('lot_id').notNull().references(() => itemLots.id, { onDelete: 'cascade' }),
  kind: varchar('kind', { length: 10 }).notNull(),
  reason: varchar('reason', { length: 300 }),
  detail: jsonb('detail'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  pieceIdx: index('item_lot_piece_events_piece_idx').on(t.pieceId, t.createdAt),
}))

export const itemReceiptsRelations = relations(itemReceipts, ({ one, many }) => ({
  vendor: one(vendors, { fields: [itemReceipts.vendorId], references: [vendors.id] }),
  customer: one(vendors, { fields: [itemReceipts.customerId], references: [vendors.id] }),
  lines: many(itemReceiptLines),
}))

export type ItemReceipt = typeof itemReceipts.$inferSelect
export type ItemLot = typeof itemLots.$inferSelect
export type ItemIssue = typeof itemIssues.$inferSelect
export type ItemStockLedgerRow = typeof itemStockLedger.$inferSelect
