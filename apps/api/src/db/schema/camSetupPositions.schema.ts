// CAM setups with several positions: parts or faces on one pallet, tombstone or fixture plate, each with its own work
// offset (G54-G59) and, when the machine indexes a rotary axis, the angle of that face. Typed in by the company; a position
// is switched off, never deleted. The machine position of each work zero is what the control shows with the tool at work zero:
// without it the travel of that position is not checked (the program says so). Nothing here is guessed.
import { boolean, integer, numeric, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core'
import { camMachines } from './camMachines.schema'

export const camSetupPositions = pgTable('cam_setup_positions', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** The setup these positions belong to, e.g. "Tombstone 1" (the same name groups the rows) */
  setupName: varchar('setup_name', { length: 150 }).notNull(),
  kind: varchar('kind', { length: 12 }).notNull().default('TOMBSTONE'),
  machineId: uuid('machine_id').references(() => camMachines.id),
  /** Order the positions run in (1 first) */
  positionNo: integer('position_no').notNull(),
  label: varchar('label', { length: 150 }).notNull(),
  workOffset: varchar('work_offset', { length: 3 }).notNull(),
  /** Machine position of the work zero, as the control's position screen shows it (mm); empty = not typed in */
  zeroX: numeric('zero_x', { precision: 9, scale: 3 }),
  zeroY: numeric('zero_y', { precision: 9, scale: 3 }),
  zeroZ: numeric('zero_z', { precision: 9, scale: 3 }),
  /** Rotary axis and the angle it is indexed to for this face; both empty = the table does not turn for this position */
  rotaryAxis: varchar('rotary_axis', { length: 1 }),
  rotaryAngle: numeric('rotary_angle', { precision: 7, scale: 3 }),
  notes: text('notes'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})
