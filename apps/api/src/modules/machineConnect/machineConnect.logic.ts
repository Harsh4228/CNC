// Rules of the machine connection, kept free of the database so they can be tested: what a reading from the
// connector may contain, and which readings are worth storing (a change of state, program, part count or alarm —
// not every 5-second poll).
import crypto from 'crypto'
import { z } from 'zod'

export const MACHINE_STATES = ['RUNNING', 'IDLE', 'STOPPED', 'ALARM', 'OFFLINE'] as const
export type MachineState = (typeof MACHINE_STATES)[number]
export const SOURCES = ['FANUC', 'MTCONNECT', 'OPCUA', 'SIMULATOR'] as const

const int = (max: number) => z.number().int().min(0).max(max).nullable().optional()
export const readingZ = z.object({
  /** When the connector read the machine (its clock, ISO) */
  at: z.coerce.date(),
  state: z.enum(MACHINE_STATES),
  program: z.string().trim().max(60).nullable().optional(),
  partCount: int(2_000_000_000),
  spindleRpm: int(200_000),
  feedOverride: int(300),
  spindleLoad: int(1000),
  alarm: z.string().trim().max(500).nullable().optional(),
}).strict()
export type Reading = z.infer<typeof readingZ>

export const reportBodyZ = z.object({
  connectorVersion: z.string().trim().max(30).optional(),
  /** Oldest first; a connector that was offline sends what it buffered */
  readings: z.array(readingZ).min(1).max(500),
}).strict()

export const connectionBodyZ = z.object({
  source: z.enum(SOURCES),
  address: z.string().trim().max(200).nullable().optional(),
}).strict()

/** A new connector key: shown once; only its hash is stored */
export const newConnectorKey = () => {
  const key = `mc_${crypto.randomBytes(24).toString('base64url')}`
  return { key, hash: hashConnectorKey(key), hint: key.slice(-4) }
}
export const hashConnectorKey = (key: string) => crypto.createHash('sha256').update(key).digest('hex')
/** The key from "Authorization: Bearer mc_…" */
export const keyFromHeader = (header: string | undefined) => {
  const m = /^Bearer\s+(mc_[A-Za-z0-9_-]{20,64})$/.exec(header?.trim() ?? '')
  return m ? m[1] : null
}

/** A reading time the server accepts: not in the future (2 min clock slack), not older than a week */
export const acceptedTime = (at: Date, now = new Date()) => {
  const t = at.getTime()
  if (Number.isNaN(t)) return null
  if (t > now.getTime() + 2 * 60_000) return now
  if (now.getTime() - t > 7 * 86_400_000) return null
  return new Date(Math.min(t, now.getTime()))
}

export interface Snapshot { state: string | null; program: string | null; partCount: number | null; alarm: string | null }

/**
 * The readings that change something (state, program, part count, alarm) compared with the last stored one, in
 * time order — the history keeps transitions, the connection row keeps the latest values.
 */
export function changes(last: Snapshot | null, readings: Reading[], now = new Date()) {
  const out: Array<Reading & { at: Date }> = []
  let prev = last
  for (const r of [...readings].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const at = acceptedTime(r.at, now)
    if (!at) continue
    const snap: Snapshot = { state: r.state, program: r.program ?? null, partCount: r.partCount ?? null, alarm: r.alarm ?? null }
    const changed = !prev || prev.state !== snap.state || prev.program !== snap.program
      || (snap.partCount != null && prev.partCount !== snap.partCount) || prev.alarm !== snap.alarm
    if (changed) out.push({ ...r, at })
    prev = { ...snap, partCount: snap.partCount ?? prev?.partCount ?? null }
  }
  return out
}

/** Parts made between two part-counter readings (a reset to 0 / lower value starts counting again) */
export const partsBetween = (from: number | null, to: number | null) =>
  from == null || to == null ? 0 : to >= from ? to - from : to
