import { tableQueryFor } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import path from 'path'
import { eq, desc, and, count, ilike, or, sql, isNull, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawings, drawingRevisions, items, vendors, itemRoutings, routingOperations, ncPrograms, quotationItems, soItems } from '@/db/schema'
import { deleteTrackedFile } from '@/platform/uploads'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { writeAudit } from '@/services/auditLog'
import { syncItemPrimary } from '../drawingLinks'
import { followPrimaryRevision, discardRevisionRoutings } from '@/modules/master/revisionRoutings'
import { measureModel } from '@/services/model3d'

/** 3D model files a revision can carry */
const MODEL_EXTENSIONS = ['.step', '.stp', '.igs', '.iges', '.stl', '.obj', '.x_t', '.x_b', '.xmt_txt', '.xmt_bin', '.sldprt', '.sldasm', '.par', '.psm', '.ipt', '.iam', '.catpart', '.catproduct', '.prt', '.zip']
import { assertDimensionsVerified } from '../drawingQuality'
import {
  drawingColumns, revisionColumns,
  type ListDrawingsParams, type UploadDrawingParams, type UpdateDrawingParams,
} from '../engineering.types'
import { q } from '../engineering.helpers'

const assertDrawingNoFree = async (drawingNo: string) => {
  const [dup] = await db.select({ id: drawings.id }).from(drawings).where(eq(drawings.drawingNo, drawingNo)).limit(1)
  if (dup) throw new AppError(`Drawing ${drawingNo} already exists — upload it as a revision instead`, 409)
}

const assertItemExists = async (itemId: string) => {
  const [item] = await db.select({ id: items.id }).from(items).where(eq(items.id, itemId)).limit(1)
  if (!item) throw new AppError('Item not found', 404)
}

/** A drawing with its item (and its customer) and every revision. */
const findDrawing = async (id: string) => {
  const [drawing] = await db
    .select({ ...drawingColumns, itemCode: items.code, itemName: items.name, customerName: vendors.name })
    .from(drawings)
    .leftJoin(items, eq(drawings.itemId, items.id))
    .leftJoin(vendors, eq(items.customerId, vendors.id))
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
}

export const drawingController = {
  /** Drawings with their item (and its customer) and current revision. `unassigned` = not linked to an item yet. */
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, {
        id: drawings.id, itemId: drawings.itemId, drawingNo: drawings.drawingNo, title: drawings.title,
        drawingType: drawings.drawingType, isPrimary: drawings.isPrimary, currentRevision: drawings.currentRevision, createdAt: drawings.createdAt,
        'item.name': items.name, 'item.code': items.code,
      }, drawings.id)
      const params = q<ListDrawingsParams>(req)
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
      const where = tq.whereWith(conditions.length ? and(...conditions) : undefined)

      const rows = await db
        .select({
          ...drawingColumns,
          itemCode: items.code,
          itemName: items.name,
          customerName: vendors.name,
          revisionId: drawingRevisions.id,
          filePath: drawingRevisions.filePath,
          modelFilePath: drawingRevisions.modelFilePath,
          changeNotes: drawingRevisions.changeNotes,
          approvedBy: drawingRevisions.approvedBy,
          approvedAt: drawingRevisions.approvedAt,
          revCreatedAt: drawingRevisions.createdAt,
        })
        .from(drawings)
        .leftJoin(items, eq(drawings.itemId, items.id))
        .leftJoin(vendors, eq(items.customerId, vendors.id))
        .leftJoin(drawingRevisions, and(eq(drawingRevisions.drawingId, drawings.id), eq(drawingRevisions.isCurrent, true)))
        .where(where)
        .orderBy(...tq.orderBy(desc(drawings.createdAt)))
        .limit(pageSize)
        .offset(offset)

      const [{ total }] = await db
        .select({ total: count() })
        .from(drawings)
        .leftJoin(items, eq(drawings.itemId, items.id))
        .where(where)

      const result = rows.map(({ itemCode, itemName, customerName, revisionId, filePath, modelFilePath, changeNotes, approvedBy, approvedAt, revCreatedAt, ...d }) => ({
        ...d,
        item: d.itemId ? { id: d.itemId, code: itemCode, name: itemName, customerName } : null,
        currentRevisionData: revisionId ? {
          id: revisionId, filePath, modelFilePath, changeNotes, approvedBy, approvedAt, createdAt: revCreatedAt,
        } : null,
      }))

      success(res, { items: result, total: Number(total), page, pageSize })
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await findDrawing(req.params.id))
    } catch (err) { next(err) }
  },

  /**
   * New drawing or new revision (multipart, file required) — the single upload entry point (Drawings page and item page).
   * - New drawing: registers it with its first revision; optionally assigned to an item (else Unassigned).
   * - Revision (`isRevision`): adds a new current revision to an existing drawing; a new revision of a
   *   primary drawing flags the item's routing for review.
   * The file is mandatory in both cases.
   */
  upload: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const params = { ...req.body, filePath: req.file?.path } as UploadDrawingParams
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
          // Package rule: a new finish revision is made from the same casting as the previous one until changed
          const [prev] = await tx.select({ castingRevisionId: drawingRevisions.castingRevisionId }).from(drawingRevisions)
            .where(and(eq(drawingRevisions.drawingId, drawing.id), eq(drawingRevisions.isCurrent, true))).limit(1)
          await tx.update(drawingRevisions).set({ isCurrent: false }).where(eq(drawingRevisions.drawingId, drawing.id))
          await tx.insert(drawingRevisions).values({ ...revisionValues, drawingId: drawing.id, castingRevisionId: prev?.castingRevisionId ?? null })
          await tx.update(drawings).set({ currentRevision: params.revision }).where(eq(drawings.id, drawing.id))
          if (drawing.itemId && drawing.isPrimary) await followPrimaryRevision(tx, drawing.itemId, req.user?.userId)
        })
        const result = await findDrawing(drawing.id)
        success(res, result, req.body.isRevision ? 'Drawing revision uploaded' : 'Drawing uploaded', 201)
        return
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
          await followPrimaryRevision(tx, params.itemId, req.user?.userId)
        }
        return drawing.id
      })
      const result = await findDrawing(drawingId)
      success(res, result, req.body.isRevision ? 'Drawing revision uploaded' : 'Drawing uploaded', 201)
    } catch (err) { next(err) }
  },

  /**
   * Edits drawing details and its item link. `itemId: null` returns it to Unassigned; refused when it is
   * the item's only drawing (every item needs one). `isPrimary: true` makes it the item's primary drawing.
   */
  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const params = req.body as UpdateDrawingParams
      const [drawing] = await db.select(drawingColumns).from(drawings).where(eq(drawings.id, id)).limit(1)
      if (!drawing) throw new AppError('Drawing not found', 404)
      if (params.drawingNo && params.drawingNo !== drawing.drawingNo) {
        const [approved] = await db.select({ id: drawingRevisions.id }).from(drawingRevisions)
          .where(and(eq(drawingRevisions.drawingId, id), sql`${drawingRevisions.approvedAt} IS NOT NULL`)).limit(1)
        if (approved) throw new AppError(`Drawing ${drawing.drawingNo} has an approved revision — its number can no longer change. Upload a new revision instead.`, 422)
        await assertDrawingNoFree(params.drawingNo)
      }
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
          // Only the primary drawing drives the routing — removing another drawing changes nothing there
          if (drawing.isPrimary) await followPrimaryRevision(tx, drawing.itemId, req.user?.userId)
        }
        if (newItemId) {
          await syncItemPrimary(tx, newItemId, params.isPrimary ? id : undefined)
          await followPrimaryRevision(tx, newItemId, req.user?.userId)
        }
      })
      success(res, await findDrawing(id), 'Drawing updated')
    } catch (err) { next(err) }
  },

  /**
   * Makes an older (or newer) revision the current one again. On a primary drawing this changes the
   * revision the item is made to, so its routing is flagged for review like a new upload.
   */
  setCurrentRevision: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const revisionId = req.params.revId
      const [rev] = await db
        .select({ id: drawingRevisions.id, drawingId: drawingRevisions.drawingId, revision: drawingRevisions.revision, itemId: drawings.itemId, isPrimary: drawings.isPrimary })
        .from(drawingRevisions)
        .innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
        .where(eq(drawingRevisions.id, revisionId))
        .limit(1)
      if (!rev) throw new AppError('Revision not found', 404)
      await db.transaction(async tx => {
        await tx.update(drawingRevisions).set({ isCurrent: false }).where(eq(drawingRevisions.drawingId, rev.drawingId))
        await tx.update(drawingRevisions).set({ isCurrent: true }).where(eq(drawingRevisions.id, revisionId))
        await tx.update(drawings).set({ currentRevision: rev.revision }).where(eq(drawings.id, rev.drawingId))
        if (rev.itemId && rev.isPrimary) await followPrimaryRevision(tx, rev.itemId, req.user?.userId)
      })
      const current = { id: rev.id, drawingId: rev.drawingId, revision: rev.revision }
      success(res, current, 'Revision is now current')
    } catch (err) { next(err) }
  },

  /**
   * The routing of this drawing revision (none or one), with operation / NC counts: the active one when the revision
   * is current, else the one kept for it (it becomes active again when the revision is made current).
   */
  getRevisionRoutings: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const revisionId = req.params.revId
      const rows = await db.select({ id: itemRoutings.id, isActive: itemRoutings.isActive, approvedAt: itemRoutings.approvedAt, needsReview: itemRoutings.needsReview, createdAt: itemRoutings.createdAt })
        .from(itemRoutings).where(eq(itemRoutings.drawingRevisionId, revisionId))
        .orderBy(desc(itemRoutings.isActive), desc(itemRoutings.updatedAt)).limit(1)
      const routings = await Promise.all(rows.map(async r => {
        const ops = await db.select({ id: routingOperations.id, isExternal: routingOperations.isExternal })
          .from(routingOperations).where(eq(routingOperations.routingId, r.id))
        const progs = ops.length
          ? await db.select({ op: ncPrograms.routingOperationId }).from(ncPrograms).where(inArray(ncPrograms.routingOperationId, ops.map(o => o.id)))
          : []
        return { ...r, operationCount: ops.length, machiningOps: ops.filter(o => !o.isExternal).length, withProgram: new Set(progs.map(p => p.op)).size }
      }))
      success(res, routings)
    } catch (err) { next(err) }
  },

  /** Approval needs every dimension verified by a person (AI / text / Excel rows are only suggestions). */
  approveRevision: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const revisionId = req.params.revId
      const approvedBy = req.user!.userId
      await assertDimensionsVerified(db, revisionId, 'approve this drawing revision')
      const [revision] = await db
        .update(drawingRevisions)
        .set({ approvedBy, approvedAt: new Date() })
        .where(eq(drawingRevisions.id, revisionId))
        .returning(revisionColumns)
      if (!revision) throw new AppError('Revision not found', 404)
      success(res, revision, 'Revision approved')
    } catch (err) { next(err) }
  },

  /** Admin only (route): approved → pending approval, with a reason in the audit log. */
  revertApproval: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const revisionId = req.params.revId
      const userId = req.user!.userId
      const reason = req.body.reason as string
      const revision = await db.transaction(async (tx) => {
        const [before] = await tx.select({ approvedAt: drawingRevisions.approvedAt, approvedBy: drawingRevisions.approvedBy })
          .from(drawingRevisions).where(eq(drawingRevisions.id, revisionId)).limit(1)
        if (!before) throw new AppError('Revision not found', 404)
        if (!before.approvedAt) throw new AppError('This revision is not approved', 400)
        const [revision] = await tx.update(drawingRevisions).set({ approvedAt: null, approvedBy: null })
          .where(eq(drawingRevisions.id, revisionId)).returning(revisionColumns)
        await writeAudit(tx, {
          userId, action: 'REVERT_APPROVAL', entityType: 'drawing_revision', entityId: revisionId,
          oldValues: before, newValues: { approved: false, reason },
        })
        return revision
      })
      success(res, revision, 'Drawing approval reverted')
    } catch (err) { next(err) }
  },

  /** 3D model of a revision (same number and revision letter as the drawing); replaces the previous model file. */
  uploadModel: async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) throw new AppError('Attach the 3D model file', 400)
      const fileName = req.file.filename
      if (!MODEL_EXTENSIONS.includes(path.extname(fileName).toLowerCase())) {
        throw new AppError(`A 3D model must be one of ${MODEL_EXTENSIONS.join(' ')}`, 415)
      }
      const [rev] = await db.update(drawingRevisions).set({ modelFilePath: req.file.path })
        .where(eq(drawingRevisions.id, req.params.revId)).returning({ id: drawingRevisions.id, modelFilePath: drawingRevisions.modelFilePath })
      if (!rev) throw new AppError('Drawing revision not found', 404)
      // Say now whether CAM and routing can read it (the file is kept either way)
      const { geometry, why } = await measureModel(req.file.path, req.file.originalname || fileName)
      const size = geometry && `${geometry.sizeMm.x} × ${geometry.sizeMm.y} × ${geometry.sizeMm.z} mm`
      success(res, { ...rev, readable: !!geometry, note: why }, geometry ? `3D model attached and read (${size})` : `3D model attached, but it cannot be read: ${why}`)
    } catch (err) { next(err) }
  },

  /** Package link: which casting / forging drawing revision this finish revision is made from (null = none, bar stock). */
  setRevisionCasting: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const castingRevisionId = (req.body as { castingRevisionId: string | null }).castingRevisionId
      const [rev] = await db.select({ id: drawingRevisions.id, itemId: drawings.itemId, drawingType: drawings.drawingType })
        .from(drawingRevisions).innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
        .where(eq(drawingRevisions.id, req.params.revId)).limit(1)
      if (!rev) throw new AppError('Drawing revision not found', 404)
      if (rev.drawingType === 'CASTING' || rev.drawingType === 'MODEL_3D') throw new AppError('Only a finish drawing revision links a casting drawing', 422)
      if (castingRevisionId) {
        const [cast] = await db.select({ itemId: drawings.itemId, drawingType: drawings.drawingType })
          .from(drawingRevisions).innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
          .where(eq(drawingRevisions.id, castingRevisionId)).limit(1)
        if (!cast || cast.drawingType !== 'CASTING') throw new AppError('That is not a casting / forging drawing revision', 422)
        if (cast.itemId !== rev.itemId) throw new AppError('The casting drawing belongs to another item', 422)
      }
      const [updated] = await db.update(drawingRevisions).set({ castingRevisionId }).where(eq(drawingRevisions.id, rev.id))
        .returning({ id: drawingRevisions.id, castingRevisionId: drawingRevisions.castingRevisionId })
      success(res, updated, castingRevisionId ? 'Casting drawing linked' : 'Casting drawing unlinked')
    } catch (err) { next(err) }
  },
  /**
   * Deletes a revision uploaded by mistake, with its read dimensions. Refused once it is approved or a quote /
   * sales order line names it. The newest other revision becomes current; the last revision takes its drawing
   * with it.
   */
  removeRevision: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const revisionId = req.params.revId
      const [rev] = await db
        .select({ id: drawingRevisions.id, drawingId: drawingRevisions.drawingId, revision: drawingRevisions.revision, isCurrent: drawingRevisions.isCurrent,
          approvedAt: drawingRevisions.approvedAt, filePath: drawingRevisions.filePath, modelFilePath: drawingRevisions.modelFilePath,
          drawingNo: drawings.drawingNo, itemId: drawings.itemId, isPrimary: drawings.isPrimary })
        .from(drawingRevisions).innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
        .where(eq(drawingRevisions.id, revisionId)).limit(1)
      if (!rev) throw new AppError('Revision not found', 404)
      const label = `${rev.drawingNo} Rev ${rev.revision}`
      if (rev.approvedAt) throw new AppError(`${label} is approved — revert the approval first, then delete it`, 409)
      const [[quoted], [ordered]] = await Promise.all([
        db.select({ n: count() }).from(quotationItems).where(eq(quotationItems.drawingRevisionId, revisionId)),
        db.select({ n: count() }).from(soItems).where(eq(soItems.drawingRevisionId, revisionId)),
      ])
      const uses = [Number(quoted.n) ? `${quoted.n} quotation line${Number(quoted.n) === 1 ? '' : 's'}` : '', Number(ordered.n) ? `${ordered.n} sales order line${Number(ordered.n) === 1 ? '' : 's'}` : ''].filter(Boolean)
      if (uses.length) throw new AppError(`${label} is used by ${uses.join(' and ')} — it cannot be deleted`, 409)

      const result = await db.transaction(async tx => {
        // Finish revisions made from this casting revision: no casting any more
        await tx.update(drawingRevisions).set({ castingRevisionId: null }).where(eq(drawingRevisions.castingRevisionId, revisionId))
        // The routing made for this revision goes with it when nothing used it (revisionRoutings)
        const routingFiles = await discardRevisionRoutings(tx, revisionId)
        await tx.delete(drawingRevisions).where(eq(drawingRevisions.id, revisionId))
        const [newest] = await tx.select({ id: drawingRevisions.id, revision: drawingRevisions.revision }).from(drawingRevisions)
          .where(eq(drawingRevisions.drawingId, rev.drawingId)).orderBy(desc(drawingRevisions.createdAt)).limit(1)
        if (!newest) {
          await tx.delete(drawings).where(eq(drawings.id, rev.drawingId))
          if (rev.itemId) await syncItemPrimary(tx, rev.itemId)
        } else if (rev.isCurrent) {
          await tx.update(drawingRevisions).set({ isCurrent: true }).where(eq(drawingRevisions.id, newest.id))
          await tx.update(drawings).set({ currentRevision: newest.revision }).where(eq(drawings.id, rev.drawingId))
        }
        // The item works to its (new) current revision again, with that revision's routing
        if (rev.itemId) await followPrimaryRevision(tx, rev.itemId, req.user?.userId)
        await writeAudit(tx, { userId: req.user!.userId, action: 'DELETE', entityType: 'drawing_revision', entityId: revisionId, oldValues: { drawingNo: rev.drawingNo, revision: rev.revision } })
        return { drawingDeleted: !newest, currentRevision: newest?.revision ?? null, routingFiles }
      })
      for (const f of [rev.filePath, rev.modelFilePath, ...result.routingFiles]) if (f) deleteTrackedFile(f).catch(() => { /* logged inside */ })
      success(res, { drawingDeleted: result.drawingDeleted, currentRevision: result.currentRevision }, result.drawingDeleted ? `${label} deleted — the drawing had no other revision, so it is removed too` : `${label} deleted`)
    } catch (err) { next(err) }
  },
}
