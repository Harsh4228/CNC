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
  // Bar stock: the lot is `barsReceived` bars of `barLengthMm` each (qty stays in kg). A leftover kept for reuse is a
  // lot of its own (isRemnant) whose parent is the lot it was cut from.
  barLengthMm: numeric('bar_length_mm', { precision: 9, scale: 1 }),
  barsReceived: integer('bars_received'),
  barsAvailable: integer('bars_available'),
  isRemnant: boolean('is_remnant').notNull().default(false),
  parentLotId: uuid('parent_lot_id'),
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
  // Issued to one job card, or (bar for a batch, before its job cards exist) to the batch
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

/** One conversion of bars into pieces ("Cut bars"): who cut, where, what came out and what was left over. */
export const barCuts = pgTable('bar_cuts', {
  id: uuid('id').primaryKey().defaultRandom(),
  cutNo: varchar('cut_no', { length: 50 }).notNull().unique(),
  materialId: uuid('material_id').notNull().references(() => materials.id),
  lotId: uuid('lot_id').notNull().references(() => materialLots.id),
  // The batch the pieces are cut for (blank = cut for stock, no batch yet)
  woId: uuid('wo_id'),
  itemId: uuid('item_id'),
  cutLengthMm: numeric('cut_length_mm', { precision: 9, scale: 3 }).notNull(),
  barLengthMm: numeric('bar_length_mm', { precision: 9, scale: 1 }).notNull(),
  barsUsed: integer('bars_used').notNull(),
  piecesPlanned: integer('pieces_planned').notNull(),
  piecesCut: integer('pieces_cut').notNull(),
  // Required when the pieces cut differ from the plan (bad end, defect, saw change…)
  differenceReason: varchar('difference_reason', { length: 300 }),
  usedKg: numeric('used_kg', { precision: 12, scale: 3 }).notNull(),
  scrapKg: numeric('scrap_kg', { precision: 12, scale: 3 }).notNull().default('0'),
  remnantKg: numeric('remnant_kg', { precision: 12, scale: 3 }).notNull().default('0'),
  // Where it was cut: the store saw, or a machine
  place: varchar('place', { length: 100 }),
  machineId: uuid('machine_id'),
  notes: text('notes'),
  cutBy: uuid('cut_by'),
  cutAt: timestamp('cut_at').notNull().defaultNow(),
}, (t) => ({
  woIdx: index('bar_cuts_wo_idx').on(t.woId),
  materialIdx: index('bar_cuts_material_idx').on(t.materialId),
  cutAtIdx: index('bar_cuts_cut_at_idx').on(t.cutAt),
}))

/** One group of equal bars of a cut: `bars` bars each cut into `piecesPerBar` pieces, the leftover kept or scrapped. */
export const barCutGroups = pgTable('bar_cut_groups', {
  id: uuid('id').primaryKey().defaultRandom(),
  cutId: uuid('cut_id').notNull().references(() => barCuts.id),
  bars: integer('bars').notNull(),
  piecesPerBar: integer('pieces_per_bar').notNull(),
  leftoverMm: numeric('leftover_mm', { precision: 9, scale: 1 }).notNull(),
  leftoverKg: numeric('leftover_kg', { precision: 12, scale: 3 }).notNull(),
  decision: varchar('decision', { length: 10 }).notNull(), // REUSE | SCRAP | NONE (nothing left)
  remnantLotId: uuid('remnant_lot_id'),
})
