// Machine connection: the SpindleIQ Connector on a shop PC reads a machine's control (Fanuc FOCAS, MTConnect …)
// and reports its state, program, part count and alarms here — so running / idle / alarm and the parts made come
// from the machine itself, not only from the operator's taps (modules/machineConnect).
import { pgTable, uuid, varchar, timestamp, boolean, integer, text, index, uniqueIndex } from 'drizzle-orm/pg-core'
import { machines } from './master.schema'

/** One connection per machine: its connector key (only the hash is kept) and the latest reading */
export const machineConnections = pgTable('machine_connections', {
  id: uuid('id').primaryKey().defaultRandom(),
  machineId: uuid('machine_id').notNull().references(() => machines.id, { onDelete: 'cascade' }),
  /** FANUC (FOCAS) | MTCONNECT | OPCUA | SIMULATOR — what the connector reads */
  source: varchar('source', { length: 20 }).notNull(),
  /** The control's network address the connector uses (IP / host, port, MTConnect agent URL) — for reference */
  address: varchar('address', { length: 200 }),
  /** SHA-256 of the connector key (the key itself is shown once, when it is made) */
  keyHash: varchar('key_hash', { length: 64 }).notNull(),
  /** Last 4 characters of the key, to recognise it */
  keyHint: varchar('key_hint', { length: 8 }).notNull(),
  isActive: boolean('is_active').notNull().default(true),
  lastSeenAt: timestamp('last_seen_at'),
  /** RUNNING | IDLE | STOPPED | ALARM | OFFLINE */
  lastState: varchar('last_state', { length: 12 }),
  lastProgram: varchar('last_program', { length: 60 }),
  lastPartCount: integer('last_part_count'),
  lastSpindleRpm: integer('last_spindle_rpm'),
  lastAlarm: text('last_alarm'),
  connectorVersion: varchar('connector_version', { length: 30 }),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, (t) => ({
  machineUq: uniqueIndex('machine_connections_machine_uq').on(t.machineId),
  keyUq: uniqueIndex('machine_connections_key_uq').on(t.keyHash),
}))

/** What the machine reported: one row per change of state, program, part count or alarm (not every poll) */
export const machineSignals = pgTable('machine_signals', {
  id: uuid('id').primaryKey().defaultRandom(),
  machineId: uuid('machine_id').notNull().references(() => machines.id, { onDelete: 'cascade' }),
  /** When the machine was in this state (the connector's reading time) */
  at: timestamp('at').notNull(),
  state: varchar('state', { length: 12 }).notNull(),
  program: varchar('program', { length: 60 }),
  partCount: integer('part_count'),
  spindleRpm: integer('spindle_rpm'),
  feedOverride: integer('feed_override'),
  spindleLoad: integer('spindle_load'),
  alarm: text('alarm'),
  receivedAt: timestamp('received_at').notNull().defaultNow(),
}, (t) => ({
  machineAtIdx: index('machine_signals_machine_at_idx').on(t.machineId, t.at),
}))
