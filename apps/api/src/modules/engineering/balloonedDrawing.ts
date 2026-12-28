// Using a drawing from the Ballooning module for an item. The drawing was uploaded and ballooned there; the item takes
// it over as it is — the file, the dimensions, the balloons and their places — instead of reading it a second time:
//   - a new item: the drawing becomes the item's primary drawing (adoptAsDrawing)
//   - a new revision: the ballooned revision moves into the item's drawing as its new current revision (adoptAsRevision)
// The drawing leaves the Ballooning list (it now belongs to the item). An approved revision is not taken: approval is
// Engineering's, on the item.
import { and, eq, ne, sql } from 'drizzle-orm'
import { drawings, drawingRevisions } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { writeAudit } from '@/services/auditLog'
import { followPrimaryRevision } from '@/modules/master/revisionRoutings'
import { syncItemPrimary, type Db } from './drawingLinks'

const load = async (tx: Db, revisionId: string) => {
  const [r] = await tx.select({
    revId: drawingRevisions.id, revision: drawingRevisions.revision, approvedAt: drawingRevisions.approvedAt, filePath: drawingRevisions.filePath,
    drawingId: drawings.id, drawingNo: drawings.drawingNo, title: drawings.title, itemId: drawings.itemId, drawingType: drawings.drawingType,
  }).from(drawingRevisions).innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id)).where(eq(drawingRevisions.id, revisionId)).limit(1)
  if (!r) throw new AppError('Ballooned drawing not found', 404)
  if (r.itemId) throw new AppError(`${r.drawingNo} already belongs to an item`, 409)
  if (r.drawingType === 'MODEL_3D') throw new AppError('A 3D model cannot be used as the item\'s drawing', 422)
  if (!r.filePath) throw new AppError('This drawing has no file', 422)
  if (r.approvedAt) throw new AppError(`${r.drawingNo} Rev ${r.revision} is approved. Approval belongs to Engineering — upload the drawing again to use it here.`, 409)
  return r
}

/** The whole ballooned drawing becomes the item's drawing (its number, its revision, its dimensions and balloons). */
export async function adoptAsDrawing(tx: Db, userId: string, ip: string | null, p: {
  revisionId: string; itemId: string; drawingNo?: string | null; revision?: string | null; primary?: boolean
}) {
  const r = await load(tx, p.revisionId)
  const drawingNo = p.drawingNo?.trim() || r.drawingNo
  if (drawingNo !== r.drawingNo) {
    const [dup] = await tx.select({ id: drawings.id }).from(drawings).where(and(eq(drawings.drawingNo, drawingNo), ne(drawings.id, r.drawingId))).limit(1)
    if (dup) throw new AppError(`Drawing ${drawingNo} already exists. Give this drawing its own number, or add it as a revision of that drawing.`, 409)
  }
  const revision = p.revision?.trim() || r.revision
  if (revision.toLowerCase() !== r.revision.toLowerCase()) {
    const [dup] = await tx.select({ id: drawingRevisions.id }).from(drawingRevisions)
      .where(and(eq(drawingRevisions.drawingId, r.drawingId), ne(drawingRevisions.id, r.revId), sql`lower(${drawingRevisions.revision}) = lower(${revision})`)).limit(1)
    if (dup) throw new AppError(`Revision ${revision} already exists on ${drawingNo}`, 409)
    await tx.update(drawingRevisions).set({ revision }).where(eq(drawingRevisions.id, r.revId))
  }
  await tx.update(drawings).set({ itemId: p.itemId, drawingNo, currentRevision: revision, isPrimary: false }).where(eq(drawings.id, r.drawingId))
  await tx.update(drawingRevisions).set({ isCurrent: false }).where(and(eq(drawingRevisions.drawingId, r.drawingId), ne(drawingRevisions.id, r.revId)))
  await tx.update(drawingRevisions).set({ isCurrent: true }).where(eq(drawingRevisions.id, r.revId))
  await syncItemPrimary(tx, p.itemId, p.primary === false ? undefined : r.drawingId)
  await followPrimaryRevision(tx, p.itemId, userId)
  await writeAudit(tx, {
    userId, action: 'BALLOONED_DRAWING_USED', entityType: 'drawing', entityId: r.drawingId, ipAddress: ip,
    newValues: { itemId: p.itemId, drawingNo, revision, as: 'drawing' },
  })
  return { drawingId: r.drawingId, revisionId: r.revId, drawingNo, revision }
}

/** The ballooned revision moves into the item's drawing as its new current revision. */
export async function adoptAsRevision(tx: Db, userId: string, ip: string | null, p: {
  revisionId: string; drawingId: string; revision: string; changeNotes?: string | null
}) {
  const r = await load(tx, p.revisionId)
  const [target] = await tx.select({ id: drawings.id, itemId: drawings.itemId, isPrimary: drawings.isPrimary, drawingNo: drawings.drawingNo })
    .from(drawings).where(eq(drawings.id, p.drawingId)).limit(1)
  if (!target) throw new AppError('Drawing to revise not found', 404)
  if (target.id === r.drawingId) throw new AppError('Pick a drawing of the item, not the ballooned one itself', 422)
  const revision = p.revision.trim()
  if (!revision) throw new AppError('Enter the revision', 422)
  const [dup] = await tx.select({ id: drawingRevisions.id }).from(drawingRevisions)
    .where(and(eq(drawingRevisions.drawingId, target.id), sql`lower(${drawingRevisions.revision}) = lower(${revision})`)).limit(1)
  if (dup) throw new AppError(`Revision ${revision} already exists for ${target.drawingNo}`, 409)

  // Package rule: a new finish revision is made from the same casting as the previous one until changed
  const [prev] = await tx.select({ castingRevisionId: drawingRevisions.castingRevisionId }).from(drawingRevisions)
    .where(and(eq(drawingRevisions.drawingId, target.id), eq(drawingRevisions.isCurrent, true))).limit(1)
  await tx.update(drawingRevisions).set({ isCurrent: false }).where(eq(drawingRevisions.drawingId, target.id))
  await tx.update(drawingRevisions).set({
    drawingId: target.id, revision, isCurrent: true, changeNotes: p.changeNotes ?? null, castingRevisionId: prev?.castingRevisionId ?? null,
  }).where(eq(drawingRevisions.id, r.revId))
  await tx.update(drawings).set({ currentRevision: revision }).where(eq(drawings.id, target.id))
  // The ballooned drawing is empty now (it had this one revision): it goes. Others stay in the Ballooning list.
  const [left] = await tx.select({ id: drawingRevisions.id }).from(drawingRevisions).where(eq(drawingRevisions.drawingId, r.drawingId)).limit(1)
  if (!left) await tx.delete(drawings).where(eq(drawings.id, r.drawingId))
  if (target.itemId && target.isPrimary) await followPrimaryRevision(tx, target.itemId, userId)
  await writeAudit(tx, {
    userId, action: 'BALLOONED_DRAWING_USED', entityType: 'drawing', entityId: target.id, ipAddress: ip,
    newValues: { revision, from: r.drawingNo, as: 'revision' },
  })
  return { drawingId: target.id, revisionId: r.revId, drawingNo: target.drawingNo, revision }
}
