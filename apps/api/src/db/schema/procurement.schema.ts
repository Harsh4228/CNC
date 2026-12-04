import {
  pgTable, uuid, varchar, boolean, timestamp, pgEnum,
  numeric, text, uniqueIndex, index, integer
} from 'drizzle-orm/pg-core'
import { relations, sql } from 'drizzle-orm'
import { vendors, materials, items } from './master.schema'

export const poTypeEnum = pgEnum('po_type', ['MATERIAL', 'SERVICE', 'SUBCONTRACT'])
export const poStatusEnum = pgEnum('po_status', ['DRAFT', 'SENT', 'PARTIAL', 'RECEIVED', 'CLOSED', 'CANCELLED'])
// PO = booked against a purchase order; DIRECT = vendor delivered on a challan with no PO
export const grnSourceEnum = pgEnum('grn_source', ['PO', 'DIRECT'])

export const purchaseOrders = pgTable('purchase_orders', {
  id: uuid('id').primaryKey().defaultRandom(),
  poNo: varchar('po_no', { length: 50 }).notNull().unique(),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id),
  poType: poTypeEnum('po_type').notNull(),
  status: poStatusEnum('status').notNull().default('DRAFT'),
  poDate: timestamp('po_date').notNull(),
  expectedDelivery: timestamp('expected_delivery'),
  totalAmount: numeric('total_amount', { precision: 14, scale: 2 }),
  taxAmount: numeric('tax_amount', { precision: 14, scale: 2 }),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const poItems = pgTable('po_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  poId: uuid('po_id').notNull().references(() => purchaseOrders.id),
  materialId: uuid('material_id').references(() => materials.id),
  /** A bought item (casting, forging, bought part) instead of a material: received into item stock */
  itemId: uuid('item_id').references(() => items.id),
  description: text('description'),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
  qtyReceived: numeric('qty_received', { precision: 12, scale: 3 }).notNull().default('0'),
  unitPrice: numeric('unit_price', { precision: 12, scale: 4 }).notNull(),
  taxPct: numeric('tax_pct', { precision: 5, scale: 2 }).default('18'),
  jobCardId: uuid('job_card_id'),
  notes: text('notes'),
})

export const goodsReceipts = pgTable('goods_receipts', {
  id: uuid('id').primaryKey().defaultRandom(),
  grnNo: varchar('grn_no', { length: 50 }).notNull().unique(),
  source: grnSourceEnum('source').notNull().default('PO'),
  // Null for a DIRECT receipt (vendor challan, no PO)
  poId: uuid('po_id').references(() => purchaseOrders.id),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id),
  receivedDate: timestamp('received_date').notNull(),
  vehicleNo: varchar('vehicle_no', { length: 50 }),
  // Printed on the receipt note like the paper challan: who brought it, by which transporter, who unloaded, when
  transportName: varchar('transport_name', { length: 100 }),
  transporter: varchar('transporter', { length: 100 }),
  loadingName: varchar('loading_name', { length: 100 }),
  arrivalTime: varchar('arrival_time', { length: 10 }),
  challanNo: varchar('challan_no', { length: 100 }),
  challanDate: timestamp('challan_date'),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  // The same vendor cannot deliver two receipts on one challan number (case-insensitive, DIRECT receipts only —
  // PO receipts may legitimately split one challan across several GRNs)
  directChallanUnique: uniqueIndex('goods_receipts_direct_challan_uq')
    .on(t.vendorId, sql`lower(${t.challanNo})`)
    .where(sql`${t.source} = 'DIRECT'`),
}))

export const grItems = pgTable('gr_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  grId: uuid('gr_id').notNull().references(() => goodsReceipts.id),
  // Null on a DIRECT receipt line, which names its material below instead
  poItemId: uuid('po_item_id').references(() => poItems.id),
  materialId: uuid('material_id').references(() => materials.id),
  /** An item line: lotId is then the item lot (item_lots), not a material lot */
  itemId: uuid('item_id').references(() => items.id),
  unit: varchar('unit', { length: 20 }),
  qtyReceived: numeric('qty_received', { precision: 12, scale: 3 }).notNull(),
  qtyAccepted: numeric('qty_accepted', { precision: 12, scale: 3 }),
  qtyRejected: numeric('qty_rejected', { precision: 12, scale: 3 }).default('0'),
  rejectionReason: text('rejection_reason'),
  lotId: uuid('lot_id'),
})

export const purchaseOrdersRelations = relations(purchaseOrders, ({ one, many }) => ({
  vendor: one(vendors, { fields: [purchaseOrders.vendorId], references: [vendors.id] }),
  items: many(poItems),
  goodsReceipts: many(goodsReceipts),
}))

export const goodsReceiptsRelations = relations(goodsReceipts, ({ one, many }) => ({
  purchaseOrder: one(purchaseOrders, { fields: [goodsReceipts.poId], references: [purchaseOrders.id] }),
  vendor: one(vendors, { fields: [goodsReceipts.vendorId], references: [vendors.id] }),
  items: many(grItems),
}))

export type PurchaseOrder = typeof purchaseOrders.$inferSelect
export type GoodsReceipt = typeof goodsReceipts.$inferSelect

/**
 * Purchase RFQ (Procurement → Purchase RFQs): what we want to buy, sent to several vendors; each vendor's rate and
 * lead time per line is entered as it comes in, compared side by side, and the chosen vendor per line becomes a
 * draft purchase order.
 */
export const purchaseRfqStatusEnum = pgEnum('purchase_rfq_status', ['OPEN', 'AWARDED', 'CANCELLED'])

export const purchaseRfqs = pgTable('purchase_rfqs', {
  id: uuid('id').primaryKey().defaultRandom(),
  rfqNo: varchar('rfq_no', { length: 50 }).notNull().unique(),
  title: varchar('title', { length: 255 }).notNull(),
  /** Answers wanted by */
  replyBy: timestamp('reply_by'),
  status: purchaseRfqStatusEnum('status').notNull().default('OPEN'),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const purchaseRfqLines = pgTable('purchase_rfq_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  rfqId: uuid('rfq_id').notNull().references(() => purchaseRfqs.id, { onDelete: 'cascade' }),
  /** Position as entered (documents print in this order) */
  lineNo: integer('line_no').notNull().default(0),
  materialId: uuid('material_id').references(() => materials.id),
  itemId: uuid('item_id').references(() => items.id),
  description: text('description'),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
  unit: varchar('unit', { length: 20 }),
  neededBy: timestamp('needed_by'),
  /** Set when awarded: the vendor chosen and the PO line made */
  awardedVendorId: uuid('awarded_vendor_id').references(() => vendors.id),
  poItemId: uuid('po_item_id').references(() => poItems.id),
}, (t) => ({
  rfqIdx: index('purchase_rfq_lines_rfq_idx').on(t.rfqId),
}))

export const purchaseRfqVendors = pgTable('purchase_rfq_vendors', {
  id: uuid('id').primaryKey().defaultRandom(),
  rfqId: uuid('rfq_id').notNull().references(() => purchaseRfqs.id, { onDelete: 'cascade' }),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id),
  /** The vendor's quotation reference, when they gave one */
  quoteRef: varchar('quote_ref', { length: 100 }),
  repliedAt: timestamp('replied_at'),
}, (t) => ({
  rfqVendorUq: uniqueIndex('purchase_rfq_vendors_uq').on(t.rfqId, t.vendorId),
  vendorIdx: index('purchase_rfq_vendors_vendor_idx').on(t.vendorId),
}))

export const purchaseRfqQuotes = pgTable('purchase_rfq_quotes', {
  id: uuid('id').primaryKey().defaultRandom(),
  rfqLineId: uuid('rfq_line_id').notNull().references(() => purchaseRfqLines.id, { onDelete: 'cascade' }),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id),
  unitPrice: numeric('unit_price', { precision: 12, scale: 4 }).notNull(),
  taxPct: numeric('tax_pct', { precision: 5, scale: 2 }).notNull().default('18'),
  leadDays: integer('lead_days'),
  notes: varchar('notes', { length: 255 }),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, (t) => ({
  lineVendorUq: uniqueIndex('purchase_rfq_quotes_line_vendor_uq').on(t.rfqLineId, t.vendorId),
  vendorIdx: index('purchase_rfq_quotes_vendor_idx').on(t.vendorId),
}))

export type PurchaseRfq = typeof purchaseRfqs.$inferSelect
