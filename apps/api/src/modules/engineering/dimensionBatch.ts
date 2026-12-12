// Dimensions tab "Save": every pending change of a revision in one request — edited rows, new rows, deleted
// rows and verify ticks. Each row goes through the same rules as a single edit (limits recomputed; a person editing a
// row counts as verifying it; operation links kept).
import { and, eq, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawingDimensions } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { shiftBalloonNumbers } from './balloons/place'
import { loadRevision, createDimension, updateDimension, deleteDimension, type DimensionInput, type DimensionType } from './engineeringFlow'
import { verifyDimensions, unverifyDimensions } from './drawingQuality'

export interface DimensionBatch {
  updates: { id: string; data: DimensionInput }[]
  creates: (DimensionInput & { dimensionName: string; dimensionType: DimensionType })[]
  deletes: string[]
  /** Ticked / un-ticked by a person (applied last, so an explicit un-tick wins over an edit) */
  verify: string[]
  unverify: string[]
}

export const saveDimensionBatch = async (revisionId: string, batch: DimensionBatch, userId: string) => {
  await loadRevision(revisionId)
  const touched = [...batch.updates.map(u => u.id), ...batch.deletes, ...batch.verify, ...batch.unverify]
  if (touched.length) {
    const own = await db.select({ id: drawingDimensions.id }).from(drawingDimensions)
      .where(and(eq(drawingDimensions.revisionId, revisionId), inArray(drawingDimensions.id, touched)))
    const ownIds = new Set(own.map(o => o.id))
    const foreign = touched.find(id => !ownIds.has(id))
    if (foreign) throw new AppError('A changed dimension does not belong to this drawing revision — reload and try again', 409)
  }
  for (const id of batch.deletes) await deleteDimension(id)
  // All typed numbers at once, so several edits in one save do not push each other around
  await shiftBalloonNumbers(db, revisionId, new Map(batch.updates.flatMap(u => u.data.balloonNo?.trim() ? [[u.id, u.data.balloonNo.trim()] as const] : [])))
  for (const u of batch.updates) {
    if (Object.keys(u.data).length) await updateDimension(u.id, u.data, userId)
  }
  for (const c of batch.creates) await createDimension(revisionId, c, userId)
  const kept = (ids: string[]) => ids.filter(id => !batch.deletes.includes(id))
  const verify = kept(batch.verify), unverify = kept(batch.unverify)
  if (verify.length) await verifyDimensions(revisionId, userId, verify)
  if (unverify.length) await unverifyDimensions(revisionId, unverify)
  const result = {
    updated: batch.updates.length, created: batch.creates.length, deleted: batch.deletes.length,
    verified: verify.length, unverified: unverify.length,
  }
  return result
}
