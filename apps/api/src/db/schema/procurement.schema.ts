import {
  pgTable, uuid, varchar, boolean, timestamp, pgEnum,
  numeric, text, uniqueIndex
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
