// Billing tables. Money rules: modules/finance/billMoney.ts.
//
// Vendor bills are the vendors' tax invoices as we receive them (Finance → Payables): typed from the paper bill or
// picked from a goods receipt at the PO price. Payments to the vendor and issued debit notes lower what we owe on a
// bill, like payments and credit notes do on a customer invoice.
//
// A customer has credit when a credit note is issued on an invoice that was already paid (its balance goes below
// zero). That credit is used on another of the customer's invoices (APPLIED: the credit leaves the old invoice and
// lowers the new one's balance) or paid back (REFUNDED). One action of the user can take credit from several old
// invoices: those rows share a batch id and are undone together.
import { pgTable, uuid, varchar, timestamp, pgEnum, numeric, text, index, integer } from 'drizzle-orm/pg-core'
import { vendors, items, materials } from './master.schema'
import { invoices, paymentModeEnum } from './dispatch.schema'
import { goodsReceipts, grItems, poItems, purchaseOrders } from './procurement.schema'

export const creditMoveKindEnum = pgEnum('credit_move_kind', ['APPLIED', 'REFUNDED'])

export const customerCreditMoves = pgTable('customer_credit_moves', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** The rows of one action of the user (undone together) */
  batchId: uuid('batch_id').notNull(),
  customerId: uuid('customer_id').notNull().references(() => vendors.id),
  /** The invoice whose credit (balance below zero) is used */
  fromInvoiceId: uuid('from_invoice_id').notNull().references(() => invoices.id),
  /** APPLIED: the invoice the credit was used on */
  toInvoiceId: uuid('to_invoice_id').references(() => invoices.id),
  kind: creditMoveKindEnum('kind').notNull(),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  moveDate: timestamp('move_date').notNull(),
  /** REFUNDED: how the money went back */
  paymentMode: paymentModeEnum('payment_mode'),
  referenceNo: varchar('reference_no', { length: 100 }),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  cancelledAt: timestamp('cancelled_at'),
  cancelledBy: uuid('cancelled_by'),
}, (t) => ({
  batchIdx: index('customer_credit_moves_batch_idx').on(t.batchId),
  customerIdx: index('customer_credit_moves_customer_idx').on(t.customerId),
  fromIdx: index('customer_credit_moves_from_idx').on(t.fromInvoiceId),
  toIdx: index('customer_credit_moves_to_idx').on(t.toInvoiceId),
}))

const money = (name: string) => numeric(name, { precision: 14, scale: 2 }).notNull().default('0')

export const vendorBillStatusEnum = pgEnum('vendor_bill_status', ['OPEN', 'PARTIALLY_PAID', 'PAID', 'CANCELLED'])

export const vendorBills = pgTable('vendor_bills', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** Our entry number (VB-…) */
  billNo: varchar('bill_no', { length: 50 }).notNull().unique(),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id),
  /** The vendor's own invoice number, as printed on their bill (one per vendor, unless cancelled) */
  vendorBillNo: varchar('vendor_bill_no', { length: 100 }).notNull(),
  billDate: timestamp('bill_date').notNull(),
  dueDate: timestamp('due_date'),
  poId: uuid('po_id').references(() => purchaseOrders.id),
  /** The goods receipt the bill is for, when it was picked from one */
  grId: uuid('gr_id').references(() => goodsReceipts.id),
  subtotal: money('subtotal'),
  taxAmount: money('tax_amount'),
  cgstAmount: money('cgst_amount'),
  sgstAmount: money('sgst_amount'),
  igstAmount: money('igst_amount'),
  /** The vendor's rounding of the bill total (at most ±₹1) */
  roundOff: money('round_off'),
  totalAmount: money('total_amount'),
  paidAmount: money('paid_amount'),
  /** Total of the ISSUED debit notes against this bill */
  debitedAmount: money('debited_amount'),
  /** The vendor's credit used on this bill (+), or moved off it / refunded to us (−): vendor_credit_moves */
  adjustedAmount: money('adjusted_amount'),
  status: vendorBillStatusEnum('status').notNull().default('OPEN'),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  cancelledAt: timestamp('cancelled_at'),
  cancelledBy: uuid('cancelled_by'),
}, (t) => ({
  vendorIdx: index('vendor_bills_vendor_idx').on(t.vendorId),
  vendorNoIdx: index('vendor_bills_vendor_no_idx').on(t.vendorId, t.vendorBillNo),
  poIdx: index('vendor_bills_po_idx').on(t.poId),
  grIdx: index('vendor_bills_gr_idx').on(t.grId),
  statusIdx: index('vendor_bills_status_idx').on(t.status),
}))

export const vendorBillItems = pgTable('vendor_bill_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  billId: uuid('bill_id').notNull().references(() => vendorBills.id, { onDelete: 'cascade' }),
  lineNo: integer('line_no').notNull().default(0),
  grItemId: uuid('gr_item_id').references(() => grItems.id),
  poItemId: uuid('po_item_id').references(() => poItems.id),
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
  billIdx: index('vendor_bill_items_bill_idx').on(t.billId),
  grItemIdx: index('vendor_bill_items_gr_item_idx').on(t.grItemId),
}))

export const vendorPayments = pgTable('vendor_payments', {
  id: uuid('id').primaryKey().defaultRandom(),
  billId: uuid('bill_id').notNull().references(() => vendorBills.id),
  paymentDate: timestamp('payment_date').notNull(),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  paymentMode: paymentModeEnum('payment_mode').notNull(),
  referenceNo: varchar('reference_no', { length: 100 }),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  billIdx: index('vendor_payments_bill_idx').on(t.billId),
}))

/** A debit note issued on a bill we had already paid: the vendor owes us. Used on their next bill, or refunded to us. */
export const vendorCreditMoves = pgTable('vendor_credit_moves', {
  id: uuid('id').primaryKey().defaultRandom(),
  batchId: uuid('batch_id').notNull(),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id),
  fromBillId: uuid('from_bill_id').notNull().references(() => vendorBills.id),
  toBillId: uuid('to_bill_id').references(() => vendorBills.id),
  kind: creditMoveKindEnum('kind').notNull(),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  moveDate: timestamp('move_date').notNull(),
  paymentMode: paymentModeEnum('payment_mode'),
  referenceNo: varchar('reference_no', { length: 100 }),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  cancelledAt: timestamp('cancelled_at'),
  cancelledBy: uuid('cancelled_by'),
}, (t) => ({
  batchIdx: index('vendor_credit_moves_batch_idx').on(t.batchId),
  vendorIdx: index('vendor_credit_moves_vendor_idx').on(t.vendorId),
  fromIdx: index('vendor_credit_moves_from_idx').on(t.fromBillId),
  toIdx: index('vendor_credit_moves_to_idx').on(t.toBillId),
}))

export type CustomerCreditMove = typeof customerCreditMoves.$inferSelect
export type VendorBill = typeof vendorBills.$inferSelect
