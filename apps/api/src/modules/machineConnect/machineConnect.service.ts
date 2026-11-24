// Machine connection, the database side (docs/machine-connection.md). The connector next to a machine reports its
// state; this file keeps machine_state_logs (one row per change), and — from the sweep in signalSweep.ts — turns a
// stop nobody explained into downtime "Reason not given" (the operator is asked on the tablet) and a long alarm
// into a breakdown ticket. The rules themselves are in machineSignals.ts (pure, unit-tested).
import crypto from 'crypto'
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  machines, machineStateLogs, downtimeLogs, maintenanceTickets, systemConfigs, jobCards, lotTasks, pieceOperations,
  employees, shifts, type MachineSignalState,
} from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import { emitToRoom } from '@/sockets'
import { createNotification } from '@/modules/notifications/notify'
import { upsertConfig } from '@/modules/admin/admin.helpers'
import { writeAudit } from '@/services/auditLog'
import type { Db } from '@/modules/engineering/drawingLinks'
import {
  isNewState, needsStopReason, needsAlarmTicket, alarmTicketText, partsCounted, compareCounts, minutesInWindow,
  DEFAULT_CONNECTION_SETTINGS, type ConnectionSettings, type SignalReport, type StateSpan,
} from './machineSignals'

// ── Connector keys ───────────────────────────────────────────────────────────
// A key is "mc_" + 32 random bytes; only its SHA-256 is stored (a stolen database does not give working keys) and it
// is shown once. SHA-256, not bcrypt: the key is long and random (no guessing), and it is checked on every report.

const KEY_PREFIX = 'mc_'
export const hashConnectorKey = (key: string) => crypto.createHash('sha256').update(key).digest('hex')
export const newConnectorKey = () => `${KEY_PREFIX}${crypto.randomBytes(32).toString('base64url')}`

/** Gives the machine a new connector key (the old one stops working at once) or removes it. */
export const setConnectorKey = async (machineId: string, on: boolean, userId: string | undefined) => {
  const key = on ? newConnectorKey() : null
  return db.transaction(async (tx) => {
    const [m] = await tx.update(machines).set({ connectorKeyHash: key ? hashConnectorKey(key) : null })
      .where(eq(machines.id, machineId)).returning({ id: machines.id, code: machines.code })
    if (!m) throw new AppError('Machine not found', 404)
    await writeAudit(tx, {
      userId, action: key ? 'MACHINE_CONNECTOR_KEY_SET' : 'MACHINE_CONNECTOR_KEY_REMOVED', entityType: 'machine', entityId: m.id,
      newValues: { machine: m.code },
    })
    return { key, machineCode: m.code }
  })
}

/** The active machine a connector key belongs to, or a 401 that says nothing about which part was wrong. */
export const machineForKey = async (machineCode: string, key: string) => {
  const [m] = await db.select({ id: machines.id, code: machines.code, isActive: machines.isActive, keyHash: machines.connectorKeyHash })
    .from(machines).where(eq(machines.code, machineCode)).limit(1)
  const given = Buffer.from(hashConnectorKey(key), 'hex')
  const stored = m?.keyHash ? Buffer.from(m.keyHash, 'hex') : null
  // Constant-time compare, so the time taken does not tell how much of a key was right
  const ok = !!stored && stored.length === given.length && crypto.timingSafeEqual(stored, given)
  if (!m || !m.isActive || !ok) throw new AppError('Machine code or connector key is wrong', 401, 'CONNECTOR_KEY')
  return { id: m.id, code: m.code }
}

// ── Settings (Admin → Settings → Machine connection) ────────────────────────

const SETTINGS_KEY = 'machine_connection.settings'

export const getConnectionSettings = async (tx: Db = db): Promise<ConnectionSettings> => {
  const [row] = await tx.select({ v: systemConfigs.configValue }).from(systemConfigs).where(eq(systemConfigs.configKey, SETTINGS_KEY)).limit(1)
  if (!row?.v) return DEFAULT_CONNECTION_SETTINGS
  try {
    const stored = JSON.parse(row.v) as Partial<ConnectionSettings>
    return { ...DEFAULT_CONNECTION_SETTINGS, ...stored }
  } catch { return DEFAULT_CONNECTION_SETTINGS }
}

export const saveConnectionSettings = async (s: ConnectionSettings, userId?: string) => {
  const before = await getConnectionSettings()
  await upsertConfig(SETTINGS_KEY, JSON.stringify(s), 'SHOPFLOOR', userId)
  await writeAudit(db, { userId, action: 'MACHINE_CONNECTION_SETTINGS', entityType: 'system_config', entityId: null, oldValues: { ...before }, newValues: { ...s } })
  return getConnectionSettings()
}

// ── Reports from the connector ───────────────────────────────────────────────

const openStateOf = async (tx: Db, machineId: string) => {
  const [open] = await tx.select().from(machineStateLogs)
    .where(and(eq(machineStateLogs.machineId, machineId), isNull(machineStateLogs.endedAt)))
    .orderBy(desc(machineStateLogs.startedAt)).limit(1)
  return open ?? null
}

/** Live screens: the machine's own state changed (the Live Board and tablets refresh what they show) */
const announceState = (machineId: string, state: MachineSignalState) => {
  for (const room of ['shopfloor', 'dashboard', 'production']) emitToRoom(room, 'machine-signal', { machineId, state })
}

/**
 * Stores one report. A heartbeat (nothing changed) only updates the part counter and "last heard"; a change closes
 * the open row and opens the new one. Running again closes the automatic downtime of the stop that just ended.
 * The machine row is locked, so two reports of the same machine never open two rows at once.
 */
export const recordSignal = async (machineId: string, r: SignalReport) => {
  const result = await db.transaction(async (tx) => {
    await tx.select({ id: machines.id }).from(machines).where(eq(machines.id, machineId)).for('update')
    const open = await openStateOf(tx, machineId)
    if (open && r.at.getTime() < open.startedAt.getTime()) {
      return { changed: false, ignored: 'older than the state already recorded' as const, state: open.state }
    }
    await tx.update(machines).set({ lastSignalAt: new Date() }).where(eq(machines.id, machineId))
    if (!isNewState(open, r)) {
      if (open && r.partCount !== null) await tx.update(machineStateLogs).set({ partCountEnd: r.partCount }).where(eq(machineStateLogs.id, open.id))
      return { changed: false, state: r.state }
    }
    if (open) {
      await tx.update(machineStateLogs).set({ endedAt: r.at, ...(r.partCount !== null ? { partCountEnd: r.partCount } : {}) })
        .where(eq(machineStateLogs.id, open.id))
      // The stop is over: its "Reason not given" downtime ends here (a reason given meanwhile keeps its own row)
      if (open.downtimeLogId && r.state === 'RUNNING') await closeDowntimeAt(tx, open.downtimeLogId, r.at)
    }
    await tx.insert(machineStateLogs).values({
      machineId, state: r.state, startedAt: r.at, spindleOn: r.spindleOn,
      alarmCode: r.state === 'ALARM' ? r.alarmCode : null, alarmText: r.state === 'ALARM' ? r.alarmText : null,
      partCountStart: r.partCount, partCountEnd: r.partCount,
      // An alarm that changes code stays the same stop: keep its downtime and ticket so neither is raised twice
      ...(open && r.state !== 'RUNNING' && open.state !== 'RUNNING' && open.state !== 'OFF'
        ? { downtimeLogId: open.downtimeLogId, maintenanceTicketId: open.maintenanceTicketId } : {}),
    })
    return { changed: true, state: r.state }
  })
  if (result.changed) announceState(machineId, result.state)
  return result
}

const closeDowntimeAt = async (tx: Db, downtimeLogId: string, at: Date) => {
  const [d] = await tx.select({ startTime: downtimeLogs.startTime, endTime: downtimeLogs.endTime }).from(downtimeLogs)
    .where(eq(downtimeLogs.id, downtimeLogId)).limit(1)
  if (!d || d.endTime) return
  const end = at.getTime() < d.startTime.getTime() ? d.startTime : at
  await tx.update(downtimeLogs).set({ endTime: end, durationMin: ((end.getTime() - d.startTime.getTime()) / 60000).toFixed(2) })
    .where(eq(downtimeLogs.id, downtimeLogId))
}

// ── The sweep: stops without a reason, long alarms ───────────────────────────

/** The job and operator on a machine at a moment: the task running there, else the last one worked there. */
const workOnMachine = async (tx: Db, machineId: string) => {
  const [task] = await tx.select({ jobCardId: lotTasks.jobCardId, operatorId: lotTasks.operatorId })
    .from(lotTasks)
    .where(and(eq(lotTasks.machineId, machineId), inArray(lotTasks.status, ['IN_PROGRESS', 'PAUSED'])))
    .orderBy(desc(lotTasks.updatedAt)).limit(1)
  return task ?? null
}

/**
 * A shift for a stop: the operator's own, else the shift running at that moment, else any active one. Shift times
 * are the plant's wall clock, so "now" is read in the server's local time (as the OEE report does) — not in the
 * database session, which runs in UTC.
 */
const shiftForStop = async (tx: Db, operatorId: string | null, at: Date) => {
  if (operatorId) {
    const [e] = await tx.select({ shiftId: employees.shiftId }).from(employees).where(eq(employees.id, operatorId)).limit(1)
    if (e?.shiftId) return e.shiftId
  }
  const list = await tx.select({ id: shifts.id, start: shifts.startTime, end: shifts.endTime }).from(shifts)
    .where(eq(shifts.isActive, true)).orderBy(asc(shifts.startTime))
  return (list.find(s => inShift(at, s.start, s.end)) ?? list[0])?.id ?? null
}

/** 'HH:MM[:SS]' window contains the local time of `at` (a night shift wraps past midnight) */
export const inShift = (at: Date, start: string, end: string) => {
  const now = at.getHours() * 60 + at.getMinutes()
  const [sh, sm] = start.split(':').map(Number)
  const [eh, em] = end.split(':').map(Number)
  const a = sh * 60 + sm
  const b = eh * 60 + em
  return a <= b ? now >= a && now < b : now >= a || now < b
}

/** When an unexplained stop starts: not before the end of a reason someone gave earlier in the same stop. */
const unexplainedFrom = async (tx: Db, machineId: string, stoppedAt: Date) => {
  const [last] = await tx.select({ endTime: downtimeLogs.endTime }).from(downtimeLogs)
    .where(and(eq(downtimeLogs.machineId, machineId), gte(downtimeLogs.endTime, stoppedAt)))
    .orderBy(desc(downtimeLogs.endTime)).limit(1)
  return last?.endTime && last.endTime > stoppedAt ? last.endTime : stoppedAt
}

/** A downtime already open on the machine (an operator paused with a reason): the stop is explained. */
const explainedDowntime = async (tx: Db, machineId: string) => {
  const [d] = await tx.select({ id: downtimeLogs.id }).from(downtimeLogs)
    .where(and(eq(downtimeLogs.machineId, machineId), isNull(downtimeLogs.endTime))).limit(1)
  return d ?? null
}

export interface SweepResult { downtimesOpened: number; ticketsRaised: number }

/**
 * One pass over the company's machines that are stopped right now (open IDLE / ALARM rows): a stop past the limit
 * with no reason gets downtime "Reason not given" (the tablet asks the operator); an alarm past its limit gets a
 * breakdown ticket. Each machine in its own transaction with its row locked, so a report arriving meanwhile and the
 * next sweep never act twice.
 */
export const sweepStops = async (now = new Date()): Promise<SweepResult> => {
  const settings = await getConnectionSettings()
  const out: SweepResult = { downtimesOpened: 0, ticketsRaised: 0 }
  const stopped = await db.select({ id: machineStateLogs.id, machineId: machineStateLogs.machineId })
    .from(machineStateLogs)
    .where(and(isNull(machineStateLogs.endedAt), inArray(machineStateLogs.state, ['IDLE', 'ALARM']),
      or(isNull(machineStateLogs.downtimeLogId), and(eq(machineStateLogs.state, 'ALARM'), isNull(machineStateLogs.maintenanceTicketId)))))
  const announce: { machineId: string; downtimeId?: string; ticketId?: string; code: string; alarm?: string }[] = []

  for (const s of stopped) {
    const done = await db.transaction(async (tx) => {
      await tx.select({ id: machines.id }).from(machines).where(eq(machines.id, s.machineId)).for('update')
      const [row] = await tx.select().from(machineStateLogs).where(eq(machineStateLogs.id, s.id)).limit(1)
      if (!row || row.endedAt) return null
      const [m] = await tx.select({ code: machines.code, isActive: machines.isActive }).from(machines).where(eq(machines.id, s.machineId)).limit(1)
      if (!m?.isActive) return null
      const step: { machineId: string; downtimeId?: string; ticketId?: string; code: string; alarm?: string } = { machineId: s.machineId, code: m.code }

      let downtimeId = row.downtimeLogId
      // A stop with a reason already open (the operator paused the task) is explained; once that reason ends while the
      // machine stays stopped, the rest of the stop is unexplained from that moment on
      const from = await unexplainedFrom(tx, s.machineId, row.startedAt)
      if (!downtimeId && needsStopReason({ state: row.state, startedAt: from }, now, settings) && !(await explainedDowntime(tx, s.machineId))) {
        const work = await workOnMachine(tx, s.machineId)
        const shiftId = await shiftForStop(tx, work?.operatorId ?? null, from)
        if (shiftId) {
          const [d] = await tx.insert(downtimeLogs).values({
            machineId: s.machineId, jobCardId: work?.jobCardId ?? null, operatorId: work?.operatorId ?? null, shiftId,
            startTime: from, reasonCategory: 'NOT_GIVEN',
            description: 'The machine stopped and no reason was given — recorded from the machine connection',
          }).returning({ id: downtimeLogs.id })
          downtimeId = d.id
          await tx.update(machineStateLogs).set({ downtimeLogId: d.id }).where(eq(machineStateLogs.id, row.id))
          step.downtimeId = d.id
        }
      }

      if (!row.maintenanceTicketId && needsAlarmTicket(row, now, settings)) {
        // One open alarm ticket per machine: a second alarm while the first is still being worked adds nothing
        const [openTicket] = await tx.select({ id: maintenanceTickets.id }).from(maintenanceTickets)
          .where(and(eq(maintenanceTickets.machineId, s.machineId), eq(maintenanceTickets.ticketType, 'BREAKDOWN'),
            inArray(maintenanceTickets.status, ['OPEN', 'IN_PROGRESS', 'ON_HOLD']))).limit(1)
        const minutes = (now.getTime() - row.startedAt.getTime()) / 60000
        const ticketId = openTicket?.id ?? (await tx.insert(maintenanceTickets).values({
          ticketNo: await generateNumber('MAINTENANCE', tx),
          machineId: s.machineId, ticketType: 'BREAKDOWN', priority: 'HIGH', status: 'OPEN',
          description: alarmTicketText(m.code, row.alarmCode, row.alarmText, minutes),
          downtimeLogId: downtimeId,
        }).returning({ id: maintenanceTickets.id }))[0].id
        await tx.update(machineStateLogs).set({ maintenanceTicketId: ticketId }).where(eq(machineStateLogs.id, row.id))
        if (downtimeId) await tx.update(downtimeLogs).set({ maintenanceTicketId: ticketId }).where(eq(downtimeLogs.id, downtimeId))
        await tx.update(machines).set({ currentStatus: 'BREAKDOWN' }).where(eq(machines.id, s.machineId))
        if (!openTicket) { step.ticketId = ticketId; step.alarm = [row.alarmCode, row.alarmText].filter(Boolean).join(' — ') }
      }
      return step.downtimeId || step.ticketId ? step : null
    })
    if (done) announce.push(done)
  }

  // After the commits: live updates and the maintenance notification
  for (const a of announce) {
    if (a.downtimeId) {
      out.downtimesOpened++
      emitToRoom('shopfloor', 'stop-reason-needed', { machineId: a.machineId, downtimeId: a.downtimeId })
    }
    if (a.ticketId) {
      out.ticketsRaised++
      emitToRoom('maintenance', 'breakdown-reported', { machineId: a.machineId, ticketId: a.ticketId })
      emitToRoom('dashboard', 'breakdown-reported', { machineId: a.machineId })
      emitToRoom('shopfloor', 'machine-status-changed', { machineId: a.machineId, status: 'BREAKDOWN' })
      await createNotification(null, 'BREAKDOWN', 'Machine alarm', `${a.code} has been in alarm too long${a.alarm ? ` (${a.alarm})` : ''} — breakdown ticket raised`)
    }
  }
  return out
}

// ── The operator gives the reason ────────────────────────────────────────────

/** Stops on a machine still waiting for a reason (newest first). */
export const stopsNeedingReason = async (machineId: string) =>
  db.select({
    id: downtimeLogs.id, startTime: downtimeLogs.startTime, endTime: downtimeLogs.endTime,
    alarmCode: machineStateLogs.alarmCode, alarmText: machineStateLogs.alarmText, state: machineStateLogs.state,
  })
    .from(downtimeLogs)
    .leftJoin(machineStateLogs, eq(machineStateLogs.downtimeLogId, downtimeLogs.id))
    .where(and(eq(downtimeLogs.machineId, machineId), eq(downtimeLogs.reasonCategory, 'NOT_GIVEN')))
    .orderBy(desc(downtimeLogs.startTime)).limit(10)
    .then(rows => {
      // An alarm that changed code is several state rows on one downtime: show it once
      const seen = new Set<string>()
      return rows.filter(r => !seen.has(r.id) && seen.add(r.id))
    })

/**
 * The reason for a stop the machine reported. Only a stop still marked "Reason not given" can be answered, and an
 * operator only on a machine they work on (a supervisor on any). BREAKDOWN raises a ticket like a manual breakdown,
 * unless the alarm already raised one.
 */
export const giveStopReason = async (
  downtimeId: string, input: { reason: typeof downtimeLogs.$inferSelect['reasonCategory']; notes?: string | null },
  actor: { operatorId: string; enforceOwner: boolean },
) => {
  if (input.reason === 'NOT_GIVEN') throw new AppError('Pick the reason the machine stopped', 422)
  const result = await db.transaction(async (tx) => {
    const [d] = await tx.select().from(downtimeLogs).where(eq(downtimeLogs.id, downtimeId)).for('update').limit(1)
    if (!d) throw new AppError('Stop not found', 404)
    if (d.reasonCategory !== 'NOT_GIVEN') throw new AppError('A reason was already given for this stop', 409)
    if (actor.enforceOwner && d.operatorId && d.operatorId !== actor.operatorId) {
      const mine = await workOnMachine(tx, d.machineId)
      if (mine?.operatorId !== actor.operatorId) throw new AppError('This stop belongs to another operator', 403)
    }
    let ticketId = d.maintenanceTicketId
    // One open breakdown ticket per machine (as the alarm sweep keeps it): link to the one already open
    if (input.reason === 'BREAKDOWN' && !ticketId) {
      const [open] = await tx.select({ id: maintenanceTickets.id }).from(maintenanceTickets)
        .where(and(eq(maintenanceTickets.machineId, d.machineId), eq(maintenanceTickets.ticketType, 'BREAKDOWN'),
          inArray(maintenanceTickets.status, ['OPEN', 'IN_PROGRESS', 'ON_HOLD'])))
        .orderBy(asc(maintenanceTickets.reportedAt)).limit(1)
      if (open) ticketId = open.id
    }
    if (input.reason === 'BREAKDOWN' && !ticketId) {
      const [m] = await tx.select({ code: machines.code }).from(machines).where(eq(machines.id, d.machineId)).limit(1)
      ;[{ id: ticketId }] = await tx.insert(maintenanceTickets).values({
        ticketNo: await generateNumber('MAINTENANCE', tx),
        machineId: d.machineId, ticketType: 'BREAKDOWN', reportedBy: actor.operatorId, priority: 'HIGH', status: 'OPEN',
        description: `Breakdown on ${m?.code ?? 'machine'} reported by the operator for a stop the machine recorded${input.notes ? `: ${input.notes}` : ''}`,
        downtimeLogId: d.id,
      }).returning({ id: maintenanceTickets.id })
      await tx.update(machines).set({ currentStatus: 'BREAKDOWN' }).where(eq(machines.id, d.machineId))
    }
    await tx.update(downtimeLogs).set({
      reasonCategory: input.reason,
      description: input.notes?.trim() || d.description,
      operatorId: d.operatorId ?? actor.operatorId,
      maintenanceTicketId: ticketId,
    }).where(eq(downtimeLogs.id, d.id))
    return { machineId: d.machineId, ticketId: ticketId !== d.maintenanceTicketId ? ticketId : null }
  })
  emitToRoom('shopfloor', 'stop-reason-given', { machineId: result.machineId, downtimeId })
  emitToRoom('dashboard', 'machine-status-changed', { machineId: result.machineId })
  if (result.ticketId) {
    emitToRoom('maintenance', 'breakdown-reported', { machineId: result.machineId, ticketId: result.ticketId })
    await createNotification(null, 'BREAKDOWN', 'Machine breakdown', 'Breakdown reported by the operator for a machine stop')
  }
  return result
}

// ── Reading the signals: per machine, OEE, part count check ─────────────────

/** State rows of the machines that overlap [from, to] (time-ordered). */
export const statesInWindow = async (machineIds: string[], from: Date, to: Date) =>
  machineIds.length
    ? db.select({
      machineId: machineStateLogs.machineId, state: machineStateLogs.state, startedAt: machineStateLogs.startedAt,
      endedAt: machineStateLogs.endedAt, spindleOn: machineStateLogs.spindleOn,
      partCountStart: machineStateLogs.partCountStart, partCountEnd: machineStateLogs.partCountEnd,
    })
      .from(machineStateLogs)
      .where(and(inArray(machineStateLogs.machineId, machineIds), lte(machineStateLogs.startedAt, to),
        or(isNull(machineStateLogs.endedAt), gte(machineStateLogs.endedAt, from))))
      .orderBy(asc(machineStateLogs.machineId), asc(machineStateLogs.startedAt))
    : Promise.resolve([])

/** What a machine is doing now by its own report, for the machine page and the Live Board. */
export const connectionStatus = async (machineIds: string[], now = new Date()) => {
  if (!machineIds.length) return new Map<string, ConnectionStatus>()
  const settings = await getConnectionSettings()
  const [rows, opens] = await Promise.all([
    db.select({ id: machines.id, hasKey: sql<boolean>`${machines.connectorKeyHash} is not null`, lastSignalAt: machines.lastSignalAt })
      .from(machines).where(inArray(machines.id, machineIds)),
    db.select().from(machineStateLogs).where(and(inArray(machineStateLogs.machineId, machineIds), isNull(machineStateLogs.endedAt))),
  ])
  const openBy = new Map(opens.map(o => [o.machineId, o]))
  return new Map(rows.map((m): [string, ConnectionStatus] => {
    const o = openBy.get(m.id)
    const reporting = !!m.lastSignalAt && now.getTime() - m.lastSignalAt.getTime() < settings.offlineAfterMin * 60_000
    return [m.id, {
      connected: m.hasKey,
      reporting,
      lastSignalAt: m.lastSignalAt?.toISOString() ?? null,
      state: o?.state ?? null,
      since: o?.startedAt.toISOString() ?? null,
      spindleOn: o?.spindleOn ?? false,
      alarmCode: o?.alarmCode ?? null,
      alarmText: o?.alarmText ?? null,
      partCount: o?.partCountEnd ?? null,
      waitingForReason: !!o?.downtimeLogId,
    }]
  }))
}

export interface ConnectionStatus {
  /** A connector key is set */
  connected: boolean
  /** Heard from within the "not reporting" limit */
  reporting: boolean
  lastSignalAt: string | null
  state: MachineSignalState | null
  since: string | null
  spindleOn: boolean
  alarmCode: string | null
  alarmText: string | null
  partCount: number | null
  waitingForReason: boolean
}

/** Minutes per state of each machine in a window — OEE uses running / spindle minutes when the machine reported. */
export const machineMinutes = async (machineIds: string[], from: Date, to: Date, now = new Date()) => {
  const rows = await statesInWindow(machineIds, from, to)
  const by = new Map<string, StateSpan[]>()
  for (const r of rows) by.set(r.machineId, [...(by.get(r.machineId) ?? []), r])
  return new Map([...by.entries()].map(([id, spans]) => [id, minutesInWindow(spans, from, to, now)]))
}

/**
 * Pieces the machine counted vs pieces recorded on the tablet (good + rejected) on one machine in a window,
 * per job. The machine count comes from its counter readings; the tablet count from the pieces finished there.
 */
export const partCountCheck = async (machineId: string, from: Date, to: Date) => {
  const states = await statesInWindow([machineId], from, to)
  const readings = states.flatMap(s => [s.partCountStart, s.partCountEnd]).filter((n): n is number => n !== null)
  const machineCount = readings.length ? partsCounted(readings) : null

  const tablet = await db.select({
    jobCardId: jobCards.id, jcNo: jobCards.jcNo,
    pieces: sql<number>`count(*)::int`,
  })
    .from(pieceOperations)
    .innerJoin(jobCards, eq(pieceOperations.jobCardId, jobCards.id))
    .where(and(eq(pieceOperations.machineId, machineId), inArray(pieceOperations.status, ['OK', 'REJECTED']),
      gte(pieceOperations.completedAt, from), lte(pieceOperations.completedAt, to)))
    .groupBy(jobCards.id, jobCards.jcNo)
  const tabletCount = tablet.reduce((s, t) => s + Number(t.pieces), 0)
  return {
    from: from.toISOString(), to: to.toISOString(),
    machineCount, tabletCount,
    ...compareCounts(machineCount, tabletCount),
    jobs: tablet.map(t => ({ jobCardId: t.jobCardId, jcNo: t.jcNo, tabletPieces: Number(t.pieces) })),
  }
}

/** The state history of one machine (newest first), for the machine page. */
export const stateHistory = async (machineId: string, from: Date, to: Date) =>
  db.select({
    id: machineStateLogs.id, state: machineStateLogs.state, startedAt: machineStateLogs.startedAt, endedAt: machineStateLogs.endedAt,
    spindleOn: machineStateLogs.spindleOn, alarmCode: machineStateLogs.alarmCode, alarmText: machineStateLogs.alarmText,
    partCountStart: machineStateLogs.partCountStart, partCountEnd: machineStateLogs.partCountEnd,
    downtimeLogId: machineStateLogs.downtimeLogId, maintenanceTicketId: machineStateLogs.maintenanceTicketId,
    downtimeReason: downtimeLogs.reasonCategory, ticketNo: maintenanceTickets.ticketNo,
  })
    .from(machineStateLogs)
    .leftJoin(downtimeLogs, eq(machineStateLogs.downtimeLogId, downtimeLogs.id))
    .leftJoin(maintenanceTickets, eq(machineStateLogs.maintenanceTicketId, maintenanceTickets.id))
    .where(and(eq(machineStateLogs.machineId, machineId), lte(machineStateLogs.startedAt, to),
      or(isNull(machineStateLogs.endedAt), gte(machineStateLogs.endedAt, from))))
    .orderBy(desc(machineStateLogs.startedAt)).limit(500)
