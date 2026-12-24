// Credit a party has with us, and how it is used. Money rules: modules/finance/billMoney.ts.
//
// A customer has credit when a credit note is issued on an invoice that was already paid (its balance goes below
// zero). That credit is used on another of the customer's invoices (APPLIED: the credit leaves the old invoice and
// lowers the new one's balance) or paid back (REFUNDED). One action of the user can take credit from several old
// invoices: those rows share a batch id and are undone together.
import { pgTable, uuid, varchar, timestamp, pgEnum, numeric, text, index } from 'drizzle-orm/pg-core'
import { vendors } from './master.schema'
import { invoices, paymentModeEnum } from './dispatch.schema'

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

export type CustomerCreditMove = typeof customerCreditMoves.$inferSelect
