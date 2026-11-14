import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import * as fs from 'fs'
import * as path from 'path'
import { randomUUID } from 'crypto'
import { eq, desc, and, ilike, or, count } from 'drizzle-orm'
import { db } from '@/config/database'
import { env } from '@/config/env'
import { ncPrograms, ncProgramVersions, items, machines } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { NC_EXTENSIONS } from '@/middleware/upload'
import { success } from '@/utils/response'
import { startAiJob } from '@/services/aiJobs'
import { addNcVersion, findNcStep, proveNcVersion, releaseNcVersion, revertNcRelease } from '../ncProgramVersions'
import { generateNcCodeForOperation } from '../engineeringFlow'
import {
  versionColumns,
  type ListNcProgramsParams, type UploadNcProgramParams, type SaveNcProgramData,
} from '../engineering.types'
import { q } from '../engineering.helpers'
import { tenantUploadDir } from '@/platform/uploads'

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
          userId: params.createdBy,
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

  /** AI step: runs as a background job — the response is { jobId }, poll GET /ai-jobs/:jobId. */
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
      const ext = data.controller?.toUpperCase() === 'SIEMENS' ? '.mpf' : data.controller?.toUpperCase() === 'HEIDENHAIN' ? '.h' : '.nc'
      const filePath = path.join(tenantUploadDir(), `${randomUUID()}${ext}`)
      await fs.promises.writeFile(filePath, data.code.replace(/\r?\n/g, '\r\n'), 'utf8')

      let program: Awaited<ReturnType<typeof addNcVersion>>
      try {
        program = await db.transaction(tx => addNcVersion(tx, {
          routingOperationId, programNo: data.programRef, filePath, userId,
          machineId: data.machineId ?? null, controller: data.controller ?? null, description: data.description,
          notes: data.notes ?? (data.source === 'MANUAL' ? 'Written in the editor — prove out before release' : 'AI-generated — prove out before release'),
        }))
      } catch (err) {
        await fs.promises.unlink(filePath).catch(() => {})
        throw err
      }
      success(res, program, 'NC program saved', 201)
    } catch (err) { next(err) }
  },
}
