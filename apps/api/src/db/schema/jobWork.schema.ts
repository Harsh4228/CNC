// Job work (GST s.143, rule 45 / 55): goods sent to a vendor for an outside process (plating, heat treatment,
// grinding…) go on a numbered delivery challan and must come back — within 1 year for inputs, or they count as
// supplied. One challan per "send" of an outsourced task; every receipt from the vendor is booked against the
// task's oldest open challan. ITC-04 is reported from these two tables.
import {
  pgTable, uuid, varchar, timestamp, pgEnum, numeric, text, index, integer,
} from 'drizzle-orm/pg-core'
import { vendors, items } from './master.schema'
import { workOrders, jobCards } from './production.schema'
import { lotTasks } from './traceability.schema'

export const jobWorkChallanStatusEnum = pgEnum('job_work_challan_status', ['OPEN', 'CLOSED'])

export const jobWorkChallans = pgTable('job_work_challans', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** Our delivery challan serial (unique: GST rule 55) */
  challanNo: varchar('challan_no', { length: 100 }).notNull().unique(),
  challanDate: timestamp('challan_date').notNull(),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id),
  taskId: uuid('task_id').references(() => lotTasks.id, { onDelete: 'set null' }),
  woId: uuid('wo_id').references(() => workOrders.id),
  jobCardId: uuid('job_card_id').references(() => jobCards.id),
  itemId: uuid('item_id').notNull().references(() => items.id),
  /** What the vendor does: the operation's name (e.g. "Zinc plating") */
  process: varchar('process', { length: 255 }),
  hsnCode: varchar('hsn_code', { length: 8 }),
  unit: varchar('unit', { length: 20 }).notNull().default('NOS'),
  qtySent: numeric('qty_sent', { precision: 12, scale: 3 }).notNull(),
  qtyReceived: numeric('qty_received', { precision: 12, scale: 3 }).notNull().default('0'),
  qtyRejected: numeric('qty_rejected', { precision: 12, scale: 3 }).notNull().default('0'),
  /** Taxable value per piece shown on the challan and in ITC-04 (from the sales order rate; can be corrected) */
  valuePerPiece: numeric('value_per_piece', { precision: 12, scale: 2 }).notNull().default('0'),
  /** GST rate of the goods (shown on the challan; no tax is charged on job-work movement) */
  taxPct: numeric('tax_pct', { precision: 5, scale: 2 }).notNull().default('18'),
  expectedReturn: timestamp('expected_return'),
  vehicleNo: varchar('vehicle_no', { length: 50 }),
  /** E-way bill: transporter, their GSTIN / TRANSIN, LR, road distance to the vendor */
  transporter: varchar('transporter', { length: 255 }),
  /** Printed on the paper challan: who takes it (Transport Name), who loaded it and when (Loading Name, Time) */
  transportName: varchar('transport_name', { length: 100 }),
  loadingName: varchar('loading_name', { length: 100 }),
  loadingTime: varchar('loading_time', { length: 10 }),
  transporterId: varchar('transporter_id', { length: 15 }),
  lrNo: varchar('lr_no', { length: 100 }),
  distanceKm: integer('distance_km'),
  status: jobWorkChallanStatusEnum('status').notNull().default('OPEN'),
  closedAt: timestamp('closed_at'),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  vendorIdx: index('job_work_challans_vendor_idx').on(t.vendorId),
  taskIdx: index('job_work_challans_task_idx').on(t.taskId),
  woIdx: index('job_work_challans_wo_idx').on(t.woId),
  dateIdx: index('job_work_challans_date_idx').on(t.challanDate),
}))

export const jobWorkReceipts = pgTable('job_work_receipts', {
  id: uuid('id').primaryKey().defaultRandom(),
  challanId: uuid('challan_id').notNull().references(() => jobWorkChallans.id),
  receivedAt: timestamp('received_at').notNull(),
  okQty: numeric('ok_qty', { precision: 12, scale: 3 }).notNull().default('0'),
  rejectedQty: numeric('rejected_qty', { precision: 12, scale: 3 }).notNull().default('0'),
  /** The vendor's own challan for the return, when given */
  vendorChallanNo: varchar('vendor_challan_no', { length: 100 }),
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  challanIdx: index('job_work_receipts_challan_idx').on(t.challanId),
  dateIdx: index('job_work_receipts_date_idx').on(t.receivedAt),
}))

export type JobWorkChallan = typeof jobWorkChallans.$inferSelect
