import { Request, Response, NextFunction } from 'express'
import { eq, desc, and, count, ilike, or, sql, isNull, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawings, drawingRevisions, items, customers, itemRoutings, routingOperations, ncPrograms } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { writeAudit } from '@/services/auditLog'
import { syncItemPrimary, flagRoutingForReview } from '../drawingLinks'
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
}

export const drawingController = {
  /** Drawings with their item (and its customer) and current revision. `unassigned` = not linked to an item yet. */
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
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
          await tx.update(drawingRevisions).set({ isCurrent: false }).where(eq(drawingRevisions.drawingId, drawing.id))
          await tx.insert(drawingRevisions).values({ ...revisionValues, drawingId: drawing.id })
          await tx.update(drawings).set({ currentRevision: params.revision }).where(eq(drawings.id, drawing.id))
          if (drawing.itemId && drawing.isPrimary) await flagRoutingForReview(tx, drawing.itemId)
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
          await flagRoutingForReview(tx, params.itemId)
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
        if (rev.itemId && rev.isPrimary) await flagRoutingForReview(tx, rev.itemId)
      })
      const current = { id: rev.id, drawingId: rev.drawingId, revision: rev.revision }
      success(res, current, 'Revision is now current')
    } catch (err) { next(err) }
  },

  /** The item's routing when it is built for this drawing revision (none or one), with operation / NC counts. */
  getRevisionRoutings: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const revisionId = req.params.revId
      const rows = await db.select({ id: itemRoutings.id, isActive: itemRoutings.isActive, approvedAt: itemRoutings.approvedAt, needsReview: itemRoutings.needsReview, createdAt: itemRoutings.createdAt })
        .from(itemRoutings).where(and(eq(itemRoutings.drawingRevisionId, revisionId), eq(itemRoutings.isActive, true))).orderBy(desc(itemRoutings.createdAt))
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
}
