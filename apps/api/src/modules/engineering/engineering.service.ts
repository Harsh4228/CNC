import { eq, desc, and, count, ilike, or, sql, isNull } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  drawings, drawingRevisions, ncPrograms, ncProgramVersions,
  ppapDocuments, items, machines, customers,
  drawingExtractions, drawingDimensions,
} from '@/db/schema'
import { operations, routingOperations, itemRoutings } from '@/db/schema/master.schema'
import { AppError } from '@/middleware/errorHandler'
import { syncItemPrimary, flagRoutingForReview } from './drawingLinks'
import { createRoutingRevision } from '@/modules/master/routingRevisions'
import { extractFromPdf, getRawPdfText } from '@/services/pdfExtract.service'
import { isAiConfigured, extractDrawing, planProcess as aiPlanProcess, generateNcCode as aiGenerateNcCode } from '@/services/ai.service'

type PpapStatus = typeof ppapDocuments.$inferSelect['status']

// Explicit projections — responses carry only what the engineering pages use.
const drawingColumns = {
  id: drawings.id,
  itemId: drawings.itemId,
  drawingNo: drawings.drawingNo,
  title: drawings.title,
  drawingType: drawings.drawingType,
  isPrimary: drawings.isPrimary,
  currentRevision: drawings.currentRevision,
  createdAt: drawings.createdAt,
}

const revisionColumns = {
  id: drawingRevisions.id,
  revision: drawingRevisions.revision,
  filePath: drawingRevisions.filePath,
  changeNotes: drawingRevisions.changeNotes,
  receivedDate: drawingRevisions.receivedDate,
  customerRef: drawingRevisions.customerRef,
  approvedBy: drawingRevisions.approvedBy,
  approvedAt: drawingRevisions.approvedAt,
  isCurrent: drawingRevisions.isCurrent,
  createdAt: drawingRevisions.createdAt,
}

const programColumns = {
  id: ncPrograms.id,
  itemId: ncPrograms.itemId,
  machineId: ncPrograms.machineId,
  programNo: ncPrograms.programNo,
  description: ncPrograms.description,
  isActive: ncPrograms.isActive,
  createdAt: ncPrograms.createdAt,
}

const versionColumns = {
  id: ncProgramVersions.id,
  ncProgramId: ncProgramVersions.ncProgramId,
  version: ncProgramVersions.version,
  filePath: ncProgramVersions.filePath,
  notes: ncProgramVersions.notes,
  isCurrent: ncProgramVersions.isCurrent,
  createdAt: ncProgramVersions.createdAt,
}

const ppapColumns = {
  id: ppapDocuments.id,
  itemId: ppapDocuments.itemId,
  customerId: ppapDocuments.customerId,
  docType: ppapDocuments.docType,
  filePath: ppapDocuments.filePath,
  status: ppapDocuments.status,
  submittedAt: ppapDocuments.submittedAt,
  approvedAt: ppapDocuments.approvedAt,
  notes: ppapDocuments.notes,
}

type DrawingType = typeof drawings.$inferSelect['drawingType']

const assertDrawingNoFree = async (drawingNo: string) => {
  const [dup] = await db.select({ id: drawings.id }).from(drawings).where(eq(drawings.drawingNo, drawingNo)).limit(1)
  if (dup) throw new AppError(`Drawing ${drawingNo} already exists — upload it as a revision instead`, 409)
}

const assertItemExists = async (itemId: string) => {
  const [item] = await db.select({ id: items.id }).from(items).where(eq(items.id, itemId)).limit(1)
  if (!item) throw new AppError('Item not found', 404)
}

export const engineeringService = {
  // ─── DRAWINGS ────────────────────────────────────────────────────────────────

  /** Drawings with their item (and its customer) and current revision. `unassigned` = not linked to an item yet. */
  listDrawings: async (params: { page?: number; pageSize?: number; itemId?: string; unassigned?: boolean; search?: string }) => {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const conditions = []
    if (params.itemId) conditions.push(eq(drawings.itemId, params.itemId))
    if (params.unassigned) conditions.push(isNull(drawings.itemId))
    if (params.search) {
      const term = `%${params.search}%`
      const searchCond = or(ilike(drawings.drawingNo, term), ilike(drawings.title, term), ilike(items.code, term), ilike(items.name, term))
      if (searchCond) conditions.push(searchCond)
    }
    const where = conditions.length ? and(...conditions) : undefined

    const rows = await db
      .select({
        ...drawingColumns,
        itemCode: items.code,
        itemName: items.name,
        customerName: customers.name,
        revisionId: drawingRevisions.id,
        filePath: drawingRevisions.filePath,
        changeNotes: drawingRevisions.changeNotes,
        approvedBy: drawingRevisions.approvedBy,
        approvedAt: drawingRevisions.approvedAt,
        revCreatedAt: drawingRevisions.createdAt,
      })
      .from(drawings)
      .leftJoin(items, eq(drawings.itemId, items.id))
      .leftJoin(customers, eq(items.customerId, customers.id))
      .leftJoin(drawingRevisions, and(eq(drawingRevisions.drawingId, drawings.id), eq(drawingRevisions.isCurrent, true)))
      .where(where)
      .orderBy(desc(drawings.createdAt))
      .limit(pageSize)
      .offset(offset)

    const [{ total }] = await db
      .select({ total: count() })
      .from(drawings)
      .leftJoin(items, eq(drawings.itemId, items.id))
      .where(where)

    const result = rows.map(({ itemCode, itemName, customerName, revisionId, filePath, changeNotes, approvedBy, approvedAt, revCreatedAt, ...d }) => ({
      ...d,
      item: d.itemId ? { id: d.itemId, code: itemCode, name: itemName, customerName } : null,
      currentRevisionData: revisionId ? {
        id: revisionId, filePath, changeNotes, approvedBy, approvedAt, createdAt: revCreatedAt,
      } : null,
    }))

    return { items: result, total: Number(total), page, pageSize }
  },

  getDrawing: async (id: string) => {
    const [drawing] = await db
      .select({ ...drawingColumns, itemCode: items.code, itemName: items.name, customerName: customers.name })
      .from(drawings)
      .leftJoin(items, eq(drawings.itemId, items.id))
      .leftJoin(customers, eq(items.customerId, customers.id))
      .where(eq(drawings.id, id))
      .limit(1)
    if (!drawing) throw new AppError('Drawing not found', 404)

    const revisions = await db.select(revisionColumns).from(drawingRevisions)
      .where(eq(drawingRevisions.drawingId, id))
      .orderBy(desc(drawingRevisions.createdAt))
    const { itemCode, itemName, customerName, ...rest } = drawing
    const result = {
      ...rest,
      item: rest.itemId ? { id: rest.itemId, code: itemCode, name: itemName, customerName } : null,
      revisions,
    }
    return result
  },

  /**
   * The single upload entry point (Drawings page and item page).
   * - New drawing: registers it with its first revision; optionally assigned to an item (else Unassigned).
   * - Revision (`isRevision`): adds a new current revision to an existing drawing; a new revision of a
   *   primary drawing flags the item's routing for review.
   * The file is mandatory in both cases.
   */
  uploadDrawing: async (params: {
    isRevision?: boolean
    drawingId?: string | null
    drawingNo?: string | null
    title?: string | null
    drawingType?: DrawingType
    itemId?: string | null
    isPrimary?: boolean
    revision: string
    changeNotes?: string | null
    receivedDate?: Date | null
    customerRef?: string | null
    filePath?: string
  }) => {
    if (!params.filePath) throw new AppError('Attach the drawing file', 422)
    const revisionValues = {
      revision: params.revision,
      filePath: params.filePath,
      changeNotes: params.changeNotes ?? null,
      receivedDate: params.receivedDate ?? null,
      customerRef: params.customerRef ?? null,
      isCurrent: true,
    }

    if (params.isRevision) {
      const [drawing] = await db.select(drawingColumns).from(drawings).where(eq(drawings.id, params.drawingId!)).limit(1)
      if (!drawing) throw new AppError('Drawing not found', 404)
      if (params.itemId && drawing.itemId !== params.itemId) throw new AppError('That drawing does not belong to the selected item', 422)
      const [dupRev] = await db.select({ id: drawingRevisions.id }).from(drawingRevisions)
        .where(and(eq(drawingRevisions.drawingId, drawing.id), sql`lower(${drawingRevisions.revision}) = lower(${params.revision})`))
        .limit(1)
      if (dupRev) throw new AppError(`Revision ${params.revision} already exists for ${drawing.drawingNo}`, 409)

      await db.transaction(async (tx) => {
        await tx.update(drawingRevisions).set({ isCurrent: false }).where(eq(drawingRevisions.drawingId, drawing.id))
        await tx.insert(drawingRevisions).values({ ...revisionValues, drawingId: drawing.id })
        await tx.update(drawings).set({ currentRevision: params.revision }).where(eq(drawings.id, drawing.id))
        if (drawing.itemId && drawing.isPrimary) await flagRoutingForReview(tx, drawing.itemId)
      })
      return engineeringService.getDrawing(drawing.id)
    }

    if (!params.drawingNo) throw new AppError('Drawing no is required', 422)
    await assertDrawingNoFree(params.drawingNo)
    if (params.itemId) await assertItemExists(params.itemId)

    const drawingId = await db.transaction(async (tx) => {
      const [drawing] = await tx.insert(drawings).values({
        drawingNo: params.drawingNo!,
        title: params.title ?? null,
        drawingType: params.drawingType ?? 'PART',
        itemId: params.itemId ?? null,
        currentRevision: params.revision,
      }).returning({ id: drawings.id })
      await tx.insert(drawingRevisions).values({ ...revisionValues, drawingId: drawing.id })
      if (params.itemId) {
        await syncItemPrimary(tx, params.itemId, params.isPrimary ? drawing.id : undefined)
        await flagRoutingForReview(tx, params.itemId)
      }
      return drawing.id
    })
    return engineeringService.getDrawing(drawingId)
  },

  /**
   * Edits drawing details and its item link. `itemId: null` returns it to Unassigned; refused when it is
   * the item's only drawing (every item needs one). `isPrimary: true` makes it the item's primary drawing.
   */
  updateDrawing: async (id: string, params: {
    drawingNo?: string
    title?: string | null
    drawingType?: DrawingType
    itemId?: string | null
    isPrimary?: boolean
  }) => {
    const [drawing] = await db.select(drawingColumns).from(drawings).where(eq(drawings.id, id)).limit(1)
    if (!drawing) throw new AppError('Drawing not found', 404)
    if (params.drawingNo && params.drawingNo !== drawing.drawingNo) await assertDrawingNoFree(params.drawingNo)
    if (params.itemId) await assertItemExists(params.itemId)

    const newItemId = params.itemId === undefined ? drawing.itemId : params.itemId
    const itemChanged = newItemId !== drawing.itemId
    if (itemChanged && drawing.itemId) {
      const [{ n }] = await db.select({ n: count() }).from(drawings).where(eq(drawings.itemId, drawing.itemId))
      if (Number(n) <= 1) throw new AppError('This is the only drawing of its item. Add another drawing to that item before moving it', 422)
    }

    await db.transaction(async (tx) => {
      await tx.update(drawings).set({
        drawingNo: params.drawingNo,
        title: params.title,
        drawingType: params.drawingType,
        itemId: newItemId,
        ...(itemChanged ? { isPrimary: false } : {}),
      }).where(eq(drawings.id, id))
      if (itemChanged && drawing.itemId) {
        await syncItemPrimary(tx, drawing.itemId)
        await flagRoutingForReview(tx, drawing.itemId)
      }
      if (newItemId) {
        await syncItemPrimary(tx, newItemId, params.isPrimary ? id : undefined)
        await flagRoutingForReview(tx, newItemId)
      }
    })
    return engineeringService.getDrawing(id)
  },

  approveDrawingRevision: async (revisionId: string, approvedBy: string) => {
    const [revision] = await db
      .update(drawingRevisions)
      .set({ approvedBy, approvedAt: new Date() })
      .where(eq(drawingRevisions.id, revisionId))
      .returning(revisionColumns)
    if (!revision) throw new AppError('Revision not found', 404)
    return revision
  },

  // ─── NC PROGRAMS ──────────────────────────────────────────────────────────────

  listNcPrograms: async (params: { page?: number; pageSize?: number; itemId?: string; machineId?: string; search?: string }) => {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const conditions = [eq(ncPrograms.isActive, true)]
    if (params.itemId) conditions.push(eq(ncPrograms.itemId, params.itemId))
    if (params.machineId) conditions.push(eq(ncPrograms.machineId, params.machineId))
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
      .where(and(...conditions))
      .orderBy(desc(ncPrograms.createdAt))
      .limit(pageSize)
      .offset(offset)

    const [{ total }] = await db
      .select({ total: count() })
      .from(ncPrograms)
      .leftJoin(items, eq(ncPrograms.itemId, items.id))
      .where(and(...conditions))

    const result = rows.map(r => ({
      id: r.id,
      itemId: r.itemId,
      machineId: r.machineId,
      programNo: r.programNo,
      description: r.description,
      isActive: r.isActive,
      createdAt: r.createdAt,
      item: { name: r.itemName, code: r.itemCode },
      machine: { name: r.machineName, code: r.machineCode },
      currentVersion: r.versionId ? {
        id: r.versionId,
        version: r.version,
        filePath: r.versionFilePath,
        notes: r.versionNotes,
        createdAt: r.versionCreatedAt,
      } : null,
    }))

    return { items: result, total: Number(total), page, pageSize }
  },

  getNcProgram: async (id: string) => {
    const [prog] = await db
      .select({
        id: ncPrograms.id,
        itemId: ncPrograms.itemId,
        machineId: ncPrograms.machineId,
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

    return {
      id: prog.id,
      itemId: prog.itemId,
      machineId: prog.machineId,
      programNo: prog.programNo,
      description: prog.description,
      isActive: prog.isActive,
      createdAt: prog.createdAt,
      item: { name: prog.itemName, code: prog.itemCode },
      machine: { name: prog.machineName, code: prog.machineCode },
      versions,
    }
  },

  uploadNcProgram: async (params: {
    itemId: string
    machineId: string
    programNo: string
    description?: string | null
    notes?: string | null
    filePath?: string
    createdBy?: string
  }) => {
    // Check if program already exists for this item+machine (by programNo)
    let [prog] = await db.select(programColumns).from(ncPrograms).where(eq(ncPrograms.programNo, params.programNo)).limit(1)

    if (prog) {
      // Add a new version to existing program
      const [latest] = await db
        .select({ version: ncProgramVersions.version })
        .from(ncProgramVersions)
        .where(eq(ncProgramVersions.ncProgramId, prog.id))
        .orderBy(desc(ncProgramVersions.version))
        .limit(1)

      const nextVersion = (latest?.version ?? 0) + 1

      await db.update(ncProgramVersions).set({ isCurrent: false }).where(eq(ncProgramVersions.ncProgramId, prog.id))

      const [version] = await db.insert(ncProgramVersions).values({
        ncProgramId: prog.id,
        version: nextVersion,
        filePath: params.filePath ?? null,
        notes: params.notes ?? null,
        createdBy: params.createdBy ?? null,
        isCurrent: true,
      }).returning(versionColumns)

      return { program: prog, version }
    } else {
      // Create new program + first version
      ;[prog] = await db.insert(ncPrograms).values({
        itemId: params.itemId,
        machineId: params.machineId,
        programNo: params.programNo,
        description: params.description ?? null,
        isActive: true,
      }).returning(programColumns)

      const [version] = await db.insert(ncProgramVersions).values({
        ncProgramId: prog.id,
        version: 1,
        filePath: params.filePath ?? null,
        notes: params.notes ?? null,
        createdBy: params.createdBy ?? null,
        isCurrent: true,
      }).returning(versionColumns)

      return { program: prog, version }
    }
  },

  setCurrentNcVersion: async (versionId: string, ncProgramId: string) => {
    // The version must belong to the program in the URL — otherwise we'd clear this
    // program's current version and flag another program's version as current.
    const [exists] = await db
      .select({ id: ncProgramVersions.id })
      .from(ncProgramVersions)
      .where(and(eq(ncProgramVersions.id, versionId), eq(ncProgramVersions.ncProgramId, ncProgramId)))
      .limit(1)
    if (!exists) throw new AppError('Version not found', 404)

    return db.transaction(async tx => {
      await tx.update(ncProgramVersions).set({ isCurrent: false }).where(eq(ncProgramVersions.ncProgramId, ncProgramId))
      const [version] = await tx
        .update(ncProgramVersions)
        .set({ isCurrent: true })
        .where(eq(ncProgramVersions.id, versionId))
        .returning(versionColumns)
      return version
    })
  },

  // ─── PPAP ────────────────────────────────────────────────────────────────────

  listPpapDocuments: async (params: { page?: number; pageSize?: number; itemId?: string; customerId?: string; status?: PpapStatus }) => {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const conditions = []
    if (params.itemId) conditions.push(eq(ppapDocuments.itemId, params.itemId))
    if (params.customerId) conditions.push(eq(ppapDocuments.customerId, params.customerId))
    if (params.status) conditions.push(eq(ppapDocuments.status, params.status))

    const rows = await db
      .select({
        id: ppapDocuments.id,
        itemId: ppapDocuments.itemId,
        customerId: ppapDocuments.customerId,
        docType: ppapDocuments.docType,
        filePath: ppapDocuments.filePath,
        status: ppapDocuments.status,
        submittedAt: ppapDocuments.submittedAt,
        approvedAt: ppapDocuments.approvedAt,
        notes: ppapDocuments.notes,
        itemName: items.name,
        itemCode: items.code,
        customerName: customers.name,
        customerCode: customers.code,
      })
      .from(ppapDocuments)
      .leftJoin(items, eq(ppapDocuments.itemId, items.id))
      .leftJoin(customers, eq(ppapDocuments.customerId, customers.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(ppapDocuments.id))
      .limit(pageSize)
      .offset(offset)

    const [{ total }] = await db
      .select({ total: count() })
      .from(ppapDocuments)
      .where(conditions.length ? and(...conditions) : undefined)

    const result = rows.map(r => ({
      id: r.id,
      itemId: r.itemId,
      customerId: r.customerId,
      docType: r.docType,
      filePath: r.filePath,
      status: r.status,
      submittedAt: r.submittedAt,
      approvedAt: r.approvedAt,
      notes: r.notes,
      item: { name: r.itemName, code: r.itemCode },
      customer: { name: r.customerName, code: r.customerCode },
    }))

    return { items: result, total: Number(total), page, pageSize }
  },

  createPpapDocument: async (data: {
    itemId: string
    customerId: string
    docType: string
    notes?: string | null
    status?: PpapStatus
  }, filePath?: string) => {
    const status = data.status ?? 'PENDING'
    const [doc] = await db.insert(ppapDocuments).values({
      itemId: data.itemId,
      customerId: data.customerId,
      docType: data.docType,
      notes: data.notes ?? null,
      filePath: filePath ?? null,
      status,
      submittedAt: (status === 'SUBMITTED' || status === 'APPROVED' || status === 'REJECTED') ? new Date() : null,
    }).returning(ppapColumns)
    return doc
  },

  updatePpapDocument: async (
    id: string,
    data: Partial<{ itemId: string; customerId: string; docType: string; status: PpapStatus; notes: string | null }>,
    filePath?: string,
  ) => {
    const updates: Partial<typeof ppapDocuments.$inferInsert> = { ...data }
    if (filePath) updates.filePath = filePath
    if (data.status === 'SUBMITTED') updates.submittedAt = new Date()
    if (data.status === 'APPROVED') updates.approvedAt = new Date()
    if (Object.keys(updates).length === 0) throw new AppError('Nothing to update', 400)

    const [doc] = await db.update(ppapDocuments).set(updates).where(eq(ppapDocuments.id, id)).returning(ppapColumns)
    if (!doc) throw new AppError('PPAP document not found', 404)
    return doc
  },

  // ─── DRAWING EXTRACTION ───────────────────────────────────────────────────────

  extractRevisionDimensions: async (revisionId: string) => {
    // Load revision to get file path
    const [rev] = await db
      .select({ id: drawingRevisions.id, filePath: drawingRevisions.filePath })
      .from(drawingRevisions)
      .where(eq(drawingRevisions.id, revisionId))
      .limit(1)

    if (!rev) throw new AppError('Drawing revision not found', 404)
    if (!rev.filePath) throw new AppError('No file attached to this revision', 400)

    // Run extraction: use AI when configured, fall back to regex parser
    let extracted
    if (isAiConfigured()) {
      try {
        const rawText = await getRawPdfText(rev.filePath)
        const aiResult = await extractDrawing(rawText)
        extracted = {
          titleBlock: aiResult.titleBlock,
          dimensions: aiResult.dimensions.map(d => ({
            ...d,
            gdtSymbol: d.gdtSymbol ?? undefined,
            datumReference: d.datumReference ?? undefined,
            notes: d.notes ?? undefined,
          })),
          balloonNumbers: aiResult.dimensions.map(d => d.balloonNo).filter(Boolean) as string[],
          notes: [],
          generalTolerance: aiResult.generalTolerance ?? undefined,
          unit: aiResult.unit ?? 'mm',
          pageCount: 1,
        }
      } catch (aiErr: any) {
        console.warn('[AI extraction failed, falling back to regex]', aiErr.message)
        extracted = await extractFromPdf(rev.filePath)
      }
    } else {
      extracted = await extractFromPdf(rev.filePath)
    }

    return db.transaction(async tx => {
      // Upsert extraction record (one per revision)
      await tx
        .delete(drawingExtractions)
        .where(eq(drawingExtractions.revisionId, revisionId))

      const [extraction] = await tx.insert(drawingExtractions).values({
        revisionId,
        documentNo: extracted.titleBlock.documentNo ?? null,
        drawingNo: extracted.titleBlock.drawingNo ?? null,
        drawingTitle: extracted.titleBlock.title ?? null,
        drawnBy: extracted.titleBlock.drawnBy ?? null,
        checkedBy: extracted.titleBlock.checkedBy ?? null,
        approvedByName: extracted.titleBlock.approvedBy ?? null,
        issueDate: extracted.titleBlock.issueDate ?? null,
        issueNo: extracted.titleBlock.issueNo ?? null,
        material: extracted.titleBlock.material ?? null,
        scale: extracted.titleBlock.scale ?? null,
        company: extracted.titleBlock.company ?? null,
        unit: extracted.unit,
        generalTolerance: extracted.generalTolerance ?? null,
        balloonCount: extracted.balloonNumbers.length,
        notes: extracted.notes.length ? JSON.stringify(extracted.notes) : null,
        pageCount: extracted.pageCount,
        extractedAt: new Date(),
      }).returning()

      // Remove previous auto-extracted dimensions (keep manually created ones)
      await tx
        .delete(drawingDimensions)
        .where(eq(drawingDimensions.revisionId, revisionId))

      // Insert extracted dimensions
      if (extracted.dimensions.length > 0) {
        await tx.insert(drawingDimensions).values(
          extracted.dimensions.map((d: any) => ({
            revisionId,
            balloonNo: d.balloonNo ?? null,
            dimensionName: d.dimensionName,
            dimensionType: d.dimensionType,
            nominalValue: d.nominalValue ?? null,
            tolerancePlus: d.tolerancePlus ?? null,
            toleranceMinus: d.toleranceMinus ?? null,
            unit: d.unit,
            gdtSymbol: d.gdtSymbol ?? null,
            datumReference: d.datumReference ?? null,
            isCritical: d.isCritical ?? false,
            notes: d.notes ?? null,
          }))
        )
      }

      // Also create placeholder dimensions for any balloon numbers not yet covered
      const coveredBalloons = new Set(extracted.dimensions.map(d => d.balloonNo).filter(Boolean))
      const uncoveredBalloons = extracted.balloonNumbers.filter(b => !coveredBalloons.has(b))

      if (uncoveredBalloons.length > 0) {
        await tx.insert(drawingDimensions).values(
          uncoveredBalloons.map(b => ({
            revisionId,
            balloonNo: b,
            dimensionName: `Balloon ${b}`,
            dimensionType: 'OTHER' as const,
            unit: 'mm',
          }))
        )
      }

      const dims = await tx
        .select()
        .from(drawingDimensions)
        .where(eq(drawingDimensions.revisionId, revisionId))
        .orderBy(drawingDimensions.balloonNo, drawingDimensions.dimensionName)

      return { extraction, dimensions: dims, balloonNumbers: extracted.balloonNumbers }
    })
  },

  getRevisionExtraction: async (revisionId: string) => {
    const [extraction] = await db
      .select()
      .from(drawingExtractions)
      .where(eq(drawingExtractions.revisionId, revisionId))
      .limit(1)

    const dims = await db
      .select({
        id: drawingDimensions.id,
        revisionId: drawingDimensions.revisionId,
        balloonNo: drawingDimensions.balloonNo,
        dimensionName: drawingDimensions.dimensionName,
        dimensionType: drawingDimensions.dimensionType,
        isParametric: drawingDimensions.isParametric,
        sizeVariant: drawingDimensions.sizeVariant,
        sapCode: drawingDimensions.sapCode,
        nominalValue: drawingDimensions.nominalValue,
        tolerancePlus: drawingDimensions.tolerancePlus,
        toleranceMinus: drawingDimensions.toleranceMinus,
        unit: drawingDimensions.unit,
        gdtSymbol: drawingDimensions.gdtSymbol,
        datumReference: drawingDimensions.datumReference,
        isCritical: drawingDimensions.isCritical,
        standardReference: drawingDimensions.standardReference,
        notes: drawingDimensions.notes,
        routingOperationId: drawingDimensions.routingOperationId,
        createdAt: drawingDimensions.createdAt,
        updatedAt: drawingDimensions.updatedAt,
        // Routing operation fields
        ropSequence: routingOperations.sequence,
        ropMachineType: routingOperations.machineType,
        ropOperationId: routingOperations.operationId,
        opName: operations.name,
        opCode: operations.code,
      })
      .from(drawingDimensions)
      .leftJoin(routingOperations, eq(drawingDimensions.routingOperationId, routingOperations.id))
      .leftJoin(operations, eq(routingOperations.operationId, operations.id))
      .where(eq(drawingDimensions.revisionId, revisionId))
      .orderBy(drawingDimensions.balloonNo, drawingDimensions.dimensionName)

    return {
      extraction: extraction ?? null,
      dimensions: dims.map(d => ({
        id: d.id,
        revisionId: d.revisionId,
        balloonNo: d.balloonNo,
        dimensionName: d.dimensionName,
        dimensionType: d.dimensionType,
        isParametric: d.isParametric,
        sizeVariant: d.sizeVariant,
        sapCode: d.sapCode,
        nominalValue: d.nominalValue,
        tolerancePlus: d.tolerancePlus,
        toleranceMinus: d.toleranceMinus,
        unit: d.unit,
        gdtSymbol: d.gdtSymbol,
        datumReference: d.datumReference,
        isCritical: d.isCritical,
        standardReference: d.standardReference,
        notes: d.notes,
        routingOperationId: d.routingOperationId,
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
        routingOperation: d.routingOperationId ? {
          id: d.routingOperationId,
          sequence: d.ropSequence,
          machineType: d.ropMachineType,
          operation: d.ropOperationId ? { id: d.ropOperationId, name: d.opName, code: d.opCode } : null,
        } : null,
      })),
    }
  },

  updateDimension: async (
    id: string,
    data: Partial<{
      balloonNo: string | null
      dimensionName: string
      dimensionType: typeof drawingDimensions.$inferSelect['dimensionType']
      isParametric: boolean
      sizeVariant: string | null
      sapCode: string | null
      nominalValue: string | null
      tolerancePlus: string | null
      toleranceMinus: string | null
      unit: string
      gdtSymbol: string | null
      datumReference: string | null
      isCritical: boolean
      standardReference: string | null
      notes: string | null
      routingOperationId: string | null
    }>,
  ) => {
    if (Object.keys(data).length === 0) throw new AppError('Nothing to update', 400)

    const [dim] = await db
      .update(drawingDimensions)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(drawingDimensions.id, id))
      .returning()

    if (!dim) throw new AppError('Dimension not found', 404)
    return dim
  },

  deleteDimension: async (id: string) => {
    const [dim] = await db
      .delete(drawingDimensions)
      .where(eq(drawingDimensions.id, id))
      .returning({ id: drawingDimensions.id })
    if (!dim) throw new AppError('Dimension not found', 404)
    return dim
  },

  // ─── AI: PLAN PROCESS ────────────────────────────────────────────────────────

  /**
   * Uses Claude to analyze extracted dimensions and suggest a routing (process plan).
   * Returns suggested operations with their dimension groupings.
   * The caller (controller) can then create the routing + assign dimensions.
   */
  planProcessForRevision: async (revisionId: string) => {
    if (!isAiConfigured()) throw new AppError('AI not configured. Add ANTHROPIC_API_KEY to .env', 503)

    // Get extraction + dimensions + item info
    const [extraction] = await db
      .select()
      .from(drawingExtractions)
      .where(eq(drawingExtractions.revisionId, revisionId))
      .limit(1)

    const [revInfo] = await db
      .select({
        itemId: drawings.itemId,
        itemName: items.name,
        material: items.materialSpec,
      })
      .from(drawingRevisions)
      .leftJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
      .leftJoin(items, eq(drawings.itemId, items.id))
      .where(eq(drawingRevisions.id, revisionId))
      .limit(1)

    const dims = await db
      .select({
        id: drawingDimensions.id,
        balloonNo: drawingDimensions.balloonNo,
        dimensionName: drawingDimensions.dimensionName,
        dimensionType: drawingDimensions.dimensionType,
        nominalValue: drawingDimensions.nominalValue,
        tolerancePlus: drawingDimensions.tolerancePlus,
        toleranceMinus: drawingDimensions.toleranceMinus,
        unit: drawingDimensions.unit,
        isCritical: drawingDimensions.isCritical,
      })
      .from(drawingDimensions)
      .where(eq(drawingDimensions.revisionId, revisionId))

    if (dims.length === 0) throw new AppError('No dimensions extracted yet. Extract the drawing first.', 400)

    const plan = await aiPlanProcess({
      itemName: revInfo?.itemName ?? 'Unknown Part',
      material: revInfo?.material ?? extraction?.material ?? 'Steel',
      dimensions: dims,
      generalTolerance: extraction?.generalTolerance,
    })

    return {
      ...plan,
      revisionId,
      itemId: revInfo?.itemId,
      dimensions: dims,
    }
  },

  /**
   * After user confirms the process plan:
   * 1. Creates the item's next routing revision (numeric, becomes active; same rules as "New Routing")
   * 2. Creates routing operations from the plan
   * 3. Assigns each dimension to its routing operation
   * The item is taken from the drawing; the drawing must already belong to an item.
   */
  confirmProcessPlan: async (params: {
    revisionId: string
    /** Ignored: the item comes from the drawing (kept for older clients) */
    itemId?: string
    /** Ignored: routing revisions are numbered automatically (kept for older clients) */
    revision?: string
    createdBy?: string | null
    operations: Array<{
      sequence: number
      operationName: string
      machineType: string
      setupTimeMin?: number
      cycleTimeMin?: number
      dimensionBalloonNos: string[]
      fixtureNote?: string
      qualityCheckType?: string
    }>
    operationMasterMap: Record<string, string>  // operationName → operationId from master
  }) => {
    const { revisionId, operations: ops, operationMasterMap } = params

    const [rev] = await db
      .select({ itemId: drawings.itemId, isPrimary: drawings.isPrimary, isCurrent: drawingRevisions.isCurrent })
      .from(drawingRevisions)
      .innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
      .where(eq(drawingRevisions.id, revisionId))
      .limit(1)
    if (!rev) throw new AppError('Drawing revision not found', 404)
    if (!rev.itemId) throw new AppError('Assign this drawing to an item before creating its routing', 422)
    const unmapped = ops.filter(op => !operationMasterMap?.[op.operationName]).map(op => op.operationName)
    if (unmapped.length) {
      throw new AppError(`Map these operations to the Operations master first: ${[...new Set(unmapped)].join(', ')}`, 422)
    }
    const itemId = rev.itemId

    return db.transaction(async tx => {
      const routing = await createRoutingRevision(tx, {
        itemId,
        createdBy: params.createdBy ?? null,
        // Built for this revision when it is the primary drawing's current one; otherwise the primary's
        drawingRevisionId: rev.isPrimary && rev.isCurrent ? revisionId : undefined,
        operations: ops.map(op => ({
          sequence: op.sequence,
          operationId: operationMasterMap[op.operationName],
          machineType: op.machineType,
          setupTimeMin: op.setupTimeMin?.toString(),
          cycleTimeMin: op.cycleTimeMin?.toString(),
          fixtureCode: op.fixtureNote ?? null,
          qualityCheckType: op.qualityCheckType ?? null,
          isExternal: false,
        })) as Parameters<typeof createRoutingRevision>[1]['operations'],
      })

      // Assign dimensions: for each operation, update dimensions with matching balloon nos
      for (let i = 0; i < ops.length; i++) {
        const op = ops[i]
        const routingOpId = routing.stepIds[i]
        if (!op.dimensionBalloonNos?.length) continue

        for (const balloonNo of op.dimensionBalloonNos) {
          await tx
            .update(drawingDimensions)
            .set({ routingOperationId: routingOpId })
            .where(
              and(
                eq(drawingDimensions.revisionId, revisionId),
                eq(drawingDimensions.balloonNo, balloonNo)
              )
            )
        }
      }

      return routing
    })
  },

  // ─── AI: GENERATE NC CODE ─────────────────────────────────────────────────────

  generateNcCodeForOperation: async (routingOperationId: string) => {
    if (!isAiConfigured()) throw new AppError('AI not configured. Add ANTHROPIC_API_KEY to .env', 503)

    // Get operation details
    const [op] = await db
      .select({
        id: routingOperations.id,
        sequence: routingOperations.sequence,
        machineType: routingOperations.machineType,
        cuttingSpeedMmin: routingOperations.cuttingSpeedMmin,
        feedMmRev: routingOperations.feedMmRev,
        depthOfCutMm: routingOperations.depthOfCutMm,
        spindleRpm: routingOperations.spindleRpm,
        coolantType: routingOperations.coolantType,
        fixtureCode: routingOperations.fixtureCode,
        workInstructions: routingOperations.workInstructions,
        ncProgramRef: routingOperations.ncProgramRef,
        operationName: operations.name,
        itemName: items.name,
        material: items.materialSpec,
        routingId: routingOperations.routingId,
      })
      .from(routingOperations)
      .leftJoin(operations, eq(routingOperations.operationId, operations.id))
      .leftJoin(itemRoutings, eq(routingOperations.routingId, itemRoutings.id))
      .leftJoin(items, eq(itemRoutings.itemId, items.id))
      .where(eq(routingOperations.id, routingOperationId))
      .limit(1)

    if (!op) throw new AppError('Routing operation not found', 404)

    // Get dimensions linked to this operation
    const dims = await db
      .select({
        balloonNo: drawingDimensions.balloonNo,
        dimensionName: drawingDimensions.dimensionName,
        dimensionType: drawingDimensions.dimensionType,
        nominalValue: drawingDimensions.nominalValue,
        tolerancePlus: drawingDimensions.tolerancePlus,
        toleranceMinus: drawingDimensions.toleranceMinus,
        unit: drawingDimensions.unit,
        isCritical: drawingDimensions.isCritical,
      })
      .from(drawingDimensions)
      .where(eq(drawingDimensions.routingOperationId, routingOperationId))

    const ncResult = await aiGenerateNcCode({
      programNo: op.ncProgramRef ?? `O${String(op.sequence).padStart(4, '0')}`,
      operationName: op.operationName ?? 'Operation',
      machineType: op.machineType ?? 'VMC',
      controller: 'FANUC',
      itemName: op.itemName ?? 'Part',
      material: op.material ?? 'Steel',
      dimensions: dims,
      cuttingSpeedMmin: op.cuttingSpeedMmin ? Number(op.cuttingSpeedMmin) : null,
      feedMmRev: op.feedMmRev ? Number(op.feedMmRev) : null,
      depthOfCutMm: op.depthOfCutMm ? Number(op.depthOfCutMm) : null,
      spindleRpm: op.spindleRpm,
      coolantType: op.coolantType,
      fixtureCode: op.fixtureCode,
      workInstructions: op.workInstructions,
    })

    return { ...ncResult, operationId: routingOperationId, dimensionCount: dims.length }
  },

  createDimension: async (data: {
    revisionId: string
    balloonNo?: string | null
    dimensionName: string
    dimensionType: typeof drawingDimensions.$inferSelect['dimensionType']
    isParametric?: boolean
    sizeVariant?: string | null
    sapCode?: string | null
    nominalValue?: string | null
    tolerancePlus?: string | null
    toleranceMinus?: string | null
    unit?: string
    gdtSymbol?: string | null
    datumReference?: string | null
    isCritical?: boolean
    standardReference?: string | null
    notes?: string | null
    routingOperationId?: string | null
  }) => {
    const [dim] = await db.insert(drawingDimensions).values({
      revisionId: data.revisionId,
      balloonNo: data.balloonNo ?? null,
      dimensionName: data.dimensionName,
      dimensionType: data.dimensionType,
      isParametric: data.isParametric ?? false,
      sizeVariant: data.sizeVariant ?? null,
      sapCode: data.sapCode ?? null,
      nominalValue: data.nominalValue ?? null,
      tolerancePlus: data.tolerancePlus ?? null,
      toleranceMinus: data.toleranceMinus ?? null,
      unit: data.unit ?? 'mm',
      gdtSymbol: data.gdtSymbol ?? null,
      datumReference: data.datumReference ?? null,
      isCritical: data.isCritical ?? false,
      standardReference: data.standardReference ?? null,
      notes: data.notes ?? null,
      routingOperationId: data.routingOperationId ?? null,
    }).returning()
    return dim
  },
}
