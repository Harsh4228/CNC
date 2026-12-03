// Inserts fitted on the machines and every tool / insert / corner change the operator records on the job screen.
// One row per insert seat in use: machine + tool + pocket + seat (a tool holds tools.insert_pockets inserts). The seat
// knows which insert is fitted and how many of its corners have been used; when the last corner is used up — or the
// insert is changed because it is damaged — the row is closed and a new insert (from stock) gets a new row.
import { pgTable, uuid, varchar, timestamp, integer, text, index, uniqueIndex } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { machines, tools, cuttingInserts, employees } from './master.schema'
import { lotTasks } from './traceability.schema'

export const machineInsertSeats = pgTable('machine_insert_seats', {
  id: uuid('id').primaryKey().defaultRandom(),
  machineId: uuid('machine_id').notNull().references(() => machines.id),
  toolId: uuid('tool_id').notNull().references(() => tools.id),
  /** Pocket on the machine as on the routing ("T03"); '' = none given */
  pocket: varchar('pocket', { length: 20 }).notNull().default(''),
  /** Seat of the insert in the tool, 1 .. the tool's insert pockets */
  seatNo: integer('seat_no').notNull().default(1),
  insertId: uuid('insert_id').notNull().references(() => cuttingInserts.id),
  cornersTotal: integer('corners_total').notNull(),
  /** Corners used so far, the one cutting now included (a fresh insert: 1) */
  cornersUsed: integer('corners_used').notNull().default(1),
  fittedAt: timestamp('fitted_at').notNull().defaultNow(),
  fittedBy: uuid('fitted_by').references(() => employees.id),
  /** Set when the insert comes off: WORN (all corners used) | DAMAGED (changed early) */
  removedAt: timestamp('removed_at'),
  removedReason: varchar('removed_reason', { length: 20 }),
}, (t) => ({
  activeSeatUq: uniqueIndex('machine_insert_seats_active_uq').on(t.machineId, t.toolId, t.pocket, t.seatNo).where(sql`${t.removedAt} is null`),
  machineIdx: index('machine_insert_seats_machine_idx').on(t.machineId),
}))

/** CORNER = next corner of an insert · INSERT = insert changed (damaged / broken) · TOOL = tool changed */
export const machineToolEvents = pgTable('machine_tool_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  type: varchar('type', { length: 10 }).notNull(),
  machineId: uuid('machine_id').notNull().references(() => machines.id),
  taskId: uuid('task_id').references(() => lotTasks.id, { onDelete: 'set null' }),
  toolId: uuid('tool_id').notNull().references(() => tools.id),
  pocket: varchar('pocket', { length: 20 }).notNull().default(''),
  seatNo: integer('seat_no'),
  insertId: uuid('insert_id').references(() => cuttingInserts.id),
  seatId: uuid('seat_id').references(() => machineInsertSeats.id),
  /** Corners used on the seat after this change (CORNER / INSERT) */
  cornersUsedAfter: integer('corners_used_after'),
  /** TOOL change: the tool code fitted now (the old one is rejected); toolId stays the step's tool */
  newToolId: uuid('new_tool_id').references(() => tools.id),
  /** A new insert / tool taken from stock by this change */
  newFromStock: integer('new_from_stock').notNull().default(0),
  reason: text('reason'),
  employeeId: uuid('employee_id').references(() => employees.id),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  machineIdx: index('machine_tool_events_machine_idx').on(t.machineId, t.createdAt),
  taskIdx: index('machine_tool_events_task_idx').on(t.taskId),
}))
