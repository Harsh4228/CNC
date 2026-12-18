// NC program versions and prove-out. Three ways create a version — AI generate, write / paste in the editor,
// upload the CAM file — and all go through addNcVersion:
//   DRAFT    — new version, not used on the shop floor
//   PROVEN   — first piece made OK on the machine with it
//   RELEASED — the version operators get (is_current); releasing another one makes the previous OBSOLETE
// A program is written for a routing step's machine TYPE + controller; a specific machine is optional.
import fs from 'fs'
import { and, desc, eq, inArray, isNotNull, or } from 'drizzle-orm'
import { db } from '@/config/database'
import { ncPrograms, ncProgramVersions, routingOperations, itemRoutings, operations, machines, lotTasks, jobCards } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import type { Db } from './drawingLinks'
import { writeAudit } from '@/services/auditLog'
import { deleteTrackedFile } from '@/platform/uploads'
import { ncFileHash } from './ncVerification'
import { programToolMinutes } from '@/modules/cam/codeTimeLathe'
import { addUsedMinutes } from '@/modules/cam/camTools.service'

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
    codeUpdatedBy: v.filePath ? v.userId : null,
  }).returning()
  await tx.update(routingOperations).set({ ncProgramRef: v.programNo }).where(eq(routingOperations.id, v.routingOperationId))
  return { programId, programNo: v.programNo, version }
}

export const findVersion = async (ncProgramId: string, versionId: string) => {
  const [version] = await db.select({
    id: ncProgramVersions.id, status: ncProgramVersions.status, version: ncProgramVersions.version,
    filePath: ncProgramVersions.filePath, setupPlan: ncProgramVersions.setupPlan,
    setupPlanApprovedAt: ncProgramVersions.setupPlanApprovedAt, simulationStatus: ncProgramVersions.simulationStatus,
    simulationScreenshotPath: ncProgramVersions.simulationScreenshotPath, simulationCodeHash: ncProgramVersions.simulationCodeHash,
    trialRequestedAt: ncProgramVersions.trialRequestedAt, createdBy: ncProgramVersions.createdBy,
    codeUpdatedBy: ncProgramVersions.codeUpdatedBy,
  })
    .from(ncProgramVersions)
    .where(and(eq(ncProgramVersions.id, versionId), eq(ncProgramVersions.ncProgramId, ncProgramId)))
    .limit(1)
  if (!version) throw new AppError('Version not found', 404)
  return version
}

// ─── Programmer workflow: setup plan → code → CAM placeholders → simulation (NX, Vericut…) → prove-out → release ─

/** Start line of a CAM placeholder block (ai.service buildNcPlaceholder); the feature id is captured. */
const PLACEHOLDER_START = /NEEDS_CAM_PLACEHOLDER id=(\S+)/g

/** Feature ids whose CAM placeholder is still in the version's NC file (empty when there is no file). */
export const openPlaceholders = async (filePath: string | null): Promise<string[]> => {
  if (!filePath) return []
  const content = await fs.promises.readFile(filePath, 'utf8').catch(() => '')
  return [...content.matchAll(PLACEHOLDER_START)].map(m => m[1])
}

/** A simulation was run on one exact program: any change to the code makes it — and a prove-out request — void. */
export const clearedSimulation = {
  simulationStatus: null, simulationTool: null, simulationNote: null, simulationScreenshotPath: null,
  simulationVerifiedBy: null, simulationVerifiedAt: null, simulationChecklist: null, simulationMachineId: null,
  simulationCodeHash: null, trialRequestedAt: null, trialRequestedBy: null,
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
      .set({ filePath: next.filePath, source: next.source, codeUpdatedBy: userId, ...clearedSimulation })
      .where(eq(ncProgramVersions.id, versionId)).returning()
    await writeAudit(tx, {
      userId, action: 'NC_CODE_REPLACED', entityType: 'nc_program_version', entityId: versionId,
      oldValues: { hadCode: !!version.filePath, simulationStatus: version.simulationStatus, sentForProveOut: !!version.trialRequestedAt },
      newValues: { source: next.source },
    })
    return row
  })
  if (version.filePath && version.filePath !== next.filePath) await deleteTrackedFile(version.filePath)
  if (version.simulationScreenshotPath) await deleteTrackedFile(version.simulationScreenshotPath)
  return updated
}

type VersionRow = Awaited<ReturnType<typeof findVersion>>

/**
 * Why this draft cannot go to the machine yet (null = it can). Every version needs its code with no CAM placeholder
 * left. A version made through the programmer workflow (it has a setup plan) also needs the plan approved by a
 * person and a passed simulation of exactly this file — the machine must never be the first place a program runs.
 */
export const machineBlocker = async (version: VersionRow): Promise<string | null> => {
  if (!version.filePath) return `Version ${version.version} has no NC code yet — upload the CAM file or save the code first`
  const open = await openPlaceholders(version.filePath)
  if (open.length) return `Fill the ${open.length} CAM placeholder(s) (${open.join(', ')}) first`
  if (version.setupPlan) {
    if (!version.setupPlanApprovedAt) return 'Approve the setup plan first'
    if (version.simulationStatus !== 'PASS') return 'Simulate this code (NX, Vericut, Mastercam…) and record a PASS first'
    if (version.simulationCodeHash !== await ncFileHash(version.filePath)) {
      return 'The code changed after the simulation — simulate this code and record the result again'
    }
  }
  return null
}

/**
 * Proven by hand ("first piece was OK"): only for versions outside the programmer workflow (no setup plan). A
 * workflow version is proven by the first-off approval of its prove-out run (proveFromFirstOff).
 */
export const proveNcVersion = async (ncProgramId: string, versionId: string, userId: string) => {
  const version = await findVersion(ncProgramId, versionId)
  if (version.status !== 'DRAFT') throw new AppError(`Version ${version.version} is ${version.status}, not a draft`, 400)
  if (version.setupPlan) {
    throw new AppError('This version is proven by the first-off approval of its prove-out run — send it for prove-out', 409)
  }
  const blocker = await machineBlocker(version)
  if (blocker) throw new AppError(blocker, 409)
  const [proven] = await db.update(ncProgramVersions)
    .set({ status: 'PROVEN', provenAt: new Date(), provenBy: userId })
    .where(eq(ncProgramVersions.id, versionId)).returning()
  return proven
}

/**
 * The programmer hands a verified draft to the shop for prove-out: the next batch of this item runs it on
 * the machine (setter: dry run, single block, reduced rapid) and the first-off approval of that run proves it.
 * The routing step must ask for setting approval — that approval is the proof.
 */
export const sendForProveOut = async (ncProgramId: string, versionId: string, userId: string) => {
  const version = await findVersion(ncProgramId, versionId)
  if (version.status !== 'DRAFT') throw new AppError(`Version ${version.version} is ${version.status.toLowerCase()}, not a draft`, 409)
  const blocker = await machineBlocker(version)
  if (blocker) throw new AppError(blocker, 409)
  const [step] = await db.select({ settingApprovalRequired: routingOperations.settingApprovalRequired })
    .from(ncPrograms).innerJoin(routingOperations, eq(ncPrograms.routingOperationId, routingOperations.id))
    .where(eq(ncPrograms.id, ncProgramId)).limit(1)
  if (!step?.settingApprovalRequired) {
    throw new AppError('Turn on setting approval for this routing step — the first-off approval of the prove-out run is what proves the program', 409)
  }
  return db.transaction(async (tx) => {
    const [row] = await tx.update(ncProgramVersions)
      .set({ trialRequestedAt: new Date(), trialRequestedBy: userId })
      .where(eq(ncProgramVersions.id, versionId)).returning()
    await writeAudit(tx, { userId, action: 'NC_SENT_FOR_PROVE_OUT', entityType: 'nc_program_version', entityId: versionId, newValues: { version: version.version } })
    return row
  })
}

/** Takes a draft back from prove-out (not yet run, or the programmer wants to change it). */
export const withdrawProveOut = async (ncProgramId: string, versionId: string, userId: string) => {
  const version = await findVersion(ncProgramId, versionId)
  if (version.status !== 'DRAFT' || !version.trialRequestedAt) throw new AppError(`Version ${version.version} is not waiting for prove-out`, 409)
  return db.transaction(async (tx) => {
    const [row] = await tx.update(ncProgramVersions).set({ trialRequestedAt: null, trialRequestedBy: null })
      .where(eq(ncProgramVersions.id, versionId)).returning()
    await writeAudit(tx, { userId, action: 'NC_PROVE_OUT_WITHDRAWN', entityType: 'nc_program_version', entityId: versionId })
    return row
  })
}

/**
 * The NC version each routing step's job card runs: a draft sent for prove-out (the prove-out run) before the
 * released one. Kept on the job card, so the first-off approval knows which program it proved.
 */
export const versionsForSteps = async (tx: Db, stepIds: string[]) => {
  const byStep = new Map<string, { versionId: string; proveOut: boolean }>()
  if (!stepIds.length) return byStep
  const rows = await tx
    .select({ stepId: ncPrograms.routingOperationId, versionId: ncProgramVersions.id, status: ncProgramVersions.status, isCurrent: ncProgramVersions.isCurrent, trialAt: ncProgramVersions.trialRequestedAt })
    .from(ncProgramVersions)
    .innerJoin(ncPrograms, eq(ncProgramVersions.ncProgramId, ncPrograms.id))
    .where(and(
      inArray(ncPrograms.routingOperationId, stepIds),
      or(and(eq(ncProgramVersions.status, 'RELEASED'), eq(ncProgramVersions.isCurrent, true)), and(eq(ncProgramVersions.status, 'DRAFT'), isNotNull(ncProgramVersions.trialRequestedAt))),
    ))
  for (const r of rows) {
    if (!r.stepId) continue
    const proveOut = r.status === 'DRAFT'
    const had = byStep.get(r.stepId)
    // A prove-out run wins over the released program; among prove-outs the latest request
    if (!had || (proveOut && !had.proveOut)) byStep.set(r.stepId, { versionId: r.versionId, proveOut })
  }
  return byStep
}

/**
 * QC (or the setter, where allowed) approved the first-off of a production task: when that task's job card ran a
 * draft sent for prove-out — and its code is still the code that was simulated — the version is PROVEN by it.
 * Called inside the approval's transaction. Returns the proven version, if any.
 */
export const proveFromFirstOff = async (tx: Db, taskId: string, userId: string | null) => {
  const [row] = await tx
    .select({
      versionId: ncProgramVersions.id, version: ncProgramVersions.version, status: ncProgramVersions.status,
      trialAt: ncProgramVersions.trialRequestedAt, filePath: ncProgramVersions.filePath,
      setupPlan: ncProgramVersions.setupPlan, hash: ncProgramVersions.simulationCodeHash,
    })
    .from(lotTasks)
    .innerJoin(jobCards, eq(lotTasks.jobCardId, jobCards.id))
    .innerJoin(ncProgramVersions, eq(jobCards.ncProgramVersionId, ncProgramVersions.id))
    .where(eq(lotTasks.id, taskId)).limit(1)
  if (!row || row.status !== 'DRAFT' || !row.trialAt) return null
  if (row.setupPlan && row.hash !== await ncFileHash(row.filePath)) {
    console.warn(`[nc] first-off of task ${taskId} approved, but version ${row.versionId} changed after its simulation — not proven`)
    return null
  }
  const [proven] = await tx.update(ncProgramVersions)
    .set({ status: 'PROVEN', provenAt: new Date(), provenBy: userId, provenByTaskId: taskId })
    .where(and(eq(ncProgramVersions.id, row.versionId), eq(ncProgramVersions.status, 'DRAFT')))
    .returning({ id: ncProgramVersions.id, version: ncProgramVersions.version })
  if (proven) {
    await writeAudit(tx, {
      userId, action: 'NC_PROVEN_BY_FIRST_OFF', entityType: 'nc_program_version', entityId: proven.id,
      newValues: { version: proven.version, taskId },
    })
  }
  return proven ?? null
}

/** Hands a PROVEN version to the shop floor; the previously released one becomes OBSOLETE. */
export const releaseNcVersion = async (ncProgramId: string, versionId: string, userId: string) => {
  const version = await findVersion(ncProgramId, versionId)
  if (version.status === 'RELEASED') throw new AppError(`Version ${version.version} is already released`, 400)
  if (version.status !== 'PROVEN') throw new AppError(`Prove out version ${version.version} on the machine before releasing it`, 422)
  const released = await db.transaction(async tx => {
    await tx.update(ncProgramVersions)
      .set({ status: 'OBSOLETE', isCurrent: false })
      .where(and(eq(ncProgramVersions.ncProgramId, ncProgramId), eq(ncProgramVersions.status, 'RELEASED')))
    await tx.update(ncProgramVersions).set({ isCurrent: false }).where(eq(ncProgramVersions.ncProgramId, ncProgramId))
    const [row] = await tx.update(ncProgramVersions)
      .set({ status: 'RELEASED', isCurrent: true, releasedAt: new Date(), releasedBy: userId })
      .where(eq(ncProgramVersions.id, versionId)).returning()
    return row
  })
  await countToolLife(version.filePath, ncProgramId, userId)
  return released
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

/**
 * A released program adds its cutting minutes (one run of the program) to the library tools it uses, for the tool life
 * warning. Never stops the release: a program that cannot be read just adds nothing.
 */
const countToolLife = async (filePath: string | null, ncProgramId: string, userId: string) => {
  if (!filePath) return
  try {
    const [prog] = await db.select({ machineType: ncPrograms.machineType }).from(ncPrograms).where(eq(ncPrograms.id, ncProgramId))
    const code = await fs.promises.readFile(filePath, 'utf8')
    await addUsedMinutes(programToolMinutes(code, prog?.machineType), userId)
  } catch (e) {
    console.warn('[nc] tool life not counted for released program:', (e as Error).message)
  }
}
