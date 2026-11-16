import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import * as fs from 'fs'
import * as path from 'path'
import { randomUUID } from 'crypto'
import { eq, desc, and, ilike, or, count } from 'drizzle-orm'
import { db } from '@/config/database'
import { env } from '@/config/env'
import { ncPrograms, ncProgramVersions, routingOperations, items, machines } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { NC_EXTENSIONS } from '@/middleware/upload'
import { success } from '@/utils/response'
import { startAiJob } from '@/services/aiJobs'
import { writeAudit } from '@/services/auditLog'
import {
  addNcVersion, findNcStep, proveNcVersion, releaseNcVersion, revertNcRelease,
  replaceVersionCode, openPlaceholders, clearedSimulation,
} from '../ncProgramVersions'
import { deleteTrackedFile } from '@/platform/uploads'
import { trackStorageDelta, assertStorageQuota } from '@/platform/limits'
import { generateNcCodeForOperation, generateSetupPlanForOperation, generateSetupSheetData, generateToolOffsetSheetData } from '../engineeringFlow'
import {
  versionColumns,
  type ListNcProgramsParams, type UploadNcProgramParams, type SaveNcProgramData,
} from '../engineering.types'
import { q } from '../engineering.helpers'
import { tenantUploadDir } from '@/platform/uploads'
import type { SetupPlan } from '@/services/ai.service'

/** File extension a controller expects for a program (Siemens .mpf, Heidenhain .h, the rest .nc). */
const ncExtension = (controller: string | null | undefined) =>
  controller?.toUpperCase() === 'SIEMENS' ? '.mpf' : controller?.toUpperCase() === 'HEIDENHAIN' ? '.h' : '.nc'

export const ncProgramController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, {
        ...tableColumns(ncPrograms, ['id', 'itemId', 'machineId', 'machineType', 'controller', 'routingOperationId', 'programNo', 'description', 'isActive', 'createdAt']),
        'item.name': items.name, 'item.code': items.code,
      }, ncPrograms.id)
      const params = q<ListNcProgramsParams>(req)
      const page = params.page ?? 1
      const pageSize = params.pageSize ?? 20
      const offset = (page - 1) * pageSize

      const conditions = [eq(ncPrograms.isActive, true)]
      if (params.itemId) conditions.push(eq(ncPrograms.itemId, params.itemId))
      if (params.machineId) conditions.push(eq(ncPrograms.machineId, params.machineId))
      if (params.routingOperationId) conditions.push(eq(ncPrograms.routingOperationId, params.routingOperationId))
      if (params.search) {
        const searchCond = or(
          ilike(ncPrograms.programNo, `%${params.search}%`),
          ilike(items.name, `%${params.search}%`),
        )
        if (searchCond) conditions.push(searchCond)
      }

      const rows = await db
        .select({
          id: ncPrograms.id,
          itemId: ncPrograms.itemId,
          machineId: ncPrograms.machineId,
          machineType: ncPrograms.machineType,
          controller: ncPrograms.controller,
          routingOperationId: ncPrograms.routingOperationId,
          programNo: ncPrograms.programNo,
          description: ncPrograms.description,
          isActive: ncPrograms.isActive,
          createdAt: ncPrograms.createdAt,
          itemName: items.name,
          itemCode: items.code,
          machineName: machines.name,
          machineCode: machines.code,
          versionId: ncProgramVersions.id,
          version: ncProgramVersions.version,
          versionFilePath: ncProgramVersions.filePath,
          versionNotes: ncProgramVersions.notes,
          versionCreatedAt: ncProgramVersions.createdAt,
        })
        .from(ncPrograms)
        .leftJoin(items, eq(ncPrograms.itemId, items.id))
        .leftJoin(machines, eq(ncPrograms.machineId, machines.id))
        .leftJoin(ncProgramVersions, and(
          eq(ncProgramVersions.ncProgramId, ncPrograms.id),
          eq(ncProgramVersions.isCurrent, true),
        ))
        .where(tq.whereWith(and(...conditions)))
        .orderBy(...tq.orderBy(desc(ncPrograms.createdAt)))
        .limit(pageSize)
        .offset(offset)

      const [{ total }] = await db
        .select({ total: count() })
        .from(ncPrograms)
        .leftJoin(items, eq(ncPrograms.itemId, items.id))
        .where(tq.whereWith(and(...conditions)))

      const result = rows.map(r => ({
        id: r.id,
        itemId: r.itemId,
        machineId: r.machineId,
        machineType: r.machineType,
        routingOperationId: r.routingOperationId,
        controller: r.controller,
        programNo: r.programNo,
        description: r.description,
        isActive: r.isActive,
        createdAt: r.createdAt,
        item: { name: r.itemName, code: r.itemCode },
        machine: r.machineName ? { name: r.machineName, code: r.machineCode } : null,
        // The RELEASED version (what operators get); drafts / proven versions are on the program page
        currentVersion: r.versionId ? {
          id: r.versionId,
          version: r.version,
          filePath: r.versionFilePath,
          notes: r.versionNotes,
          createdAt: r.versionCreatedAt,
        } : null,
      }))

      success(res, { items: result, total: Number(total), page, pageSize })
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [prog] = await db
        .select({
          id: ncPrograms.id,
          itemId: ncPrograms.itemId,
          machineId: ncPrograms.machineId,
          machineType: ncPrograms.machineType,
          controller: ncPrograms.controller,
          routingOperationId: ncPrograms.routingOperationId,
          programNo: ncPrograms.programNo,
          description: ncPrograms.description,
          isActive: ncPrograms.isActive,
          createdAt: ncPrograms.createdAt,
          itemName: items.name,
          itemCode: items.code,
          machineName: machines.name,
          machineCode: machines.code,
        })
        .from(ncPrograms)
        .leftJoin(items, eq(ncPrograms.itemId, items.id))
        .leftJoin(machines, eq(ncPrograms.machineId, machines.id))
        .where(eq(ncPrograms.id, id))
        .limit(1)

      if (!prog) throw new AppError('NC Program not found', 404)

      const versions = await db
        .select(versionColumns)
        .from(ncProgramVersions)
        .where(eq(ncProgramVersions.ncProgramId, id))
        .orderBy(desc(ncProgramVersions.version))

      success(res, {
        id: prog.id,
        itemId: prog.itemId,
        machineId: prog.machineId,
        machineType: prog.machineType,
        controller: prog.controller,
        routingOperationId: prog.routingOperationId,
        programNo: prog.programNo,
        description: prog.description,
        isActive: prog.isActive,
        createdAt: prog.createdAt,
        item: { name: prog.itemName, code: prog.itemCode },
        machine: prog.machineName ? { name: prog.machineName, code: prog.machineCode } : null,
        versions,
      })
    } catch (err) { next(err) }
  },

  /** Upload the CAM file for a routing step → next DRAFT version of its program (prove out, then release). */
  upload: async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) throw new AppError('Choose the NC program file to upload', 400)
      const ext = path.extname(req.file.originalname).toLowerCase()
      if (!NC_EXTENSIONS.includes(ext)) {
        await fs.promises.unlink(req.file.path).catch(() => {})
        throw new AppError(`"${ext || 'no extension'}" is not an NC program file (${NC_EXTENSIONS.join(' ')})`, 400)
      }
      const { routingOperationId, programNo, machineId, controller, description, notes } = req.body
      try {
        const params: UploadNcProgramParams = {
          routingOperationId, programNo, machineId, controller, description, notes,
          filePath: req.file.path,
          createdBy: req.user!.userId,
        }
        const result = await db.transaction(tx => addNcVersion(tx, {
          routingOperationId: params.routingOperationId, programNo: params.programNo, filePath: params.filePath,
          machineId: params.machineId ?? null, controller: params.controller ?? null,
          description: params.description, notes: params.notes ?? 'Uploaded from CAM — prove out before release',
          userId: params.createdBy, source: 'UPLOAD',
        }))
        success(res, result, 'NC program uploaded as a draft — prove it out, then release', 201)
      } catch (err) {
        await fs.promises.unlink(req.file.path).catch(() => {})
        throw err
      }
    } catch (err) { next(err) }
  },

  /** First piece OK with this version (DRAFT → PROVEN). */
  prove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const version = await proveNcVersion(req.params.id, req.params.vId, req.user!.userId)
      success(res, version, 'Version marked as proven')
    } catch (err) { next(err) }
  },

  /** PROVEN → RELEASED: the version operators get; the previous release becomes obsolete. */
  release: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const version = await releaseNcVersion(req.params.id, req.params.vId, req.user!.userId)
      success(res, version, 'Version released to the shop floor')
    } catch (err) { next(err) }
  },

  /** Admin only: RELEASED → PROVEN (operators no longer get it). */
  revertRelease: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const version = await revertNcRelease(req.params.id, req.params.vId, req.user!.userId, req.body.reason)
      success(res, version, 'Release reverted — release the right version again')
    } catch (err) { next(err) }
  },

  // ─── NC program per routing operation: AI draft → review → save as a versioned program ─────────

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
      const routingOperationId = req.params.opId
      const userId = req.user!.userId
      const data = req.body as SaveNcProgramData
      // Fails early (before writing the file) for an unknown / external step
      await findNcStep(db, routingOperationId)
      const filePath = path.join(tenantUploadDir(), `${randomUUID()}${ncExtension(data.controller)}`)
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
      success(res, program, 'NC program saved', 201)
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
          .set({ setupPlan: newSetupPlan as unknown as Record<string, unknown>, ...clearedSimulation })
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

  /** Record a simulation sign-off on a DRAFT or PROVEN version. Requires engineering.approve. */
  recordSimulation: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { vId } = req.params
      const { status, tool, note } = req.body as { status: 'PASS' | 'FAIL'; tool: string; note?: string | null }
      const userId = req.user!.userId

      const [version] = await db
        .select({
          id: ncProgramVersions.id, status: ncProgramVersions.status, ncProgramId: ncProgramVersions.ncProgramId,
          filePath: ncProgramVersions.filePath, simulationScreenshotPath: ncProgramVersions.simulationScreenshotPath,
        })
        .from(ncProgramVersions)
        .where(and(eq(ncProgramVersions.id, vId), eq(ncProgramVersions.ncProgramId, req.params.id)))
        .limit(1)
      if (!version) throw new AppError('Version not found', 404)
      if (!['DRAFT', 'PROVEN'].includes(version.status)) {
        throw new AppError('Simulation can only be recorded on DRAFT or PROVEN versions', 400)
      }
      if (!version.filePath) throw new AppError('This version has no NC code yet — put the code in before simulating it', 409)
      if (status === 'PASS') {
        const open = await openPlaceholders(version.filePath)
        if (open.length) throw new AppError(`Fill the ${open.length} CAM placeholder(s) (${open.join(', ')}) first — a simulation of an incomplete program cannot pass`, 409)
      }

      // If a screenshot file was uploaded, store it at the tenant upload path
      let screenshotPath: string | null = null
      if (req.file) {
        const ext = path.extname(req.file.originalname).toLowerCase()
        const allowedImageExts = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.pdf']
        if (!allowedImageExts.includes(ext)) {
          await fs.promises.unlink(req.file.path).catch(() => {})
          throw new AppError(`"${ext}" is not an allowed screenshot format (jpg, png, pdf, gif, webp)`, 400)
        }
        screenshotPath = req.file.path
      }

      const [updated] = await db
        .update(ncProgramVersions)
        .set({
          simulationStatus: status,
          simulationTool: tool,
          simulationNote: note ?? null,
          simulationScreenshotPath: screenshotPath,
          simulationVerifiedBy: userId,
          simulationVerifiedAt: new Date(),
        })
        .where(eq(ncProgramVersions.id, vId))
        .returning()

      await writeAudit(db, {
        userId,
        action: 'SIMULATION_SIGN_OFF',
        entityType: 'nc_program_version',
        entityId: vId,
        newValues: { status, tool, note },
      })
      // One sign-off per version: the picture of an earlier run goes with it
      if (version.simulationScreenshotPath && version.simulationScreenshotPath !== screenshotPath) {
        await deleteTrackedFile(version.simulationScreenshotPath)
      }

      success(res, updated, `Simulation ${status === 'PASS' ? 'passed' : 'failed'} — recorded`)
    } catch (err) { next(err) }
  },

  /** Code from the editor / AI into this DRAFT version (kept with its setup plan), replacing any earlier code. */
  saveVersionCode: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { id, vId } = req.params
      const { code, source } = req.body as { code: string; source: 'AI' | 'MANUAL' }
      const [prog] = await db.select({ controller: ncPrograms.controller }).from(ncPrograms).where(eq(ncPrograms.id, id)).limit(1)
      if (!prog) throw new AppError('NC program not found', 404)
      const text = code.replace(/\r?\n/g, '\r\n')
      const bytes = Buffer.byteLength(text, 'utf8')
      assertStorageQuota(bytes)
      const filePath = path.join(tenantUploadDir(), `${randomUUID()}${ncExtension(prog.controller)}`)
      await fs.promises.writeFile(filePath, text, 'utf8')
      let updated: Awaited<ReturnType<typeof replaceVersionCode>>
      try {
        updated = await replaceVersionCode(id, vId, { filePath, source }, req.user!.userId)
      } catch (err) {
        await fs.promises.unlink(filePath).catch(() => {}) // written but not yet counted
        throw err
      }
      await trackStorageDelta(bytes)
      success(res, updated, 'Code saved in this version — fill any CAM placeholders, then simulate it')
    } catch (err) { next(err) }
  },

  /** The file posted from the CAM system (NX, Mastercam…) into this DRAFT version, replacing any earlier code. */
  uploadVersionFile: async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) throw new AppError('Choose the NC program file to upload', 400)
      const ext = path.extname(req.file.originalname).toLowerCase()
      if (!NC_EXTENSIONS.includes(ext)) {
        throw new AppError(`"${ext || 'no extension'}" is not an NC program file (${NC_EXTENSIONS.join(' ')})`, 400)
      }
      // A refused file is deleted by the upload middleware (error answer) and was never counted
      const updated = await replaceVersionCode(req.params.id, req.params.vId, { filePath: req.file.path, source: 'UPLOAD' }, req.user!.userId)
      success(res, updated, 'CAM file attached to this version — simulate it next')
    } catch (err) { next(err) }
  },

  /** Return setup sheet data as JSON for a NC program version. */
  getSetupSheet: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await generateSetupSheetData(req.params.id, req.params.vId)
      success(res, data)
    } catch (err) { next(err) }
  },

  /** Return tool offset sheet data as JSON for a NC program version. */
  getToolOffsetSheet: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await generateToolOffsetSheetData(req.params.id, req.params.vId)
      success(res, data)
    } catch (err) { next(err) }
  },

  /** Update the DNC program number on a routing operation (for DNC transmission reference). */
  updateDncProgramNo: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { opId } = req.params
      const { dncProgramNo } = req.body as { dncProgramNo: string | null }

      // Verify the routing operation exists and belongs to this tenant's data
      const [op] = await db
        .select({ id: routingOperations.id })
        .from(routingOperations)
        .where(eq(routingOperations.id, opId))
        .limit(1)
      if (!op) throw new AppError('Routing operation not found', 404)

      const [updated] = await db
        .update(routingOperations)
        .set({ dncProgramNo: dncProgramNo ?? null })
        .where(eq(routingOperations.id, opId))
        .returning({ id: routingOperations.id, dncProgramNo: routingOperations.dncProgramNo })

      success(res, updated, 'DNC program number updated')
    } catch (err) { next(err) }
  },
}
