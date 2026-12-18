// CAM machine library: the company's own machines as CAM needs them (travel, speed, feed, rapid rate, tool pockets, rotary
// axes), so a made program can be checked against the machine and its machining time priced. Typed in by the company; a
// machine is switched off, never deleted. `machineType` is a code from the company's machine types (Master data): the hour
// rate quotes use for that type (machine costs and the shop costs share) prices the program. Nothing here is guessed.
import { boolean, integer, jsonb, numeric, pgEnum, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core'

export const camMachineRotaryEnum = pgEnum('cam_machine_rotary', ['NONE', 'A', 'B', 'AB'])
/** How the machine's own position display runs: 0 at the home end and minus to the far end (usual on Fanuc-type machines), or plus */
export const camMachineCoordEnum = pgEnum('cam_machine_coord', ['NEGATIVE', 'POSITIVE'])

export const camMachines = pgTable('cam_machines', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 150 }).notNull().unique(),
  /** The control, as the CAM dialects name it (FANUC, SIEMENS, HAAS, MITSUBISHI, HEIDENHAIN_ISO) */
  control: varchar('control', { length: 20 }).notNull(),
  travelX: numeric('travel_x', { precision: 8, scale: 1 }).notNull(),
  travelY: numeric('travel_y', { precision: 8, scale: 1 }).notNull(),
  travelZ: numeric('travel_z', { precision: 8, scale: 1 }).notNull(),
  coordSign: camMachineCoordEnum('coord_sign').notNull().default('NEGATIVE'),
  maxRpm: integer('max_rpm').notNull(),
  /** Highest cutting feed, mm/min */
  maxFeed: integer('max_feed').notNull(),
  /** Rapid traverse, mm/min */
  rapidRate: integer('rapid_rate').notNull(),
  toolChangeSec: numeric('tool_change_sec', { precision: 5, scale: 1 }).notNull().default('6'),
  toolPockets: integer('tool_pockets').notNull(),
  rotary: camMachineRotaryEnum('rotary').notNull().default('NONE'),
  /** Code of the company's machine type whose hour rate prices a program on this machine; empty = no price */
  machineType: varchar('machine_type', { length: 30 }),
  /** The kinematic chain the shop typed for simulation and multi-axis work (see modules/cam/kinematics.ts); null = not typed */
  kinematics: jsonb('kinematics'),
  notes: text('notes'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})
