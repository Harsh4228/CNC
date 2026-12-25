// GST credit notes (to customers, against an invoice) and debit notes (to vendors, against a goods receipt or
// typed in). A note is a DRAFT until it is issued; only an ISSUED credit note lowers what the customer owes
// (invoices.credited_amount). Cancelling an issued note puts the amount back.
import {
  pgTable, uuid, varchar, timestamp, pgEnum, numeric, text, index, integer,
} from 'drizzle-orm/pg-core'
import { vendors, items, materials } from './master.schema'
import { invoices, invoiceItems } from './dispatch.schema'
import { goodsReceipts, grItems } from './procurement.schema'
import { vendorBills } from './billing.schema'
import { materialReturns } from './materialReturn.schema'
import { workOrders } from './production.schema'

export const gstNoteStatusEnum = pgEnum('gst_note_status', ['DRAFT', 'ISSUED', 'CANCELLED'])
export const creditNoteReasonEnum = pgEnum('credit_note_reason', [
  'GOODS_RETURNED', 'QUALITY_REJECTION', 'RATE_DIFFERENCE', 'DISCOUNT', 'SHORT_SUPPLY', 'OTHER',
  /** We spoiled the customer's own material in our process (job work): we pay them back for it */
  'MATERIAL_LOSS',
])
export const debitNoteReasonEnum = pgEnum('debit_note_reason', [
  'GOODS_RETURNED', 'QUALITY_REJECTION', 'RATE_DIFFERENCE', 'SHORT_SUPPLY', 'OTHER',
])

const money = (name: string) => numeric(name, { precision: 14, scale: 2 }).notNull().default('0')

export const creditNotes = pgTable('credit_notes', {
  id: uuid('id').primaryKey().defaultRandom(),
  noteNo: varchar('note_no', { length: 50 }).notNull().unique(),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id),
  customerId: uuid('customer_id').notNull().references(() => vendors.id),
  /** The customer return the goods came back on (Dispatch → Customer returns), when there is one */
  customerReturnId: uuid('customer_return_id'),
  /** Made from our return challan of a batch's rejected pieces (job work: their material spoilt by us, sent back) */
  materialReturnId: uuid('material_return_id').references(() => materialReturns.id),
  /** MATERIAL_LOSS: the batch whose pieces of the customer's material we spoiled (never more pieces than that) */
  lossForWoId: uuid('loss_for_wo_id').references(() => workOrders.id),
  noteDate: timestamp('note_date').notNull(),
  reason: creditNoteReasonEnum('reason').notNull(),
  subtotal: money('subtotal'),
  taxAmount: money('tax_amount'),
  cgstAmount: money('cgst_amount'),
  sgstAmount: money('sgst_amount'),
  igstAmount: money('igst_amount'),
  totalAmount: money('total_amount'),
  placeOfSupply: varchar('place_of_supply', { length: 100 }),
  status: gstNoteStatusEnum('status').notNull().default('DRAFT'),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  issuedAt: timestamp('issued_at'),
  cancelledAt: timestamp('cancelled_at'),
  /** E-invoice of the credit note (document type CRN) */
  irn: varchar('irn', { length: 64 }),
  ackNo: varchar('ack_no', { length: 20 }),
  ackDate: timestamp('ack_date'),
  signedQrCode: text('signed_qr_code'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  invoiceIdx: index('credit_notes_invoice_idx').on(t.invoiceId),
  customerIdx: index('credit_notes_customer_idx').on(t.customerId),
  returnIdx: index('credit_notes_return_idx').on(t.customerReturnId),
  materialReturnIdx: index('credit_notes_material_return_idx').on(t.materialReturnId),
  lossWoIdx: index('credit_notes_loss_wo_idx').on(t.lossForWoId),
}))

export const creditNoteItems = pgTable('credit_note_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  creditNoteId: uuid('credit_note_id').notNull().references(() => creditNotes.id, { onDelete: 'cascade' }),
  /** Position as entered (documents print in this order) */
  lineNo: integer('line_no').notNull().default(0),
  invoiceItemId: uuid('invoice_item_id').notNull().references(() => invoiceItems.id),
  itemId: uuid('item_id').notNull().references(() => items.id),
  hsnCode: varchar('hsn_code', { length: 8 }),
  description: text('description'),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
  /** Credit per unit: the invoice rate for returned goods, the rate reduction for a rate difference */
  unitPrice: numeric('unit_price', { precision: 12, scale: 4 }).notNull(),
  taxPct: numeric('tax_pct', { precision: 5, scale: 2 }).notNull(),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
}, (t) => ({
  noteIdx: index('credit_note_items_note_idx').on(t.creditNoteId),
  invoiceItemIdx: index('credit_note_items_invoice_item_idx').on(t.invoiceItemId),
}))

export const debitNotes = pgTable('debit_notes', {
  id: uuid('id').primaryKey().defaultRandom(),
  noteNo: varchar('note_no', { length: 50 }).notNull().unique(),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id),
  /** The goods receipt it settles (rejected material), when there is one */
  grId: uuid('gr_id').references(() => goodsReceipts.id),
  /** The vendor's bill it adjusts, as the vendor numbered it */
  vendorBillNo: varchar('vendor_bill_no', { length: 100 }),
  /** The vendor bill (Finance → Payables) it lowers once issued, when it is entered there */
  vendorBillId: uuid('vendor_bill_id').references(() => vendorBills.id),
  /** Made from our return challan to the vendor (rejected at the gate, or a purchase return from stock) */
  materialReturnId: uuid('material_return_id').references(() => materialReturns.id),
  noteDate: timestamp('note_date').notNull(),
  reason: debitNoteReasonEnum('reason').notNull(),
  subtotal: money('subtotal'),
  taxAmount: money('tax_amount'),
  cgstAmount: money('cgst_amount'),
  sgstAmount: money('sgst_amount'),
  igstAmount: money('igst_amount'),
  totalAmount: money('total_amount'),
  status: gstNoteStatusEnum('status').notNull().default('DRAFT'),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  issuedAt: timestamp('issued_at'),
  cancelledAt: timestamp('cancelled_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  vendorIdx: index('debit_notes_vendor_idx').on(t.vendorId),
  grIdx: index('debit_notes_gr_idx').on(t.grId),
  billIdx: index('debit_notes_vendor_bill_idx').on(t.vendorBillId),
  materialReturnIdx: index('debit_notes_material_return_idx').on(t.materialReturnId),
}))

export const debitNoteItems = pgTable('debit_note_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  debitNoteId: uuid('debit_note_id').notNull().references(() => debitNotes.id, { onDelete: 'cascade' }),
  /** Position as entered (documents print in this order) */
  lineNo: integer('line_no').notNull().default(0),
  grItemId: uuid('gr_item_id').references(() => grItems.id),
  materialId: uuid('material_id').references(() => materials.id),
  itemId: uuid('item_id').references(() => items.id),
  description: text('description').notNull(),
  hsnCode: varchar('hsn_code', { length: 8 }),
  unit: varchar('unit', { length: 20 }),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
  unitPrice: numeric('unit_price', { precision: 12, scale: 4 }).notNull(),
  taxPct: numeric('tax_pct', { precision: 5, scale: 2 }).notNull(),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
}, (t) => ({
  noteIdx: index('debit_note_items_note_idx').on(t.debitNoteId),
  grItemIdx: index('debit_note_items_gr_item_idx').on(t.grItemId),
}))

export type CreditNote = typeof creditNotes.$inferSelect
export type DebitNote = typeof debitNotes.$inferSelect
