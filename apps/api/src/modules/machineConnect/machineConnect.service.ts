// Machine connection: a connector key per machine (made / replaced / switched off by engineering), the connector's
// reports (state, program, part count, alarms) stored as state changes, and the latest state for the screens.
import { and, desc, eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { recordSignal } from '@/modules/machineState/machineState.service'
import { fromReading } from '@/modules/machineState/rules'
import { machines, machineConnections, machineSignals } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { writeAudit } from '@/services/auditLog'
import { emitToRoom } from '@/sockets'
import { changes, hashConnectorKey, newConnectorKey, type Reading } from './machineConnect.logic'

const publicColumns = {
  id: machineConnections.id, machineId: machineConnections.machineId, source: machineConnections.source,
  address: machineConnections.address, keyHint: machineConnections.keyHint, isActive: machineConnections.isActive,
  lastSeenAt: machineConnections.lastSeenAt, lastState: machineConnections.lastState, lastProgram: machineConnections.lastProgram,
  lastPartCount: machineConnections.lastPartCount, lastSpindleRpm: machineConnections.lastSpindleRpm,
  lastAlarm: machineConnections.lastAlarm, connectorVersion: machineConnections.connectorVersion,
  createdAt: machineConnections.createdAt,
}

/** No report for this long = the connector (or the machine's network) is down */
export const STALE_MS = 2 * 60_000

const withLive = <T extends { lastSeenAt: Date | null; lastState: string | null; isActive: boolean }>(c: T) => ({
  ...c,
  /** What the screens show: the last reported state, or OFFLINE when the connector stopped reporting */
  liveState: !c.isActive ? 'OFF' : !c.lastSeenAt || Date.now() - c.lastSeenAt.getTime() > STALE_MS ? 'OFFLINE' : c.lastState ?? 'OFFLINE',
})

export async function getConnection(machineId: string) {
  const [c] = await db.select(publicColumns).from(machineConnections).where(eq(machineConnections.machineId, machineId)).limit(1)
  const history = c
    ? await db.select({ at: machineSignals.at, state: machineSignals.state, program: machineSignals.program, partCount: machineSignals.partCount, spindleRpm: machineSignals.spindleRpm, alarm: machineSignals.alarm })
      .from(machineSignals).where(eq(machineSignals.machineId, machineId)).orderBy(desc(machineSignals.at)).limit(50)
    : []
  return { connection: c ? withLive(c) : null, history }
}

/** Latest state of every connected machine (live board, machine list) */
export async function liveStates() {
  const rows = await db.select({ ...publicColumns, code: machines.code, name: machines.name })
    .from(machineConnections).innerJoin(machines, eq(machineConnections.machineId, machines.id))
  return rows.map(withLive)
}

/** Makes the machine's connection, or replaces its key (the old key stops working at once). The key is returned once. */
export async function issueKey(machineId: string, input: { source: string; address?: string | null }, userId: string) {
  const [m] = await db.select({ id: machines.id, code: machines.code }).from(machines).where(eq(machines.id, machineId)).limit(1)
  if (!m) throw new AppError('Machine not found', 404)
  const { key, hash, hint } = newConnectorKey()
  const result = await db.transaction(async (tx) => {
    const [existing] = await tx.select({ id: machineConnections.id }).from(machineConnections).where(eq(machineConnections.machineId, machineId)).limit(1)
    if (existing) {
      await tx.update(machineConnections).set({ source: input.source, address: input.address ?? null, keyHash: hash, keyHint: hint, isActive: true, updatedAt: new Date() })
        .where(eq(machineConnections.id, existing.id))
    } else {
      await tx.insert(machineConnections).values({ machineId, source: input.source, address: input.address ?? null, keyHash: hash, keyHint: hint, createdBy: userId })
    }
    await writeAudit(tx, { userId, action: existing ? 'MACHINE_CONNECTOR_KEY_REPLACED' : 'MACHINE_CONNECTOR_CREATED', entityType: 'machine', entityId: machineId, newValues: { source: input.source, address: input.address ?? null, keyHint: hint } })
    return { replaced: !!existing }
  })
  return { key, keyHint: hint, machineCode: m.code, ...result }
}

export async function setActive(machineId: string, isActive: boolean, userId: string) {
  const [c] = await db.update(machineConnections).set({ isActive, updatedAt: new Date() }).where(eq(machineConnections.machineId, machineId)).returning({ id: machineConnections.id })
  if (!c) throw new AppError('This machine has no connection yet', 404)
  await writeAudit(db, { userId, action: isActive ? 'MACHINE_CONNECTOR_ON' : 'MACHINE_CONNECTOR_OFF', entityType: 'machine', entityId: machineId })
}

/** The connection a connector key belongs to (in this company's database), or null */
export async function connectionForKey(key: string) {
  const [c] = await db.select({ id: machineConnections.id, machineId: machineConnections.machineId, isActive: machineConnections.isActive, code: machines.code, name: machines.name })
    .from(machineConnections).innerJoin(machines, eq(machineConnections.machineId, machines.id))
    .where(eq(machineConnections.keyHash, hashConnectorKey(key))).limit(1)
  return c && c.isActive ? c : null
}

/** A connector report: state changes into the history, the latest reading onto the connection, a live event */
export async function receiveReport(conn: { id: string; machineId: string }, readings: Reading[], connectorVersion?: string) {
  const result = await db.transaction(async (tx) => {
    const [cur] = await tx.select({ state: machineConnections.lastState, program: machineConnections.lastProgram, partCount: machineConnections.lastPartCount, alarm: machineConnections.lastAlarm })
      .from(machineConnections).where(eq(machineConnections.id, conn.id)).for('update').limit(1)
    const changed = changes(cur?.state ? cur : null, readings)
    if (changed.length) {
      await tx.insert(machineSignals).values(changed.map(r => ({
        machineId: conn.machineId, at: r.at, state: r.state, program: r.program ?? null, partCount: r.partCount ?? null,
        spindleRpm: r.spindleRpm ?? null, feedOverride: r.feedOverride ?? null, spindleLoad: r.spindleLoad ?? null, alarm: r.alarm ?? null,
      })))
    }
    const latest = [...readings].sort((a, b) => a.at.getTime() - b.at.getTime()).at(-1)!
    await tx.update(machineConnections).set({
      lastSeenAt: new Date(), lastState: latest.state, lastProgram: latest.program ?? null,
      lastPartCount: latest.partCount ?? cur?.partCount ?? null, lastSpindleRpm: latest.spindleRpm ?? null,
      lastAlarm: latest.alarm ?? null, connectorVersion: connectorVersion ?? null, updatedAt: new Date(),
    }).where(and(eq(machineConnections.id, conn.id)))
    const stateChanged = !cur?.state || cur.state !== latest.state
    if (stateChanged) emitToRoom('shopfloor', 'machine-status-changed', { machineId: conn.machineId, status: latest.state, source: 'connector' })
    return { stored: changed.length, changed }
  })
  // The same readings as running / idle / alarm periods for the rules (machineState); oldest first. A failure here
  // never loses the reading itself, which is already stored above.
  try {
    for (const r of result.changed) await recordSignal(conn.machineId, fromReading(r))
  } catch (err) {
    console.error('[machine-connect] state period not recorded:', err)
  }
  return { stored: result.stored }
}
