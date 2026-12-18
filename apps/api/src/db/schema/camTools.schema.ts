// CAM tool library. It sits ON the tool master (`tools`, Master → Tools): a library entry adds the cutting geometry,
// the holder and the cutting data CAM needs to one tool the shop already has. Cost, stock, life and the crib stay in
// the tool master — nothing is duplicated here.
import { boolean, integer, jsonb, numeric, pgEnum, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core'
import { tools } from './master.schema'

export const camToolKindEnum = pgEnum('cam_tool_kind', [
  'END_MILL', 'DRILL', 'TAP', 'REAMER', 'CHAMFER_MILL', 'FACE_MILL', 'TURN_INSERT', 'GROOVE', 'THREAD',
  'T_SLOT_CUTTER', 'DOVETAIL_CUTTER',
])

/** Holders (milling chuck, collet chuck, shrink-fit, turret block…): what limits speed and reach */
export const camHolders = pgTable('cam_holders', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 150 }).notNull().unique(),
  holderType: varchar('holder_type', { length: 60 }),
  gaugeLengthMm: numeric('gauge_length_mm', { precision: 8, scale: 2 }),
  diameterMm: numeric('diameter_mm', { precision: 8, scale: 2 }),
  maxRpm: integer('max_rpm'),
  notes: text('notes'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

/** One row per tool of the tool master that CAM may use */
export const camToolSpecs = pgTable('cam_tool_specs', {
  id: uuid('id').primaryKey().defaultRandom(),
  toolId: uuid('tool_id').notNull().unique().references(() => tools.id),
  kind: camToolKindEnum('kind').notNull(),
  diameterMm: numeric('diameter_mm', { precision: 8, scale: 3 }),
  flutes: integer('flutes'),
  cornerRadiusMm: numeric('corner_radius_mm', { precision: 8, scale: 3 }),
  tipDiameterMm: numeric('tip_diameter_mm', { precision: 8, scale: 3 }),
  /** T-slot and dovetail cutters: neck (stem) diameter, height of the cutting head, length of the neck above the head, flank angle of a dovetail from the cutter axis */
  neckDiameterMm: numeric('neck_diameter_mm', { precision: 8, scale: 3 }),
  headThicknessMm: numeric('head_thickness_mm', { precision: 8, scale: 3 }),
  neckLengthMm: numeric('neck_length_mm', { precision: 8, scale: 2 }),
  flankAngleDeg: numeric('flank_angle_deg', { precision: 6, scale: 2 }),
  /** Length out of the holder */
  stickOutMm: numeric('stick_out_mm', { precision: 8, scale: 2 }),
  holderId: uuid('holder_id').references(() => camHolders.id),
  /** Cutting minutes the tool lasts, for the CAM tool-life warning (the tool master keeps its own life for costing) */
  lifeMinutes: integer('life_minutes'),
  /** Cutting minutes the tool has already cut (added when a program is released, reset by the user) */
  usedMinutes: numeric('used_minutes', { precision: 10, scale: 2 }).notNull().default('0'),
  usedResetAt: timestamp('used_reset_at'),
  toolNumber: integer('tool_number'),
  offsetNumber: integer('offset_number'),
  /** [{ group: 'P'|'M'|'K'|'N'|'S'|'H', vcMPerMin, feedPerToothMm?, feedPerRevMm? }] */
  cuttingData: jsonb('cutting_data').notNull().default([]),
  notes: text('notes'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})
