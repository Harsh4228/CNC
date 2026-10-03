// Item life cycle: DRAFT while engineering works on it → RELEASED once its primary drawing (current revision)
// and its routing are approved. Only RELEASED items can be quoted or put into a work order.
import { and, count, eq, inArray, ne } from 'drizzle-orm'
import { db } from '@/config/database'
import { items, itemRoutings, routingOperations } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { findPrimaryRevision } from '@/modules/engineering/drawingLinks'
import { writeAudit } from '@/services/auditLog'

/** What still stops the item from being released (empty = ready). */
export const releaseBlockers = async (itemId: string) => {
  const blockers: string[] = []
  const primary = await findPrimaryRevision(db, itemId)
  if (!primary) blockers.push('Add the primary drawing')
  else if (!primary.approvedAt) blockers.push(`Approve drawing ${primary.drawingNo ?? ''} Rev ${primary.revision}`.replace('  ', ' '))

  const [routing] = await db.select({ id: itemRoutings.id, approvedAt: itemRoutings.approvedAt, needsReview: itemRoutings.needsReview })
    .from(itemRoutings).where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, true))).limit(1)
  const [{ steps }] = routing
    ? await db.select({ steps: count() }).from(routingOperations).where(eq(routingOperations.routingId, routing.id))
    : [{ steps: 0 }]
  if (!routing || !Number(steps)) blockers.push('Add the routing steps')
  else if (routing.needsReview) blockers.push('Review the routing (the drawing changed)')
  else if (!routing.approvedAt) blockers.push('Approve the routing')
  return blockers
}

export const releaseItem = async (itemId: string, userId: string) => {
  const [item] = await db.select({ status: items.status }).from(items).where(eq(items.id, itemId)).limit(1)
  if (!item) throw new AppError('Item not found', 404)
  if (item.status === 'RELEASED') throw new AppError('The item is already released', 400)
  const blockers = await releaseBlockers(itemId)
  if (blockers.length) throw new AppError(`Cannot release yet: ${blockers.join('; ')}`, 422)
  await db.update(items).set({ status: 'RELEASED', releasedAt: new Date(), releasedBy: userId }).where(eq(items.id, itemId))
}

/**
 * Admin only (route): back to DRAFT (e.g. a big engineering change) — it can't be quoted / produced until
 * released again. The reason goes to the audit log.
 */
export const unreleaseItem = async (itemId: string, userId: string, reason: string) => {
  await db.transaction(async (tx) => {
    const [before] = await tx.select({ status: items.status, releasedAt: items.releasedAt, releasedBy: items.releasedBy })
      .from(items).where(eq(items.id, itemId)).limit(1)
    if (!before) throw new AppError('Item not found', 404)
    if (before.status !== 'RELEASED') throw new AppError('The item is not released', 400)
    await tx.update(items).set({ status: 'DRAFT', releasedAt: null, releasedBy: null }).where(eq(items.id, itemId))
    await writeAudit(tx, {
      userId, action: 'REVERT_RELEASE', entityType: 'item', entityId: itemId,
      oldValues: before, newValues: { status: 'DRAFT', reason },
    })
  })
}

/** Quotes and work orders are only for RELEASED items. */
export const assertItemsReleased = async (itemIds: string[], action: string) => {
  const ids = [...new Set(itemIds)]
  if (!ids.length) return
  const drafts = await db.select({ code: items.code }).from(items)
    .where(and(inArray(items.id, ids), ne(items.status, 'RELEASED')))
  if (drafts.length) {
    throw new AppError(`Release ${drafts.map(d => d.code).join(', ')} before you ${action} (drawing and routing must be approved)`, 422)
  }
}

/** Items that already use this code / customer part no / drawing no (warning on the item form). */
export const findDuplicateItems = async (q: { code?: string; customerPartNo?: string; drawingNo?: string; excludeId?: string }) => {
  const checks = [
    q.code ? { field: 'code' as const, column: items.code, value: q.code } : null,
    q.customerPartNo ? { field: 'customerPartNo' as const, column: items.customerPartNo, value: q.customerPartNo } : null,
    q.drawingNo ? { field: 'drawingNo' as const, column: items.drawingNo, value: q.drawingNo } : null,
  ].filter((c): c is NonNullable<typeof c> => !!c)
  const results = await Promise.all(checks.map(async c => {
    const rows = await db.select({ id: items.id, code: items.code, name: items.name }).from(items)
      .where(and(eq(c.column, c.value.trim()), q.excludeId ? ne(items.id, q.excludeId) : undefined))
      .limit(5)
    return rows.map(r => ({ ...r, field: c.field }))
  }))
  const duplicates = results.flat()
  return duplicates
}
