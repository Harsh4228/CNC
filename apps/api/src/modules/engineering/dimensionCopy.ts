// "Copy dimensions from an old revision": a new drawing revision starts with the dimensions of an older revision of the
// same drawing instead of empty. Each copied row is linked to the matching setup of the new revision's own routing
// (same step number), and is left to verify — a person checks it against the new drawing, since the revision may have
// changed some values. Copied rows are source COPY: a later re-read of the drawing keeps them.
// Only into a revision that has no dimensions yet, so nothing is doubled.
import { and, count, eq, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawingDimensions, drawingRevisions, itemRoutings, routingOperations } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { loadRevision } from './engineeringFlow'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** Step number → step id of the routing built for this revision (each revision keeps its own) */
const stepsBySequence = async (tx: Tx, itemId: string | null, revisionId: string) => {
  if (!itemId) return new Map<number, string>()
  const rows = await tx.select({ id: routingOperations.id, sequence: routingOperations.sequence }).from(routingOperations)
    .innerJoin(itemRoutings, eq(itemRoutings.id, routingOperations.routingId))
    .where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.drawingRevisionId, revisionId)))
  return new Map(rows.map(r => [r.sequence, r.id]))
}

/** The other revisions of the same drawing that have dimensions to copy, newest first */
export const copySources = async (revisionId: string) => {
  const [rev] = await db.select({ drawingId: drawingRevisions.drawingId }).from(drawingRevisions).where(eq(drawingRevisions.id, revisionId)).limit(1)
  if (!rev) throw new AppError('Drawing revision not found', 404)
  const rows = await db.select({ id: drawingRevisions.id, revision: drawingRevisions.revision, createdAt: drawingRevisions.createdAt, dimensions: count(drawingDimensions.id) })
    .from(drawingRevisions)
    .innerJoin(drawingDimensions, eq(drawingDimensions.revisionId, drawingRevisions.id))
    .where(eq(drawingRevisions.drawingId, rev.drawingId))
    .groupBy(drawingRevisions.id)
    .orderBy(drawingRevisions.createdAt)
  return rows.filter(r => r.id !== revisionId).reverse()
}

export const copyDimensions = async (toRevisionId: string, fromRevisionId: string) => {
  if (toRevisionId === fromRevisionId) throw new AppError('Pick an older revision to copy from', 422)
  const to = await loadRevision(toRevisionId)
  const revs = await db.select({ id: drawingRevisions.id, drawingId: drawingRevisions.drawingId, revision: drawingRevisions.revision })
    .from(drawingRevisions).where(inArray(drawingRevisions.id, [toRevisionId, fromRevisionId]))
  const toRev = revs.find(r => r.id === toRevisionId)
  const fromRev = revs.find(r => r.id === fromRevisionId)
  if (!toRev || !fromRev) throw new AppError('Drawing revision not found', 404)
  if (toRev.drawingId !== fromRev.drawingId) throw new AppError('Dimensions can only be copied from a revision of the same drawing', 422)

  return db.transaction(async tx => {
    const [{ n }] = await tx.select({ n: count() }).from(drawingDimensions).where(eq(drawingDimensions.revisionId, toRevisionId))
    if (n > 0) throw new AppError(`Rev ${toRev.revision} already has ${n} dimension${n === 1 ? '' : 's'} — delete them first to copy from Rev ${fromRev.revision}`, 409)
    const source = await tx.select().from(drawingDimensions).where(eq(drawingDimensions.revisionId, fromRevisionId))
    if (!source.length) throw new AppError(`Rev ${fromRev.revision} has no dimensions to copy`, 422)

    // Old step → the step with the same number on the new revision's routing (none there yet = not linked)
    const fromSteps = await stepsBySequence(tx, to.itemId, fromRevisionId)
    const seqOf = new Map([...fromSteps].map(([seq, id]) => [id, seq]))
    const toSteps = await stepsBySequence(tx, to.itemId, toRevisionId)
    let linked = 0
    const now = new Date()
    await tx.insert(drawingDimensions).values(source.map(({ id: _id, revisionId: _r, createdAt: _c, updatedAt: _u, routingOperationId, ...d }) => {
      const seq = routingOperationId ? seqOf.get(routingOperationId) : undefined
      const step = seq !== undefined ? toSteps.get(seq) ?? null : null
      if (step) linked++
      return {
        ...d, revisionId: toRevisionId, routingOperationId: step, source: 'COPY',
        // To check against the new drawing — the revision may have changed it
        verifiedAt: null, verifiedBy: null, createdAt: now, updatedAt: now,
      }
    }))
    return { copied: source.length, linked, from: fromRev.revision, to: toRev.revision }
  })
}
