// Rules shared by the drawing upload (engineering) and item save (master) flows:
// a drawing belongs to one item, each item has exactly one primary drawing, items.drawing_no mirrors it,
// and a new primary revision flags the item's active routing for review.
import { eq, and, asc, desc, inArray, isNull, or } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawings, drawingRevisions, items, itemRoutings } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'

/** A transaction handle or the db itself. */
export type Db = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0]

/** Supporting files of an item — never its primary drawing */
export const NEVER_PRIMARY: string[] = ['CASTING', 'MODEL_3D']

/**
 * Makes sure the item has exactly one primary drawing (the requested one, else the current one, else its oldest)
 * and copies its drawing no onto items.drawing_no. No drawings → the Drawing ID typed on the item stays.
 * A casting drawing or 3D model is never the primary (the primary is the drawing the part is made and quoted to).
 */
export const syncItemPrimary = async (tx: Db, itemId: string, preferredPrimaryId?: string | null) => {
  const itemDrawings = (await tx
    .select({ id: drawings.id, drawingNo: drawings.drawingNo, isPrimary: drawings.isPrimary, drawingType: drawings.drawingType })
    .from(drawings)
    .where(eq(drawings.itemId, itemId))
    .orderBy(asc(drawings.createdAt), asc(drawings.id)))
    .filter(d => !NEVER_PRIMARY.includes(d.drawingType))

  const primary = itemDrawings.find(d => d.id === preferredPrimaryId)
    ?? itemDrawings.find(d => d.isPrimary)
    ?? itemDrawings[0]

  // Clear first so the one-primary-per-item unique index never sees two
  await tx.update(drawings).set({ isPrimary: false }).where(and(eq(drawings.itemId, itemId), eq(drawings.isPrimary, true)))
  if (primary) await tx.update(drawings).set({ isPrimary: true }).where(eq(drawings.id, primary.id))
  if (primary) await tx.update(items).set({ drawingNo: primary.drawingNo }).where(eq(items.id, itemId))
  return primary?.id ?? null
}

/**
 * Assigns exactly these drawings to the item: listed ones are linked, the item's other drawings go back to
 * Unassigned. Every listed drawing must be unassigned or already this item's.
 */
export const setItemDrawings = async (tx: Db, itemId: string, drawingIds: string[], primaryDrawingId?: string | null) => {
  if (!drawingIds.length) throw new AppError('An item needs at least one drawing', 422)
  if (primaryDrawingId && !drawingIds.includes(primaryDrawingId)) {
    throw new AppError('The primary drawing must be one of the item\'s drawings', 422)
  }
  const found = await tx
    .select({ id: drawings.id, drawingNo: drawings.drawingNo, itemId: drawings.itemId })
    .from(drawings)
    .where(inArray(drawings.id, drawingIds))
  const missing = drawingIds.filter(id => !found.some(f => f.id === id))
  if (missing.length) throw new AppError(`Drawing not found: ${missing.join(', ')}`, 422)
  const taken = found.filter(d => d.itemId && d.itemId !== itemId)
  if (taken.length) {
    throw new AppError(`Drawing ${taken.map(d => d.drawingNo).join(', ')} already belongs to another item`, 422)
  }

  // Unlink drawings no longer listed, then link the listed ones
  const others = await tx.select({ id: drawings.id }).from(drawings).where(eq(drawings.itemId, itemId))
  const removed = others.map(o => o.id).filter(id => !drawingIds.includes(id))
  if (removed.length) {
    await tx.update(drawings).set({ itemId: null, isPrimary: false }).where(inArray(drawings.id, removed))
  }
  await tx.update(drawings).set({ itemId }).where(and(inArray(drawings.id, drawingIds), or(isNull(drawings.itemId), eq(drawings.itemId, itemId))))
  return syncItemPrimary(tx, itemId, primaryDrawingId)
}

/** Current revision of the item's primary drawing (id, label, approval), or null. */
export const findPrimaryRevision = async (tx: Db, itemId: string) => {
  const [rev] = await tx
    .select({
      id: drawingRevisions.id, revision: drawingRevisions.revision, approvedAt: drawingRevisions.approvedAt,
      drawingId: drawings.id, drawingNo: drawings.drawingNo, filePath: drawingRevisions.filePath, modelFilePath: drawingRevisions.modelFilePath,
    })
    .from(drawings)
    .innerJoin(drawingRevisions, and(eq(drawingRevisions.drawingId, drawings.id), eq(drawingRevisions.isCurrent, true)))
    .where(and(eq(drawings.itemId, itemId), eq(drawings.isPrimary, true)))
    .orderBy(desc(drawingRevisions.createdAt))
    .limit(1)
  return rev ?? null
}

/** Flags the item's active routing when it was built for an older primary drawing revision. */
export const flagRoutingForReview = async (tx: Db, itemId: string) => {
  const current = await findPrimaryRevision(tx, itemId)
  if (!current) return
  const [routing] = await tx
    .select({ id: itemRoutings.id, drawingRevisionId: itemRoutings.drawingRevisionId })
    .from(itemRoutings)
    .where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, true)))
    .limit(1)
  if (routing && routing.drawingRevisionId !== current.id) {
    await tx.update(itemRoutings).set({ needsReview: true }).where(eq(itemRoutings.id, routing.id))
  }
}
