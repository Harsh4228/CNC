import { and, asc, eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { camMachines, camSetupPositions } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { writeAudit } from '@/services/auditLog'
import { specOf } from './camMachines.service'
import { buildSetupProgram, SetupError, type SetupPos } from './setups'

type Row = typeof camSetupPositions.$inferSelect
const NUMS = ['zeroX', 'zeroY', 'zeroZ', 'rotaryAngle'] as const
const toText = (v: unknown) => (v === null || v === undefined ? v : String(v))
const values = (b: Record<string, unknown>) => {
  const out: Record<string, unknown> = { ...b }
  for (const k of NUMS) if (k in out) out[k] = toText(out[k])
  return out
}
const n = (v: string | null) => (v === null ? null : Number(v))
export const toPos = (r: Row): SetupPos => ({
  id: r.id, positionNo: r.positionNo, label: r.label, workOffset: r.workOffset,
  zero: r.zeroX !== null && r.zeroY !== null && r.zeroZ !== null ? { x: Number(r.zeroX), y: Number(r.zeroY), z: Number(r.zeroZ) } : null,
  rotaryAxis: r.rotaryAxis === 'A' || r.rotaryAxis === 'B' ? r.rotaryAxis : null, rotaryAngle: n(r.rotaryAngle),
})

export async function listPositions(q: { setupName?: string; includeInactive?: boolean }) {
  const rows = await db.select().from(camSetupPositions).orderBy(asc(camSetupPositions.setupName), asc(camSetupPositions.positionNo)).limit(500)
  return rows.filter(r => (q.includeInactive || r.isActive) && (!q.setupName || r.setupName === q.setupName))
}

async function assertMachine(id: unknown) {
  if (typeof id !== 'string' || !id) return
  const [m] = await db.select({ id: camMachines.id }).from(camMachines).where(eq(camMachines.id, id))
  if (!m) throw new AppError('That machine is not in the machine library. Choose one from the list.', 400)
}

/** Two active positions of one setup may not share a number or a work offset: said in words */
async function assertFree(b: { setupName: string; positionNo: number; workOffset: string }, exceptId?: string) {
  const rows = (await db.select().from(camSetupPositions).where(and(eq(camSetupPositions.setupName, b.setupName), eq(camSetupPositions.isActive, true)))).filter(r => r.id !== exceptId)
  const no = rows.find(r => r.positionNo === b.positionNo)
  if (no) throw new AppError(`Position ${b.positionNo} of "${b.setupName}" is already "${no.label}". Use the next free number.`, 409)
  const wo = rows.find(r => r.workOffset === b.workOffset)
  if (wo) throw new AppError(`${b.workOffset} is already the work offset of "${wo.label}" in "${b.setupName}". Each position needs its own offset (G54 to G59).`, 409)
  if (rows.length >= 6) throw new AppError(`"${b.setupName}" already has six positions. G54.1 Pxx is not written, so six is the most. Start a second setup.`, 409)
}

export async function createPosition(body: Record<string, unknown>, userId: string) {
  await assertMachine(body.machineId)
  await assertFree(body as never)
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(camSetupPositions).values(values(body) as never).returning()
    await writeAudit(tx, { userId, action: 'CREATE', entityType: 'cam_setup_position', entityId: row.id, newValues: { setupName: row.setupName, positionNo: row.positionNo, workOffset: row.workOffset } })
    return row
  })
}

export async function updatePosition(id: string, body: Record<string, unknown>, userId: string) {
  const [before] = await db.select().from(camSetupPositions).where(eq(camSetupPositions.id, id))
  if (!before) throw new AppError('That position was not found. Reload the list.', 404)
  await assertMachine(body.machineId)
  if (body.isActive !== false) await assertFree({ setupName: before.setupName, positionNo: before.positionNo, workOffset: before.workOffset, ...(body as object) } as never, id)
  return db.transaction(async (tx) => {
    const [row] = await tx.update(camSetupPositions).set({ ...values(body), updatedAt: new Date() } as never).where(eq(camSetupPositions.id, id)).returning()
    await writeAudit(tx, { userId, action: body.isActive === false ? 'DEACTIVATE' : 'UPDATE', entityType: 'cam_setup_position', entityId: id, oldValues: before as never, newValues: body as never })
    return row
  })
}

/** The one program for the setup's positions, checked against the machine of the first position that names one */
export async function planSetup(body: { setupName: string; dialect: string; programNo: number; safeZ: number; programs: { positionId: string; code: string }[] }) {
  const rows = (await db.select().from(camSetupPositions).where(and(eq(camSetupPositions.setupName, body.setupName), eq(camSetupPositions.isActive, true)))).sort((a, b) => a.positionNo - b.positionNo)
  if (!rows.length) throw new AppError(`"${body.setupName}" has no active position. Add positions first.`, 404)
  const machineIds = [...new Set(rows.map(r => r.machineId).filter((x): x is string => !!x))]
  if (machineIds.length > 1) throw new AppError('The positions of one setup name different machines. A setup runs on one machine: change the machine on the positions.', 400)
  const [machine] = machineIds.length ? await db.select().from(camMachines).where(eq(camMachines.id, machineIds[0])) : []
  const programs: Record<string, string> = {}
  for (const p of body.programs) {
    if (!rows.some(r => r.id === p.positionId)) throw new AppError('A program was given for a position that is not in this setup. Reload the setup.', 400)
    programs[p.positionId] = p.code
  }
  try {
    const result = buildSetupProgram({ name: body.setupName, dialect: body.dialect, programNo: body.programNo, positions: rows.map(toPos), programs, machine: machine ? specOf(machine) : null, safeZ: body.safeZ })
    return { setupName: body.setupName, machine: machine ? { id: machine.id, name: machine.name, control: machine.control } : null, saved: rows, ...result }
  } catch (e) {
    if (e instanceof SetupError) throw new AppError(e.message, 400)
    throw e
  }
}
