// Prove-out record of NC program versions: add a step result, read the record, proof state for screens, and the
// compare of our program with the shop's own. Company isolation comes from `db` (one database per company).
import fs from 'fs'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawingRevisions, drawings, ncPrograms, ncProgramVersions, ncProveOutEntries, users } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { writeAudit } from '@/services/auditLog'
import { compareProgramText } from '@/modules/cam/programCompare'
import { PROVE_STEPS, measuredGap, proofState, stepRows, type Measurement } from './ncProveOut.logic'
import { findVersion } from './ncProgramVersions'

export async function proveOutEntries(versionId: string) {
  return db.select().from(ncProveOutEntries).where(eq(ncProveOutEntries.ncProgramVersionId, versionId)).orderBy(asc(ncProveOutEntries.doneAt), asc(ncProveOutEntries.createdAt))
}

/** Proof state of many versions at once (setup sheet, lists): versionId → state */
export async function proofStates(versionIds: string[]) {
  const out = new Map<string, ReturnType<typeof proofState>>()
  if (!versionIds.length) return out
  const rows = await db.select().from(ncProveOutEntries).where(inArray(ncProveOutEntries.ncProgramVersionId, versionIds))
  for (const id of versionIds) out.set(id, proofState(rows.filter(r => r.ncProgramVersionId === id)))
  return out
}

export async function getProveOut(programId: string, versionId: string) {
  await findVersion(programId, versionId)
  const entries = await proveOutEntries(versionId)
  const userIds = [...new Set(entries.map(e => e.recordedBy).filter((x): x is string => !!x))]
  const people = userIds.length ? await db.select({ id: users.id, name: users.username }).from(users).where(inArray(users.id, userIds)) : []
  const nameOf = new Map(people.map(p => [p.id, p.name]))
  const withNames = entries.map(e => ({
    ...e, recordedByName: e.recordedBy ? nameOf.get(e.recordedBy) ?? null : null,
    gaps: Array.isArray(e.measurements) ? (e.measurements as Measurement[]).map(measuredGap) : [],
  }))
  return {
    state: proofState(entries),
    steps: stepRows(withNames).map(s => ({ ...s, latest: s.latest ?? null })),
    entries: withNames,
  }
}

export async function addProveOut(
  programId: string, versionId: string, body: { step: string; result: string; note: string | null; doneByName: string | null; doneAt?: Date; measurements?: Measurement[] }, userId: string,
) {
  const version = await findVersion(programId, versionId)
  if (!PROVE_STEPS.some(s => s.key === body.step)) throw new AppError('Unknown prove-out step', 400)
  if (body.step === 'FIRST_PART' && body.result === 'PASS' && !body.measurements?.length) {
    throw new AppError('A first part that passed needs at least one measured value (feature, drawing size, measured).', 422)
  }
  const row = await db.transaction(async (tx) => {
    const [r] = await tx.insert(ncProveOutEntries).values({
      ncProgramVersionId: versionId, step: body.step, result: body.result, note: body.note, doneByName: body.doneByName,
      doneAt: body.doneAt ?? new Date(), recordedBy: userId, measurements: body.measurements?.length ? body.measurements : null,
    }).returning()
    await writeAudit(tx, {
      userId, action: 'NC_PROVE_OUT_RECORDED', entityType: 'nc_program_version', entityId: versionId,
      newValues: { step: body.step, result: body.result, version: version.version, measured: body.measurements?.length ?? 0 },
    })
    return r
  })
  return row
}

/** Our program (the version's file) against the shop's own text. Nothing is saved. */
export async function compareWithVersion(programId: string, versionId: string, theirs: string) {
  const version = await findVersion(programId, versionId)
  if (!version.filePath) throw new AppError('This version has no NC code yet — put the code in first.', 409)
  const ours = await fs.promises.readFile(version.filePath, 'utf8').catch(() => null)
  if (ours === null) throw new AppError('The NC file of this version could not be read.', 404)
  const [prog] = await db.select({ machineType: ncPrograms.machineType }).from(ncPrograms).where(eq(ncPrograms.id, programId)).limit(1)
  try {
    return compareProgramText(ours, theirs, prog?.machineType && /LATHE|TURN/i.test(prog.machineType) ? { lathe: true } : {})
  } catch (e) {
    throw new AppError(e instanceof Error ? e.message : 'Could not compare the programs', 422)
  }
}

/** For the CAM Check step: the programs of the item behind a drawing revision, each with its newest version and proof state. */
export async function proofByRevision(revId: string) {
  const [rev] = await db.select({ itemId: drawings.itemId }).from(drawingRevisions).innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id)).where(eq(drawingRevisions.id, revId)).limit(1)
  if (!rev) throw new AppError('Drawing revision not found', 404)
  if (!rev.itemId) return []
  const progs = await db.select({ id: ncPrograms.id, programNo: ncPrograms.programNo }).from(ncPrograms).where(and(eq(ncPrograms.itemId, rev.itemId), eq(ncPrograms.isActive, true)))
  if (!progs.length) return []
  const vers = await db.select({ id: ncProgramVersions.id, ncProgramId: ncProgramVersions.ncProgramId, version: ncProgramVersions.version, status: ncProgramVersions.status, isCurrent: ncProgramVersions.isCurrent })
    .from(ncProgramVersions).where(inArray(ncProgramVersions.ncProgramId, progs.map(p => p.id)))
  const picked = progs.flatMap((p) => {
    const mine = vers.filter(v => v.ncProgramId === p.id).sort((a, b) => b.version - a.version)
    const v = mine.find(x => x.isCurrent) ?? mine[0]
    return v ? [{ programId: p.id, programNo: p.programNo, versionId: v.id, version: v.version, status: v.status }] : []
  })
  const states = await proofStates(picked.map(p => p.versionId))
  return picked.map(p => ({ ...p, proof: states.get(p.versionId)! }))
}
