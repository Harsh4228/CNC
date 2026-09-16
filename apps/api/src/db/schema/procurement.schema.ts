import {
  pgTable, uuid, varchar, boolean, timestamp, pgEnum,
  numeric, text
} from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { vendors, materials } from './master.schema'

export const poTypeEnum = pgEnum('po_type', ['MATERIAL', 'SERVICE', 'SUBCONTRACT'])
export const poStatusEnum = pgEnum('po_status', ['DRAFT', 'SENT', 'PARTIAL', 'RECEIVED', 'CLOSED', 'CANCELLED'])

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
  poId: uuid('po_id').notNull().references(() => purchaseOrders.id),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id),
  receivedDate: timestamp('received_date').notNull(),
  vehicleNo: varchar('vehicle_no', { length: 50 }),
  challanNo: varchar('challan_no', { length: 100 }),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const grItems = pgTable('gr_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  grId: uuid('gr_id').notNull().references(() => goodsReceipts.id),
  poItemId: uuid('po_item_id').notNull().references(() => poItems.id),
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
