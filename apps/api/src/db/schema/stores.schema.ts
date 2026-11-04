import {
  pgTable, uuid, varchar, boolean, timestamp, pgEnum,
  numeric, text, integer, index
} from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { materials } from './master.schema'
import { goodsReceipts } from './procurement.schema'

export const lotStatusEnum = pgEnum('lot_status', ['AVAILABLE', 'DEPLETED', 'QUARANTINE', 'REJECTED'])
export const pieceStatusEnum = pgEnum('piece_status', ['UNPROCESSED', 'IN_PROCESS', 'OK', 'REJECTED', 'SCRAPPED'])
export const stockTxnTypeEnum = pgEnum('stock_txn_type', ['RECEIPT', 'ISSUE', 'RETURN', 'ADJUSTMENT', 'SCRAP'])

export const materialLots = pgTable('material_lots', {
  id: uuid('id').primaryKey().defaultRandom(),
  lotNo: varchar('lot_no', { length: 50 }).notNull().unique(),
  materialId: uuid('material_id').notNull().references(() => materials.id),
  grId: uuid('gr_id').references(() => goodsReceipts.id),
  qtyReceived: numeric('qty_received', { precision: 12, scale: 3 }).notNull(),
  qtyAvailable: numeric('qty_available', { precision: 12, scale: 3 }).notNull(),
  unit: varchar('unit', { length: 20 }).notNull(),
  // Shown as "Heat / supplier lot no."
  supplierLotNo: varchar('supplier_lot_no', { length: 100 }),
  // The mill's test certificate (upload); optional
  certificateFile: varchar('certificate_file', { length: 500 }),
  expiryDate: timestamp('expiry_date'),
  storageLocation: varchar('storage_location', { length: 255 }),
  status: lotStatusEnum('status').notNull().default('AVAILABLE'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const stockLedger = pgTable('stock_ledger', {
  id: uuid('id').primaryKey().defaultRandom(),
  materialId: uuid('material_id').notNull().references(() => materials.id),
  lotId: uuid('lot_id').references(() => materialLots.id),
  txnType: stockTxnTypeEnum('txn_type').notNull(),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
  referenceId: uuid('reference_id'),
  referenceType: varchar('reference_type', { length: 50 }),
  txnDate: timestamp('txn_date').notNull().defaultNow(),
  balanceAfter: numeric('balance_after', { precision: 12, scale: 3 }),
  notes: text('notes'),
  createdBy: uuid('created_by'),
}, (t) => ({
  // Running balance / stock card of one material
  materialIdx: index('stock_ledger_material_idx').on(t.materialId),
  lotIdx: index('stock_ledger_lot_idx').on(t.lotId),
}))

export const materialIssues = pgTable('material_issues', {
  id: uuid('id').primaryKey().defaultRandom(),
  issueNo: varchar('issue_no', { length: 50 }).notNull().unique(),
  // Issued to one job card, or (bar for a work order, before its job cards exist) to the work order
  jobCardId: uuid('job_card_id'),
  woId: uuid('wo_id'),
  materialLotId: uuid('material_lot_id').notNull().references(() => materialLots.id),
  materialId: uuid('material_id').notNull().references(() => materials.id),
  qtyIssued: numeric('qty_issued', { precision: 12, scale: 3 }).notNull(),
  issuedBy: uuid('issued_by'),
  issuedAt: timestamp('issued_at').notNull().defaultNow(),
})

// Individual piece tracking within a lot — generated when lot is received
export const lotPieces = pgTable('lot_pieces', {
  id: uuid('id').primaryKey().defaultRandom(),
  pieceNo: varchar('piece_no', { length: 80 }).notNull().unique(),
  lotId: uuid('lot_id').notNull().references(() => materialLots.id),
  sequence: integer('sequence').notNull(),
  status: pieceStatusEnum('status').notNull().default('UNPROCESSED'),
  jobCardId: uuid('job_card_id'),
  processedBy: uuid('processed_by'),
  machineId: uuid('machine_id'),
  processedAt: timestamp('processed_at'),
  rejectReason: varchar('reject_reason', { length: 100 }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const materialLotsRelations = relations(materialLots, ({ one, many }) => ({
  material: one(materials, { fields: [materialLots.materialId], references: [materials.id] }),
  gr: one(goodsReceipts, { fields: [materialLots.grId], references: [goodsReceipts.id] }),
  pieces: many(lotPieces),
}))

export const lotPiecesRelations = relations(lotPieces, ({ one }) => ({
  lot: one(materialLots, { fields: [lotPieces.lotId], references: [materialLots.id] }),
}))

export type MaterialLot = typeof materialLots.$inferSelect
export type LotPiece = typeof lotPieces.$inferSelect
export type StockLedger = typeof stockLedger.$inferSelect
export type MaterialIssue = typeof materialIssues.$inferSelect
