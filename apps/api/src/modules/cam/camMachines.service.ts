import { asc, eq, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { camMachines, machineTypes } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { writeAudit } from '@/services/auditLog'
import { getMachineTypeRates } from '@/modules/master/machineRates'
import { readCodeTime } from './codeTime'
import { checkProgram, programCost, type MachineSpec, type WorkZeroAt } from './machineCheck'
import { buildReleased, prepareKinematics, releaseBlockers, type ReleasePoint, type StoredKinematics } from './kinematics'
import { insertProbing, ProbingError, type ProbeTemplate } from './probing'
import { generateRoutine, insertRoutine, RoutineError, type RoutineInput } from './probeRoutine'
import { PROBE_NOT_FOUND, PROBE_WORDS, sourceById } from './reference'

type Row = typeof camMachines.$inferSelect
const NUMS = ['travelX', 'travelY', 'travelZ', 'toolChangeSec'] as const
const toText = (v: unknown) => (v === null || v === undefined ? v : String(v))

export const specOf = (r: Row): MachineSpec => ({
  name: r.name, travelX: Number(r.travelX), travelY: Number(r.travelY), travelZ: Number(r.travelZ), coordSign: r.coordSign,
  maxRpm: r.maxRpm, maxFeed: r.maxFeed, rapidRate: r.rapidRate, toolChangeSec: Number(r.toolChangeSec), toolPockets: r.toolPockets, rotary: r.rotary,
})

export async function listMachines(q: { includeInactive?: boolean }) {
  const rows = await db.select().from(camMachines).orderBy(asc(camMachines.name)).limit(500)
  return q.includeInactive ? rows : rows.filter(r => r.isActive)
}

async function assertNameFree(name: string, exceptId?: string) {
  const [dup] = await db.select({ id: camMachines.id }).from(camMachines).where(sql`lower(${camMachines.name}) = lower(${name})`)
  if (dup && dup.id !== exceptId) throw new AppError('A machine with this name already exists. Use another name.', 409)
}

async function assertType(code: unknown) {
  if (typeof code !== 'string' || !code) return
  const [t] = await db.select({ code: machineTypes.code }).from(machineTypes).where(eq(machineTypes.code, code))
  if (!t) throw new AppError('That machine type is not in your machine types. Choose one from the list, or leave it empty.', 400)
}

const values = (b: Record<string, unknown>, before: StoredKinematics | null = null, userId = '') => {
  const out: Record<string, unknown> = { ...b }
  if ('kinematics' in out) out.kinematics = prepareKinematics(out.kinematics as never, before, userId)
  for (const k of NUMS) if (k in out) out[k] = toText(out[k])
  return out
}

export async function createMachine(body: Record<string, unknown>, userId: string) {
  await assertNameFree(String(body.name))
  await assertType(body.machineType)
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(camMachines).values(values(body) as never).returning()
    await writeAudit(tx, { userId, action: 'CREATE', entityType: 'cam_machine', entityId: row.id, newValues: { name: row.name, control: row.control } })
    return row
  })
}

export async function updateMachine(id: string, body: Record<string, unknown>, userId: string) {
  const [before] = await db.select().from(camMachines).where(eq(camMachines.id, id))
  if (!before) throw new AppError('That machine was not found. Reload the list.', 404)
  if (typeof body.name === 'string' && body.name.toLowerCase() !== before.name.toLowerCase()) await assertNameFree(body.name, id)
  await assertType(body.machineType)
  return db.transaction(async (tx) => {
    const [row] = await tx.update(camMachines).set({ ...values(body, before.kinematics as StoredKinematics | null, userId), updatedAt: new Date() } as never).where(eq(camMachines.id, id)).returning()
    await writeAudit(tx, { userId, action: body.isActive === false ? 'DEACTIVATE' : 'UPDATE', entityType: 'cam_machine', entityId: id, oldValues: before as never, newValues: row as never })
    return row
  })
}

/** The hour rate quotes use for the machine's type, or null with the reason */
async function rateOf(r: Row): Promise<{ rate: number | null; why?: string }> {
  if (!r.machineType) return { rate: null }
  const type = (await getMachineTypeRates()).find(t => t.machineType === r.machineType)
  if (!type) return { rate: null, why: `${r.name}'s machine type is no longer in your machine types, so no cost is shown. Choose another on the machine.` }
  if (!type.rate) return { rate: null, why: `No hour rate is set for the machine type "${type.name}", so no cost is shown. Set it under Machine rates (machine costs and Finance, Shop costs).` }
  return { rate: type.rate }
}

/** Checks every program against the machine and prices its time: for internal screens only (the routes are staff only) */
export async function reviewPrograms(id: string, body: { programs: { label: string; code: string; safeZ?: number }[]; zero?: WorkZeroAt }) {
  const [row] = await db.select().from(camMachines).where(eq(camMachines.id, id))
  if (!row) throw new AppError('That machine was not found. Reload the list.', 404)
  const m = specOf(row)
  const { rate, why } = await rateOf(row)
  const programs = body.programs.map((p) => {
    const check = checkProgram(p.code, m, body.zero ?? null)
    const t = readCodeTime(p.code, p.safeZ ?? 50, { maxFeed: m.maxFeed, rapidRate: m.rapidRate, toolChangeSec: m.toolChangeSec })
    const cost = programCost(t, m.name, rate, why)
    return { label: p.label, check, time: { ...t, perTool: undefined }, cost, timeUnread: t.unread }
  })
  const total = programs.reduce((s, p) => s + p.time.totalMin, 0)
  return {
    machine: { id: row.id, name: row.name, control: row.control },
    programs,
    totalMin: Math.round(total * 1000) / 1000,
    totalCost: rate ? Math.round(total * (rate / 60) * 100) / 100 : null,
    ok: programs.every(p => p.check.ok),
  }
}

export function probe(body: { code: string; control: string; templates: ProbeTemplate[] }) {
  try { return insertProbing(body.code, body.templates, body.control) } catch (e) {
    if (e instanceof ProbingError) throw new AppError(e.message, 400)
    throw e
  }
}

/** A probing routine written by us (Fanuc, Haas); with `code` it is also put into the program */
export function probeRoutine(body: RoutineInput & { code?: string }) {
  try {
    const { code, ...input } = body
    const r = generateRoutine(input)
    return { ...r, ...(code ? { code: insertRoutine(code, r.lines, input.control) } : {}) }
  } catch (e) {
    if (e instanceof RoutineError) throw new AppError(e.message, 400)
    throw e
  }
}

/** The probing words we write, each with its source and confidence, and the controls we write nothing for */
export function probeWords() {
  const ids = [...new Set(PROBE_WORDS.map(w => w.source))]
  return { words: PROBE_WORDS, notFound: PROBE_NOT_FOUND, sources: ids.map(id => sourceById(id)).filter(Boolean) }
}

/** A multi-axis path as a machine program. Refused, with plain reasons, unless the machine's kinematics and TCP word are typed and confirmed. */
export async function releaseMultiAxis(id: string, body: { label: string; feed: number; points: ReleasePoint[] }) {
  const [row] = await db.select().from(camMachines).where(eq(camMachines.id, id))
  if (!row) throw new AppError('That machine was not found. Reload the list.', 404)
  const r = buildReleased(row.kinematics as StoredKinematics | null, body)
  if ('blocked' in r) throw new AppError(`Not released as a machine program. ${r.blocked.join(' ')}`, 422)
  return { program: r.program, machine: row.name, warning: 'Experimental. Not proven on a machine. The words between the on and off lines are the ones typed by your shop.' }
}

/** What stops release for this machine (shown beside the multi-axis tools before anything is made) */
export async function releaseStatus(id: string) {
  const [row] = await db.select().from(camMachines).where(eq(camMachines.id, id))
  if (!row) throw new AppError('That machine was not found. Reload the list.', 404)
  const blockers = releaseBlockers(row.kinematics as StoredKinematics | null)
  return { allowed: blockers.length === 0, blockers }
}
