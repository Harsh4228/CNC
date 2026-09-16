import { eq, desc, and, count, ilike, or } from 'drizzle-orm'
import { db } from '../config/database'
import {
  drawings, drawingRevisions, ncPrograms, ncProgramVersions,
  ppapDocuments, items, machines, customers,
} from '../db/schema'
import { AppError } from '../middleware/errorHandler'

export const engineeringService = {
  // ─── DRAWINGS ────────────────────────────────────────────────────────────────

  async listDrawings(params: { page?: number; pageSize?: number; itemId?: string; search?: string }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const conditions = []
    if (params.itemId) conditions.push(eq(drawings.itemId, params.itemId))
    if (params.search) {
      const searchCond = or(
        ilike(items.name, `%${params.search}%`),
        ilike(items.code, `%${params.search}%`),
        ilike(drawings.currentRevision, `%${params.search}%`),
      )
      if (searchCond) conditions.push(searchCond)
    }

    const rows = await db
      .select({
        id: drawings.id,
        itemId: drawings.itemId,
        currentRevision: drawings.currentRevision,
        itemName: items.name,
        itemCode: items.code,
        itemDrawingNo: items.drawingNo,
        revisionId: drawingRevisions.id,
        filePath: drawingRevisions.filePath,
        changeNotes: drawingRevisions.changeNotes,
        approvedBy: drawingRevisions.approvedBy,
        approvedAt: drawingRevisions.approvedAt,
        revCreatedAt: drawingRevisions.createdAt,
      })
      .from(drawings)
      .leftJoin(items, eq(drawings.itemId, items.id))
      .leftJoin(drawingRevisions, and(
        eq(drawingRevisions.drawingId, drawings.id),
        eq(drawingRevisions.isCurrent, true),
      ))
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(drawings.id))
      .limit(pageSize)
      .offset(offset)

    const [{ total }] = await db
      .select({ total: count() })
      .from(drawings)
      .leftJoin(items, eq(drawings.itemId, items.id))
      .where(conditions.length ? and(...conditions) : undefined)

    const result = rows.map(r => ({
      id: r.id,
      itemId: r.itemId,
      currentRevision: r.currentRevision,
      item: { name: r.itemName, code: r.itemCode, drawingNo: r.itemDrawingNo },
      currentRevisionData: r.revisionId ? {
        id: r.revisionId,
        filePath: r.filePath,
        changeNotes: r.changeNotes,
        approvedBy: r.approvedBy,
        approvedAt: r.approvedAt,
        createdAt: r.revCreatedAt,
      } : null,
    }))

    return { items: result, total: Number(total), page, pageSize }
  },

  async getDrawing(id: string) {
    const [drawing] = await db
      .select({
        id: drawings.id,
        itemId: drawings.itemId,
        currentRevision: drawings.currentRevision,
        itemName: items.name,
        itemCode: items.code,
        itemDrawingNo: items.drawingNo,
      })
      .from(drawings)
      .leftJoin(items, eq(drawings.itemId, items.id))
      .where(eq(drawings.id, id))
      .limit(1)

    if (!drawing) throw new AppError('Drawing not found', 404)

    const revisions = await db
      .select()
      .from(drawingRevisions)
      .where(eq(drawingRevisions.drawingId, id))
      .orderBy(desc(drawingRevisions.createdAt))

    return {
      id: drawing.id,
      itemId: drawing.itemId,
      currentRevision: drawing.currentRevision,
      item: { name: drawing.itemName, code: drawing.itemCode, drawingNo: drawing.itemDrawingNo },
      revisions,
    }
  },

  async uploadDrawingRevision(params: {
    itemId: string
    revision: string
    changeNotes?: string
    filePath?: string
  }) {
    // Find or create drawing record for this item
    let [drawing] = await db.select().from(drawings).where(eq(drawings.itemId, params.itemId)).limit(1)
    if (!drawing) {
      ;[drawing] = await db.insert(drawings).values({ itemId: params.itemId }).returning()
    }

    // Deactivate previous current revision
    await db.update(drawingRevisions).set({ isCurrent: false }).where(eq(drawingRevisions.drawingId, drawing.id))

    // Insert new revision as current
    const [revision] = await db.insert(drawingRevisions).values({
      drawingId: drawing.id,
      revision: params.revision,
      filePath: params.filePath ?? null,
      changeNotes: params.changeNotes ?? null,
      isCurrent: true,
    }).returning()

    // Update drawing current revision label
    await db.update(drawings).set({ currentRevision: params.revision }).where(eq(drawings.id, drawing.id))

    return { drawing, revision }
  },

  async approveDrawingRevision(revisionId: string, approvedBy: string) {
    const [revision] = await db
      .update(drawingRevisions)
      .set({ approvedBy, approvedAt: new Date() })
      .where(eq(drawingRevisions.id, revisionId))
      .returning()
    if (!revision) throw new AppError('Revision not found', 404)
    return revision
  },

  // ─── NC PROGRAMS ──────────────────────────────────────────────────────────────

  async listNcPrograms(params: { page?: number; pageSize?: number; itemId?: string; machineId?: string; search?: string }) {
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

  async getNcProgram(id: string) {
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
      .select()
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

  async uploadNcProgram(params: {
    itemId: string
    machineId: string
    programNo: string
    description?: string
    notes?: string
    filePath?: string
    createdBy?: string
  }) {
    // Check if program already exists for this item+machine (by programNo)
    let [prog] = await db.select().from(ncPrograms).where(eq(ncPrograms.programNo, params.programNo)).limit(1)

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
      }).returning()

      return { program: prog, version }
    } else {
      // Create new program + first version
      ;[prog] = await db.insert(ncPrograms).values({
        itemId: params.itemId,
        machineId: params.machineId,
        programNo: params.programNo,
        description: params.description ?? null,
        isActive: true,
      }).returning()

      const [version] = await db.insert(ncProgramVersions).values({
        ncProgramId: prog.id,
        version: 1,
        filePath: params.filePath ?? null,
        notes: params.notes ?? null,
        createdBy: params.createdBy ?? null,
        isCurrent: true,
      }).returning()

      return { program: prog, version }
    }
  },

  async setCurrentNcVersion(versionId: string, ncProgramId: string) {
    await db.update(ncProgramVersions).set({ isCurrent: false }).where(eq(ncProgramVersions.ncProgramId, ncProgramId))
    const [version] = await db
      .update(ncProgramVersions)
      .set({ isCurrent: true })
      .where(eq(ncProgramVersions.id, versionId))
      .returning()
    if (!version) throw new AppError('Version not found', 404)
    return version
  },

  // ─── PPAP ────────────────────────────────────────────────────────────────────

  async listPpapDocuments(params: { page?: number; pageSize?: number; itemId?: string; customerId?: string; status?: string }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const conditions = []
    if (params.itemId) conditions.push(eq(ppapDocuments.itemId, params.itemId))
    if (params.customerId) conditions.push(eq(ppapDocuments.customerId, params.customerId))
    if (params.status) conditions.push(eq(ppapDocuments.status, params.status as typeof ppapDocuments.$inferSelect['status']))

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

  async createPpapDocument(data: {
    itemId: string
    customerId: string
    docType: string
    notes?: string
    status?: typeof ppapDocuments.$inferSelect['status']
  }, filePath?: string) {
    const status = data.status ?? 'PENDING'
    const [doc] = await db.insert(ppapDocuments).values({
      itemId: data.itemId,
      customerId: data.customerId,
      docType: data.docType,
      notes: data.notes ?? null,
      filePath: filePath ?? null,
      status,
      submittedAt: (status === 'SUBMITTED' || status === 'APPROVED' || status === 'REJECTED') ? new Date() : null,
    }).returning()
    return doc
  },

  async updatePpapDocument(id: string, data: Partial<typeof ppapDocuments.$inferInsert>, filePath?: string) {
    const updates: Partial<typeof ppapDocuments.$inferInsert> = { ...data }
    if (filePath) updates.filePath = filePath
    if (data.status === 'SUBMITTED' && !data.submittedAt) updates.submittedAt = new Date()
    if (data.status === 'APPROVED' && !data.approvedAt) updates.approvedAt = new Date()

    const [doc] = await db.update(ppapDocuments).set(updates).where(eq(ppapDocuments.id, id)).returning()
    if (!doc) throw new AppError('PPAP document not found', 404)
    return doc
  },
}
