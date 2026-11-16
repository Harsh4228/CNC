// NC program versions and prove-out. Three ways create a version — AI generate, write / paste in the editor,
// upload the CAM file — and all go through addNcVersion:
//   DRAFT    — new version, not used on the shop floor
//   PROVEN   — first piece made OK on the machine with it
//   RELEASED — the version operators get (is_current); releasing another one makes the previous OBSOLETE
// A program is written for a routing step's machine TYPE + controller; a specific machine is optional.
import fs from 'fs'
import { and, desc, eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { ncPrograms, ncProgramVersions, routingOperations, itemRoutings, operations, machines } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import type { Db } from './drawingLinks'
import { writeAudit } from '@/services/auditLog'
import { deleteTrackedFile } from '@/platform/uploads'

export type NcVersionStatus = 'DRAFT' | 'PROVEN' | 'RELEASED' | 'OBSOLETE'

export interface NewNcVersion {
  routingOperationId: string
  programNo: string
  filePath: string | null
  machineId?: string | null
  controller?: string | null
  description?: string | null
  notes?: string | null
  setupPlan?: Record<string, unknown> | null
  /** Where the code came from: UPLOAD (CAM file), AI, MANUAL (typed in the editor) */
  source?: 'UPLOAD' | 'AI' | 'MANUAL' | null
  userId: string
}

/** The routing step a program belongs to (item, machine type, label). */
export const findNcStep = async (tx: Db, routingOperationId: string) => {
  const [op] = await tx
    .select({
      sequence: routingOperations.sequence, itemId: itemRoutings.itemId, operationName: operations.name,
      machineType: routingOperations.machineType, isExternal: routingOperations.isExternal,
    })
    .from(routingOperations)
    .innerJoin(itemRoutings, eq(routingOperations.routingId, itemRoutings.id))
    .leftJoin(operations, eq(routingOperations.operationId, operations.id))
    .where(eq(routingOperations.id, routingOperationId)).limit(1)
  if (!op) throw new AppError('Routing operation not found', 404)
  if (op.isExternal) throw new AppError('This is an external (subcontracted) operation — it has no NC program.', 400)
  return op
}

/** Creates the program on first use, then adds the next version as DRAFT (the released one stays current). */
export const addNcVersion = async (tx: Db, v: NewNcVersion) => {
  const op = await findNcStep(tx, v.routingOperationId)
  if (v.machineId) {
    const [machine] = await tx.select({ id: machines.id }).from(machines).where(eq(machines.id, v.machineId)).limit(1)
    if (!machine) throw new AppError('Machine not found', 404)
  }
  const [existing] = await tx.select({ id: ncPrograms.id, itemId: ncPrograms.itemId })
    .from(ncPrograms).where(eq(ncPrograms.programNo, v.programNo)).limit(1)
  if (existing && existing.itemId !== op.itemId) {
    throw new AppError(`Program number "${v.programNo}" already belongs to another item. Choose a different program number.`, 409)
  }

  const target = {
    routingOperationId: v.routingOperationId,
    machineType: op.machineType,
    ...(v.controller !== undefined && { controller: v.controller }),
    ...(v.machineId !== undefined && { machineId: v.machineId }),
  }
  let programId = existing?.id
  if (programId) {
    await tx.update(ncPrograms).set({ ...target, isActive: true }).where(eq(ncPrograms.id, programId))
  } else {
    const [created] = await tx.insert(ncPrograms).values({
      ...target, itemId: op.itemId, programNo: v.programNo, isActive: true,
      description: v.description ?? `Op ${op.sequence} ${op.operationName ?? ''}`.trim(),
    }).returning({ id: ncPrograms.id })
    programId = created.id
  }
  const [latest] = await tx.select({ version: ncProgramVersions.version }).from(ncProgramVersions)
    .where(eq(ncProgramVersions.ncProgramId, programId)).orderBy(desc(ncProgramVersions.version)).limit(1)
  const [version] = await tx.insert(ncProgramVersions).values({
    ncProgramId: programId, version: (latest?.version ?? 0) + 1, filePath: v.filePath,
    notes: v.notes ?? null, createdBy: v.userId, status: 'DRAFT', isCurrent: false,
    ...(v.setupPlan !== undefined && { setupPlan: v.setupPlan }),
    source: v.source ?? null,
  }).returning()
  await tx.update(routingOperations).set({ ncProgramRef: v.programNo }).where(eq(routingOperations.id, v.routingOperationId))
  return { programId, programNo: v.programNo, version }
}

export const findVersion = async (ncProgramId: string, versionId: string) => {
  const [version] = await db.select({
    id: ncProgramVersions.id, status: ncProgramVersions.status, version: ncProgramVersions.version,
    filePath: ncProgramVersions.filePath, setupPlan: ncProgramVersions.setupPlan,
    setupPlanApprovedAt: ncProgramVersions.setupPlanApprovedAt, simulationStatus: ncProgramVersions.simulationStatus,
    simulationScreenshotPath: ncProgramVersions.simulationScreenshotPath,
  })
    .from(ncProgramVersions)
    .where(and(eq(ncProgramVersions.id, versionId), eq(ncProgramVersions.ncProgramId, ncProgramId)))
    .limit(1)
  if (!version) throw new AppError('Version not found', 404)
  return version
}

// ─── Programmer workflow: setup plan → code → CAM placeholders → simulation (NX, Vericut…) → prove → release ───

/** Start line of a CAM placeholder block (ai.service buildNcPlaceholder); the feature id is captured. */
const PLACEHOLDER_START = /NEEDS_CAM_PLACEHOLDER id=(\S+)/g

/** Feature ids whose CAM placeholder is still in the version's NC file (empty when there is no file). */
export const openPlaceholders = async (filePath: string | null): Promise<string[]> => {
  if (!filePath) return []
  const content = await fs.promises.readFile(filePath, 'utf8').catch(() => '')
  return [...content.matchAll(PLACEHOLDER_START)].map(m => m[1])
}

/** A simulation was run on one exact program: any change to the code makes it void. */
export const clearedSimulation = {
  simulationStatus: null, simulationTool: null, simulationNote: null, simulationScreenshotPath: null,
  simulationVerifiedBy: null, simulationVerifiedAt: null,
} as const

/**
 * Puts new code into a DRAFT version (an uploaded CAM file or code saved from the editor / AI), so the code stays
 * with the setup plan it was made for instead of starting another version. The old file and the simulation of the
 * old code are dropped. `filePath` is already written by the caller (and counted in the storage total).
 */
export const replaceVersionCode = async (
  ncProgramId: string, versionId: string, next: { filePath: string; source: 'UPLOAD' | 'AI' | 'MANUAL' }, userId: string,
) => {
  const version = await findVersion(ncProgramId, versionId)
  if (version.status !== 'DRAFT') {
    throw new AppError(`Version ${version.version} is ${version.status.toLowerCase()} — its code cannot change. Save the new code as a new version.`, 409)
  }
  const updated = await db.transaction(async (tx) => {
    const [row] = await tx.update(ncProgramVersions)
      .set({ filePath: next.filePath, source: next.source, ...clearedSimulation })
      .where(eq(ncProgramVersions.id, versionId)).returning()
    await writeAudit(tx, {
      userId, action: 'NC_CODE_REPLACED', entityType: 'nc_program_version', entityId: versionId,
      oldValues: { hadCode: !!version.filePath, simulationStatus: version.simulationStatus },
      newValues: { source: next.source },
    })
    return row
  })
  if (version.filePath && version.filePath !== next.filePath) await deleteTrackedFile(version.filePath)
  if (version.simulationScreenshotPath) await deleteTrackedFile(version.simulationScreenshotPath)
  return updated
}

/**
 * First piece made OK with this version. Every version needs its code. A version made through the programmer
 * workflow (it has a setup plan) also needs: the plan approved by a person, every CAM placeholder filled, and a
 * passed simulation of exactly this code — the machine must never be the first place a program is tried.
 */
export const proveNcVersion = async (ncProgramId: string, versionId: string, userId: string) => {
  const version = await findVersion(ncProgramId, versionId)
  if (version.status !== 'DRAFT') throw new AppError(`Version ${version.version} is ${version.status}, not a draft`, 400)
  if (!version.filePath) throw new AppError(`Version ${version.version} has no NC code yet — upload the CAM file or save the code first`, 409)
  const open = await openPlaceholders(version.filePath)
  if (open.length) throw new AppError(`Fill the ${open.length} CAM placeholder(s) (${open.join(', ')}) before proving this version`, 409)
  if (version.setupPlan) {
    if (!version.setupPlanApprovedAt) throw new AppError('Approve the setup plan before proving this version', 409)
    if (version.simulationStatus !== 'PASS') {
      throw new AppError('Simulate this code (NX, Vericut, Mastercam…) and record a PASS before proving it on the machine', 409)
    }
  }
  const [proven] = await db.update(ncProgramVersions)
    .set({ status: 'PROVEN', provenAt: new Date(), provenBy: userId })
    .where(eq(ncProgramVersions.id, versionId)).returning()
  return proven
}

/** Hands a PROVEN version to the shop floor; the previously released one becomes OBSOLETE. */
export const releaseNcVersion = async (ncProgramId: string, versionId: string, userId: string) => {
  const version = await findVersion(ncProgramId, versionId)
  if (version.status === 'RELEASED') throw new AppError(`Version ${version.version} is already released`, 400)
  if (version.status !== 'PROVEN') throw new AppError(`Prove out version ${version.version} on the machine before releasing it`, 422)
  return db.transaction(async tx => {
    await tx.update(ncProgramVersions)
      .set({ status: 'OBSOLETE', isCurrent: false })
      .where(and(eq(ncProgramVersions.ncProgramId, ncProgramId), eq(ncProgramVersions.status, 'RELEASED')))
    await tx.update(ncProgramVersions).set({ isCurrent: false }).where(eq(ncProgramVersions.ncProgramId, ncProgramId))
    const [released] = await tx.update(ncProgramVersions)
      .set({ status: 'RELEASED', isCurrent: true, releasedAt: new Date(), releasedBy: userId })
      .where(eq(ncProgramVersions.id, versionId)).returning()
    return released
  })
}

/**
 * Admin only (route): a RELEASED version goes back to PROVEN and is no longer given to operators. The version
 * released before it is not brought back automatically — release the right one again. Reason → audit log.
 */
export const revertNcRelease = async (ncProgramId: string, versionId: string, userId: string, reason: string) => {
  const version = await findVersion(ncProgramId, versionId)
  if (version.status !== 'RELEASED') throw new AppError(`Version ${version.version} is not released`, 400)
  return db.transaction(async tx => {
    const [reverted] = await tx.update(ncProgramVersions)
      .set({ status: 'PROVEN', isCurrent: false, releasedAt: null, releasedBy: null })
      .where(eq(ncProgramVersions.id, versionId)).returning()
    await writeAudit(tx, {
      userId, action: 'REVERT_RELEASE', entityType: 'nc_program_version', entityId: versionId,
      oldValues: { status: 'RELEASED' }, newValues: { status: 'PROVEN', reason },
    })
    return reverted
  })
}
