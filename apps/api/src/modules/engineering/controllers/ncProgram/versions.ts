// Simulation sign-off, versions, files, setup / tool offset sheets, workflow, NX package.
import { Request, Response, NextFunction } from 'express'
import * as fs from 'fs'
import * as path from 'path'
import { randomUUID } from 'crypto'
import { eq, desc, and, ilike, or, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { ncPrograms, ncProgramVersions, routingOperations, machines, fixtureAssets } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { NC_EXTENSIONS } from '@/middleware/upload'
import { success } from '@/utils/response'
import { writeAudit } from '@/services/auditLog'
import { addNcVersion, replaceVersionCode, openPlaceholders, findVersion, sendForProveOut, withdrawProveOut } from '../../ncProgramVersions'
import { SIM_CHECKS, missingSimChecks, ncFileHash, secondPersonRequired, type SimChecklist } from '../../ncVerification'
import { deleteTrackedFile } from '@/platform/uploads'
import { trackStorageDelta, assertStorageQuota } from '@/platform/limits'
import { generateSetupSheetData, generateToolOffsetSheetData } from '../../engineeringFlow'
import { tenantUploadDir } from '@/platform/uploads'
import { buildNxPackage } from '../../nxPackage'
import { SIM_EVIDENCE_EXTS, ncExtension } from './shared'
import { programHandlers } from './programs'
import { generationHandlers } from './generation'

const versionHandlers = {
  /**
   * The programmer (engineering.approve) signs the result of simulating this draft in their own software (NX,
   * Vericut, Mastercam…). The MES cannot run the simulation, so a PASS must carry its proof: the report or
   * screenshot, every check of SIM_CHECKS declared, the machine whose model was used — and, when the company asks
   * for it, a different person than the one who wrote the code. The sign-off is tied to the file (sha256).
   */
  recordSimulation: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { vId } = req.params
      const { status, tool, note, machineId, checklist } = req.body as {
        status: 'PASS' | 'FAIL'; tool: string; note?: string | null; machineId?: string | null; checklist?: SimChecklist | null
      }
      const userId = req.user!.userId

      const version = await findVersion(req.params.id, vId)
      if (version.status !== 'DRAFT') {
        throw new AppError(`Version ${version.version} is ${version.status.toLowerCase()} — a simulation is recorded on a draft, before the machine`, 409)
      }
      if (!version.filePath) throw new AppError('This version has no NC code yet — put the code in before simulating it', 409)

      // Evidence: the report / screenshot of the simulation (images or PDF)
      let evidencePath: string | null = null
      if (req.file) {
        const ext = path.extname(req.file.originalname).toLowerCase()
        if (!SIM_EVIDENCE_EXTS.includes(ext)) {
          throw new AppError(`"${ext || 'no extension'}" is not a simulation report or screenshot (${SIM_EVIDENCE_EXTS.join(' ')})`, 400)
        }
        evidencePath = req.file.path
      }

      if (status === 'PASS') {
        const open = await openPlaceholders(version.filePath)
        if (open.length) throw new AppError(`Fill the ${open.length} CAM placeholder(s) (${open.join(', ')}) first — a simulation of an incomplete program cannot pass`, 409)
        if (!evidencePath) throw new AppError('Attach the simulation report or a screenshot — a PASS needs its proof', 422)
        const missing = missingSimChecks(checklist)
        if (missing.length) throw new AppError(`Confirm every check before recording a PASS — not confirmed: ${missing.map(c => c.label.toLowerCase()).join('; ')}`, 422)
        if (!machineId) throw new AppError('Choose the machine whose model the program was simulated on', 422)
        const [m] = await db.select({ id: machines.id }).from(machines).where(eq(machines.id, machineId)).limit(1)
        if (!m) throw new AppError('Machine not found', 404)
        const author = version.codeUpdatedBy ?? version.createdBy
        if (author === userId && await secondPersonRequired()) {
          throw new AppError('You put this code in — a simulation PASS must be checked and signed by another programmer (company setting)', 403)
        }
      }

      const updated = await db.transaction(async (tx) => {
        const [row] = await tx
          .update(ncProgramVersions)
          .set({
            simulationStatus: status,
            simulationTool: tool,
            simulationNote: note ?? null,
            simulationScreenshotPath: evidencePath,
            simulationVerifiedBy: userId,
            simulationVerifiedAt: new Date(),
            simulationChecklist: status === 'PASS' ? checklist ?? null : null,
            simulationMachineId: machineId ?? null,
            simulationCodeHash: status === 'PASS' ? await ncFileHash(version.filePath) : null,
            // A new sign-off replaces the old one: a prove-out request rested on the old one
            trialRequestedAt: null, trialRequestedBy: null,
          })
          .where(eq(ncProgramVersions.id, vId))
          .returning()
        await writeAudit(tx, {
          userId, action: 'SIMULATION_SIGN_OFF', entityType: 'nc_program_version', entityId: vId,
          newValues: { status, tool, note, machineId: machineId ?? null, evidence: !!evidencePath, checks: status === 'PASS' ? SIM_CHECKS.length : 0 },
        })
        return row
      })
      // One sign-off per version: the proof of an earlier run goes with it
      if (version.simulationScreenshotPath && version.simulationScreenshotPath !== evidencePath) {
        await deleteTrackedFile(version.simulationScreenshotPath)
      }

      success(res, updated, status === 'PASS'
        ? 'Simulation PASS recorded — send the version for prove-out on the machine'
        : 'Simulation FAIL recorded — correct the program and simulate it again')
    } catch (err) { next(err) }
  },

  /** Hand the verified draft to the shop: the next work order runs it, its first-off approval proves it. */
  sendForProveOut: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await sendForProveOut(req.params.id, req.params.vId, req.user!.userId), 'Sent for prove-out — the next work order of this item runs this version; its first-off approval proves it')
    } catch (err) { next(err) }
  },

  withdrawProveOut: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await withdrawProveOut(req.params.id, req.params.vId, req.user!.userId), 'Taken back from prove-out')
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

  /** Tool room fixtures in service, for the setup plan's fixture picker */
  fixtureOptions: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const search = (req.query.search as string | undefined)?.trim()
      const rows = await db.select({ id: fixtureAssets.id, code: fixtureAssets.code, name: fixtureAssets.name, assetType: fixtureAssets.assetType, status: fixtureAssets.status })
        .from(fixtureAssets)
        .where(and(
          inArray(fixtureAssets.status, ['AVAILABLE', 'IN_USE', 'MAINTENANCE']),
          search ? or(ilike(fixtureAssets.code, `%${search}%`), ilike(fixtureAssets.name, `%${search}%`)) : undefined,
        ))
        .orderBy(fixtureAssets.code).limit(30)
      success(res, rows)
    } catch (err) { next(err) }
  },

  /** Return setup sheet data as JSON for a NC program version. */
  getSetupSheet: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await generateSetupSheetData(req.params.id, req.params.vId)
      success(res, data)
    } catch (err) { next(err) }
  },

  /**
   * Start the NC workflow of a routing step: an empty DRAFT version (setup plan first, code later), or the step's
   * open draft when there is one. The version page then leads through plan → code → simulation → prove-out.
   */
  startWorkflow: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { opId } = req.params
      const { programNo, controller, machineId } = req.body as { programNo: string; controller?: string | null; machineId?: string | null }
      const [prog] = await db.select({ id: ncPrograms.id }).from(ncPrograms).where(eq(ncPrograms.routingOperationId, opId)).limit(1)
      if (prog) {
        const [draft] = await db.select({ id: ncProgramVersions.id, version: ncProgramVersions.version }).from(ncProgramVersions)
          .where(and(eq(ncProgramVersions.ncProgramId, prog.id), eq(ncProgramVersions.status, 'DRAFT'))).orderBy(desc(ncProgramVersions.version)).limit(1)
        if (draft) {
          success(res, { programId: prog.id, versionId: draft.id, version: draft.version, reused: true }, `v${draft.version} is the open draft`)
          return
        }
      }
      const created = await db.transaction(async (tx) => {
        const r = await addNcVersion(tx, {
          routingOperationId: opId, programNo: programNo.trim(), filePath: null, userId: req.user!.userId,
          ...(controller !== undefined && { controller: (controller as string | null) ?? null }),
          ...(machineId !== undefined && { machineId: machineId ?? null }),
          notes: 'Started in the NC workflow: setup plan first',
        })
        await writeAudit(tx, { userId: req.user!.userId, action: 'NC_WORKFLOW_STARTED', entityType: 'nc_program_version', entityId: r.version.id, newValues: { programNo: r.programNo } })
        return r
      })
      success(res, { programId: created.programId, versionId: created.version.id, version: created.version.version, reused: false },
        `${created.programNo} v${created.version.version} started — make the setup plan first`)
    } catch (err) { next(err) }
  },

  /**
   * "Edit as new version": a proven / released version is never changed — its code and setup plan are copied into
   * a new DRAFT, which is edited, simulated and proven again (the old one keeps running until the new one is
   * released). An open draft of the same program is reused instead of making a second one.
   */
  newDraftFrom: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { id, vId } = req.params
      const [src] = await db.select({
        id: ncProgramVersions.id, version: ncProgramVersions.version, status: ncProgramVersions.status,
        filePath: ncProgramVersions.filePath, setupPlan: ncProgramVersions.setupPlan, source: ncProgramVersions.source,
      }).from(ncProgramVersions).where(and(eq(ncProgramVersions.id, vId), eq(ncProgramVersions.ncProgramId, id))).limit(1)
      if (!src) throw new AppError('NC program version not found', 404)
      const [prog] = await db.select({ programNo: ncPrograms.programNo, routingOperationId: ncPrograms.routingOperationId, controller: ncPrograms.controller, machineId: ncPrograms.machineId })
        .from(ncPrograms).where(eq(ncPrograms.id, id)).limit(1)
      if (!prog?.routingOperationId) throw new AppError('This program is not linked to a routing step', 409)

      const [openDraft] = await db.select({ id: ncProgramVersions.id, version: ncProgramVersions.version }).from(ncProgramVersions)
        .where(and(eq(ncProgramVersions.ncProgramId, id), eq(ncProgramVersions.status, 'DRAFT'))).orderBy(desc(ncProgramVersions.version)).limit(1)
      if (openDraft) {
        success(res, { programId: id, versionId: openDraft.id, version: openDraft.version, reused: true }, `v${openDraft.version} is already an open draft — edit that one`)
        return
      }

      // A copy of the code file, so the draft's edits never touch the proven file
      let filePath: string | null = null
      let bytes = 0
      if (src.filePath && fs.existsSync(src.filePath)) {
        bytes = (await fs.promises.stat(src.filePath)).size
        assertStorageQuota(bytes)
        filePath = path.join(tenantUploadDir(), `${randomUUID()}${path.extname(src.filePath) || ncExtension(prog.controller)}`)
        await fs.promises.copyFile(src.filePath, filePath)
      }
      try {
        const created = await db.transaction(async (tx) => {
          // The plan is copied unapproved: the programmer checks it again for the new version
          const r = await addNcVersion(tx, {
            routingOperationId: prog.routingOperationId!, programNo: prog.programNo, filePath,
            notes: `Edited from v${src.version}`, userId: req.user!.userId,
            source: (src.source as 'UPLOAD' | 'AI' | 'MANUAL' | null) ?? null,
            setupPlan: (src.setupPlan as Record<string, unknown> | null) ?? null,
          })
          await writeAudit(tx, {
            userId: req.user!.userId, action: 'NC_VERSION_COPIED', entityType: 'nc_program_version', entityId: r.version.id,
            newValues: { from: src.id, fromVersion: src.version },
          })
          return r
        })
        if (bytes) await trackStorageDelta(bytes)
        success(res, { programId: created.programId, versionId: created.version.id, version: created.version.version, reused: false },
          `v${created.version.version} made from v${src.version} — edit the setup plan and code, then simulate and prove it again`)
      } catch (err) {
        if (filePath) await fs.promises.unlink(filePath).catch(() => {})
        throw err
      }
    } catch (err) { next(err) }
  },

  /** "Download for NX": one zip with the part model, program, setup plan, tools and the NX setup journal. */
  nxPackage: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { fileName, zip } = await buildNxPackage(req.params.id, req.params.vId)
      res.setHeader('Content-Type', 'application/zip')
      res.setHeader('Content-Disposition', `attachment; filename="${fileName.replace(/[^A-Za-z0-9._-]/g, '_')}"`)
      res.setHeader('Content-Length', String(zip.length))
      res.end(zip)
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

/** Every handler of the routes, one object as before the split */
export const ncProgramController = { ...programHandlers, ...generationHandlers, ...versionHandlers }
