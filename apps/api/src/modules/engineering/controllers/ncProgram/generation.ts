// AI code and setup plans, saving code, CAM placeholders.
import { Request, Response, NextFunction } from 'express'
import * as fs from 'fs'
import * as path from 'path'
import { randomUUID } from 'crypto'
import { eq, and, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { ncProgramVersions, fixtureAssets } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { startAiJob } from '@/services/aiJobs'
import { writeAudit } from '@/services/auditLog'
import { addNcVersion, findNcStep, clearedSimulation } from '../../ncProgramVersions'
import { deleteTrackedFile } from '@/platform/uploads'
import { trackStorageDelta, assertStorageQuota } from '@/platform/limits'
import { generateNcCodeForOperation, generateSetupPlanForOperation } from '../../engineeringFlow'
import { type SaveNcProgramData } from '../../engineering.types'
import { tenantUploadDir } from '@/platform/uploads'
import type { SetupPlan } from '@/services/ai.service'
import { ncExtension } from './shared'

/** Saves code as a new version of a step's NC program (creating the program on first save) */
export async function saveNcCode(routingOperationId: string, userId: string, data: SaveNcProgramData) {
  // Fails early (before writing the file) for an unknown / external step
  await findNcStep(db, routingOperationId)
  const filePath = path.join(tenantUploadDir(), `${randomUUID()}${ncExtension(data.controller, data.code)}`)
  const codeBytes = Buffer.byteLength(data.code.replace(/\r?\n/g, '\r\n'), 'utf8')
  assertStorageQuota(codeBytes)
  await fs.promises.writeFile(filePath, data.code.replace(/\r?\n/g, '\r\n'), 'utf8')

  let program: Awaited<ReturnType<typeof addNcVersion>>
  try {
    program = await db.transaction(tx => addNcVersion(tx, {
      routingOperationId, programNo: data.programRef, filePath, userId, source: data.source ?? 'AI',
      machineId: data.machineId ?? null, controller: data.controller ?? null, description: data.description,
      notes: data.notes ?? (data.source === 'MANUAL' ? 'Written in the editor — prove out before release' : 'AI-generated — prove out before release'),
    }))
  } catch (err) {
    // Written but not yet counted: just remove it
    await fs.promises.unlink(filePath).catch(() => {})
    throw err
  }
  await trackStorageDelta(codeBytes)
  return program
}

export const generationHandlers = {
  /**
   * AI step: runs as a background job — the response is { jobId }, poll GET /ai-jobs/:jobId. With `ncVersionId`
   * the code follows that version's approved setup plan and leaves a CAM placeholder for every NEEDS_CAM feature.
   */
  generateNcCode: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const opId = req.params.opId
      const opts = req.body
      success(res, startAiJob('nc', req.user!.userId, () => generateNcCodeForOperation(opId, opts)), 'NC generation started', 202)
    } catch (err) { next(err) }
  },

  /** Saves reviewed NC code as a new version of the operation's program (creating the program on first save). */
  saveNcProgram: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await saveNcCode(req.params.opId, req.user!.userId, req.body as SaveNcProgramData), 'NC program saved', 201)
    } catch (err) { next(err) }
  },

  // ─── NC Programmer workflow (Phase D) ──────────────────────────────────────

  /** AI step: generate a setup plan for a routing operation. Returns { jobId }; poll GET /ai-jobs/:jobId. */
  generateSetupPlan: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { opId } = req.params
      const { machineId, ncVersionId } = req.body as { machineId?: string | null; ncVersionId?: string | null }
      const { userId } = req.user!
      success(res, startAiJob('setup-plan', userId, () => generateSetupPlanForOperation(opId, { machineId, userId, ncVersionId })), 'Setup plan generation started', 202)
    } catch (err) { next(err) }
  },

  /**
   * The programmer checked (and maybe corrected) the AI setup plan: it is saved and marked approved. Until then
   * it is only a suggestion — no code is generated from it and the version cannot be proven.
   */
  approveSetupPlan: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { vId } = req.params
      const setupPlan = req.body.setupPlan as SetupPlan

      // Load the version and confirm it exists and belongs to this program
      const [version] = await db
        .select({ id: ncProgramVersions.id, ncProgramId: ncProgramVersions.ncProgramId, status: ncProgramVersions.status })
        .from(ncProgramVersions)
        .where(and(eq(ncProgramVersions.id, vId), eq(ncProgramVersions.ncProgramId, req.params.id)))
        .limit(1)
      if (!version) throw new AppError('Version not found', 404)
      // A proven / released program was run against this plan: it is changed through a new version, not edited
      if (version.status !== 'DRAFT') throw new AppError('The setup plan can only be changed on a draft version — upload or save a new version to change it', 409)

      // Fixtures picked in the plan: code and name come from the tool room, not from the browser
      const fixtureIds = [...new Set(setupPlan.operations.map(o => o.fixtureId).filter((f): f is string => !!f))]
      const fixtures = fixtureIds.length
        ? await db.select({ id: fixtureAssets.id, code: fixtureAssets.code, name: fixtureAssets.name }).from(fixtureAssets).where(inArray(fixtureAssets.id, fixtureIds))
        : []
      if (fixtures.length !== fixtureIds.length) throw new AppError('A fixture in the plan was not found in the tool room', 404)
      setupPlan.operations = setupPlan.operations.map(o => {
        const f = fixtures.find(x => x.id === o.fixtureId)
        return { ...o, fixtureId: f?.id ?? null, fixtureCode: f?.code ?? null, fixtureName: f?.name ?? null }
      })

      const updated = await db.transaction(async (tx) => {
        const [row] = await tx
          .update(ncProgramVersions)
          .set({ setupPlan: setupPlan as unknown as Record<string, unknown>, setupPlanApprovedBy: req.user!.userId, setupPlanApprovedAt: new Date() })
          .where(eq(ncProgramVersions.id, vId))
          .returning()
        await writeAudit(tx, {
          userId: req.user!.userId, action: 'SETUP_PLAN_APPROVED', entityType: 'nc_program_version', entityId: vId,
          newValues: { setups: setupPlan.operations.length },
        })
        return row
      })

      success(res, updated, 'Setup plan approved and saved')
    } catch (err) { next(err) }
  },

  /**
   * Fill a NEEDS_CAM placeholder block in the NC file for a DRAFT version.
   * Reads the file, replaces the placeholder comment block with the provided G-code, writes back.
   * Also marks the feature as placeholderFilled=true in the setupPlan jsonb.
   */
  fillPlaceholder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { vId } = req.params
      const { featureId, code } = req.body as { featureId: string; code: string }

      const [version] = await db
        .select({
          id: ncProgramVersions.id, status: ncProgramVersions.status,
          filePath: ncProgramVersions.filePath, setupPlan: ncProgramVersions.setupPlan,
          ncProgramId: ncProgramVersions.ncProgramId, simulationScreenshotPath: ncProgramVersions.simulationScreenshotPath,
        })
        .from(ncProgramVersions)
        .where(and(eq(ncProgramVersions.id, vId), eq(ncProgramVersions.ncProgramId, req.params.id)))
        .limit(1)
      if (!version) throw new AppError('Version not found', 404)
      if (version.status !== 'DRAFT') throw new AppError('Placeholders can only be filled on DRAFT versions', 400)
      if (!version.filePath) throw new AppError('This version has no file attached', 400)

      // Read the file
      let content: string
      try {
        content = await fs.promises.readFile(version.filePath, 'utf8')
      } catch {
        throw new AppError('NC file not found on the server — upload a new version', 404)
      }

      // Find and replace the placeholder block using a regex
      // Format: ; ===== NEEDS_CAM_PLACEHOLDER id=<featureId> =====\n...\n; ===== END_PLACEHOLDER id=<featureId> =====
      const escapedId = featureId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const placeholderRe = new RegExp(
        `; ===== NEEDS_CAM_PLACEHOLDER id=${escapedId} =====\r?\n[\\s\\S]*?; ===== END_PLACEHOLDER id=${escapedId} =====`,
        'g',
      )
      if (!placeholderRe.test(content)) {
        throw new AppError(`Placeholder for feature "${featureId}" not found in the NC file`, 404)
      }
      // Reset lastIndex after test()
      placeholderRe.lastIndex = 0
      const replaced = content.replace(placeholderRe, code.replace(/\r?\n/g, '\r\n'))

      const oldSize = Buffer.byteLength(content, 'utf8')
      const newSize = Buffer.byteLength(replaced, 'utf8')
      if (newSize > oldSize) assertStorageQuota(newSize - oldSize)
      await fs.promises.writeFile(version.filePath, replaced, 'utf8')
      await trackStorageDelta(newSize - oldSize)

      // Update setupPlan jsonb to mark this feature's placeholderFilled = true
      let newSetupPlan = version.setupPlan as SetupPlan | null
      if (newSetupPlan) {
        newSetupPlan = {
          ...newSetupPlan,
          operations: newSetupPlan.operations.map(op => ({
            ...op,
            features: op.features.map(f =>
              f.id === featureId ? { ...f, placeholderFilled: true } : f,
            ),
          })),
        }
      }

      // The code changed: a simulation of the old code no longer counts
      const updated = await db.transaction(async (tx) => {
        const [row] = await tx
          .update(ncProgramVersions)
          .set({ setupPlan: newSetupPlan as unknown as Record<string, unknown>, codeUpdatedBy: req.user!.userId, ...clearedSimulation })
          .where(eq(ncProgramVersions.id, vId))
          .returning()
        await writeAudit(tx, {
          userId: req.user!.userId, action: 'NC_PLACEHOLDER_FILLED', entityType: 'nc_program_version', entityId: vId,
          newValues: { featureId, bytes: Buffer.byteLength(code, 'utf8') },
        })
        return row
      })
      if (version.simulationScreenshotPath) await deleteTrackedFile(version.simulationScreenshotPath)

      success(res, updated, 'Placeholder filled — simulate the program again')
    } catch (err) { next(err) }
  },
}
