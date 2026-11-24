// Machine state periods (docs/machine-rules.md): what the machine reported through the SpindleIQ Connector
// (modules/machineConnect), as running / idle / alarm / off periods. One row per change of state, so the time in
// each state is the gap to the next row; the open row (endedAt null) is the machine's state right now. The rules —
// stops without a reason, alarm tickets, run time in OEE, PM by running hours — read these rows.
import { pgTable, uuid, varchar, timestamp, pgEnum, integer, boolean, index } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { machines } from './master.schema'
import { downtimeLogs } from './shopfloor.schema'
import { maintenanceTickets } from './maintenance.schema'

export const machineSignalStateEnum = pgEnum('machine_signal_state', ['RUNNING', 'IDLE', 'ALARM', 'OFF'])

export const machineStateLogs = pgTable('machine_state_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  machineId: uuid('machine_id').notNull().references(() => machines.id),
  state: machineSignalStateEnum('state').notNull(),
  startedAt: timestamp('started_at').notNull(),
  endedAt: timestamp('ended_at'),
  /** The controller's spindle flag while in this state (spindle-on time in OEE) */
  spindleOn: boolean('spindle_on').notNull().default(false),
  /** Alarm number / text from the controller (ALARM rows only) */
  alarmCode: varchar('alarm_code', { length: 50 }),
  alarmText: varchar('alarm_text', { length: 255 }),
  /** Part counter of the controller when the state began and when it ended (it only goes up, except a reset) */
  partCountStart: integer('part_count_start'),
  partCountEnd: integer('part_count_end'),
  /** Unexplained stop: the downtime row opened for it; the alarm ticket raised for it */
  downtimeLogId: uuid('downtime_log_id').references(() => downtimeLogs.id),
  maintenanceTicketId: uuid('maintenance_ticket_id').references(() => maintenanceTickets.id),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  // "What is the machine doing now?" — only the open row of each machine
  machineOpenIdx: index('machine_state_logs_machine_open_idx').on(t.machineId).where(sql`${t.endedAt} is null`),
  machineStartedIdx: index('machine_state_logs_machine_started_idx').on(t.machineId, t.startedAt),
  downtimeIdx: index('machine_state_logs_downtime_idx').on(t.downtimeLogId),
  ticketIdx: index('machine_state_logs_ticket_idx').on(t.maintenanceTicketId),
}))

export type MachineStateLog = typeof machineStateLogs.$inferSelect
export type MachineSignalState = typeof machineSignalStateEnum.enumValues[number]
