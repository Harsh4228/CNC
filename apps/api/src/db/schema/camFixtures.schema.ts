// CAM fixture library: the company's own chucks, jaws, vices and holders, with the sizes the simulator's collision check
// needs. A row is typed in or copied from the public reference collection (modules/cam/reference), which stays in code:
// `referenceId` + `source` remember where the numbers came from. Switched off, never deleted.
import { boolean, integer, numeric, pgEnum, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core'

export const camFixtureKindEnum = pgEnum('cam_fixture_kind', ['CHUCK', 'SOFT_JAWS', 'VICE', 'HOLDER', 'TURRET_HOLDER'])

const mm = (name: string) => numeric(name, { precision: 8, scale: 2 })

export const camFixtures = pgTable('cam_fixtures', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 150 }).notNull().unique(),
  kind: camFixtureKindEnum('kind').notNull(),
  maker: varchar('maker', { length: 80 }),
  /** The reference preset this row was made from, when it was */
  referenceId: varchar('reference_id', { length: 60 }),
  /** Where the numbers come from (reference source id, or 'measured' / typed by the user) */
  source: varchar('source', { length: 80 }),
  confidence: varchar('confidence', { length: 10 }),
  /** Chuck / holder body outside diameter, or the vice's jaw width */
  outerDiaMm: mm('outer_dia_mm'),
  /** Chuck thickness, holder body length, or vice base length */
  lengthMm: mm('length_mm'),
  boreMm: mm('bore_mm'),
  jawHeightMm: mm('jaw_height_mm'),
  jawWidthMm: mm('jaw_width_mm'),
  openingMm: mm('opening_mm'),
  bodyHeightMm: mm('body_height_mm'),
  gaugeLengthMm: mm('gauge_length_mm'),
  flangeDiaMm: mm('flange_dia_mm'),
  maxRpm: integer('max_rpm'),
  taper: varchar('taper', { length: 60 }),
  notes: text('notes'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})
