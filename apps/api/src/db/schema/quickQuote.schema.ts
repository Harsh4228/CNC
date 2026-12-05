// Quote items: a quick, rough quotation for a lead — a temporary part (not in the item master) with its steps on
// machines and times, priced from the machines' hour rates, other costs and a margin. Made in minutes to answer an
// enquiry; the item master and the full quotation come later, once the lead turns real.
import { pgTable, uuid, varchar, timestamp, numeric, text, integer, pgEnum, index, jsonb } from 'drizzle-orm/pg-core'
import { vendors, machines, items } from './master.schema'

export const quickQuoteStatusEnum = pgEnum('quick_quote_status', ['DRAFT', 'SENT', 'WON', 'LOST'])

export const quickQuotes = pgTable('quick_quotes', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** QQ-26-00001 */
  quoteNo: varchar('quote_no', { length: 50 }).notNull().unique(),
  /** The lead: a company not in the system yet (name / contact), or an existing customer */
  leadName: varchar('lead_name', { length: 255 }).notNull(),
  customerId: uuid('customer_id').references(() => vendors.id),
  contactName: varchar('contact_name', { length: 255 }),
  contactPhone: varchar('contact_phone', { length: 50 }),
  contactEmail: varchar('contact_email', { length: 255 }),
  leadAddress: text('lead_address'),
  /** The temporary part */
  itemName: varchar('item_name', { length: 255 }).notNull(),
  partNo: varchar('part_no', { length: 100 }),
  drawingNo: varchar('drawing_no', { length: 100 }),
  material: varchar('material', { length: 255 }),
  qty: integer('qty').notNull().default(1),
  /** Material of one piece (₹) */
  materialCostPerPiece: numeric('material_cost_per_piece', { precision: 12, scale: 2 }).notNull().default('0'),
  /** Any other cost of one piece (₹) and what it is for */
  otherCostPerPiece: numeric('other_cost_per_piece', { precision: 12, scale: 2 }).notNull().default('0'),
  otherCostNote: varchar('other_cost_note', { length: 255 }),
  /** Charges on every piece (₹ / pc: packing, coating, freight…) — in the cost per piece */
  perPieceCharges: jsonb('per_piece_charges').$type<{ name: string; amount: number }[]>().notNull().default([]),
  /** Charges once for the order (₹: fixture, programming, tooling…) — added to the total, not to the piece price */
  oneTimeCharges: jsonb('one_time_charges').$type<{ name: string; amount: number }[]>().notNull().default([]),
  marginPct: numeric('margin_pct', { precision: 6, scale: 2 }).notNull().default('20'),
  /** GST on the quotation (%): shown on top of the total */
  gstPct: numeric('gst_pct', { precision: 5, scale: 2 }).notNull().default('18'),
  validityDays: integer('validity_days').notNull().default(15),
  notes: text('notes'),
  status: quickQuoteStatusEnum('status').notNull().default('DRAFT'),
  /** The item it became once the lead was won (Convert to item) */
  convertedItemId: uuid('converted_item_id').references(() => items.id, { onDelete: 'set null' }),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, (t) => ({
  createdIdx: index('quick_quotes_created_idx').on(t.createdAt),
  customerIdx: index('quick_quotes_customer_idx').on(t.customerId),
}))

/** One step of the part: on a machine (its hour rate prices the time) or by hand (labour rate) */
export const quickQuoteSteps = pgTable('quick_quote_steps', {
  id: uuid('id').primaryKey().defaultRandom(),
  quoteId: uuid('quote_id').notNull().references(() => quickQuotes.id, { onDelete: 'cascade' }),
  sequence: integer('sequence').notNull(),
  name: varchar('name', { length: 255 }).notNull(),
  machineId: uuid('machine_id').references(() => machines.id),
  setupMin: numeric('setup_min', { precision: 10, scale: 2 }),
  cycleMin: numeric('cycle_min', { precision: 10, scale: 4 }),
  loadMin: numeric('load_min', { precision: 10, scale: 4 }),
  unloadMin: numeric('unload_min', { precision: 10, scale: 4 }),
  /** Other cost of one piece on this step (₹) and what it is for */
  otherCost: numeric('other_cost', { precision: 12, scale: 2 }),
  otherCostNote: varchar('other_cost_note', { length: 255 }),
  /** Machine ₹ per piece typed directly — used instead of time × the machine's hour rate */
  machinePrice: numeric('machine_price', { precision: 12, scale: 2 }),
}, (t) => ({
  quoteIdx: index('quick_quote_steps_quote_idx').on(t.quoteId),
  machineIdx: index('quick_quote_steps_machine_idx').on(t.machineId),
}))
