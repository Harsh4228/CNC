// The item's ACTIVE routing (the one of its current primary drawing revision), edited in place — shared by the item /
// routing endpoints and the AI "confirm plan" (engineering). Changing the steps puts it back to DRAFT and bumps
// updated_at (quote lines costed before that are flagged stale). The routings of the item's other drawing revisions
// are kept and switched in when their revision is made current (revisionRoutings.ts).
import { eq, and, inArray } from 'drizzle-orm'
import { itemRoutings, routingOperations, jobCards } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { findPrimaryRevision, type Db } from '@/modules/engineering/drawingLinks'

/** The item's routing id; creates an empty DRAFT routing (built for the current primary drawing) the first time. */
export const ensureItemRouting = async (tx: Db, itemId: string, createdBy?: string | null) => {
  const find = async () => {
    const [routing] = await tx.select({ id: itemRoutings.id }).from(itemRoutings)
      .where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, true))).limit(1)
    return routing?.id ?? null
  }
  const existing = await find()
  if (existing) return existing
  const primary = await findPrimaryRevision(tx, itemId)
  // The partial unique index (one active routing per item) makes a concurrent create a no-op
  const [created] = await tx.insert(itemRoutings)
    .values({ itemId, createdBy: createdBy ?? null, drawingRevisionId: primary?.id ?? null })
    .onConflictDoNothing()
    .returning({ id: itemRoutings.id })
  const routingId = created?.id ?? await find()
  if (!routingId) throw new AppError('Could not create the routing', 500)
  return routingId
}

/** Steps with job cards can't be deleted (production history points at them). */
export const assertStepsRemovable = async (tx: Db, steps: { id: string; sequence: number }[]) => {
  if (!steps.length) return
  const [used] = await tx.select({ routingOperationId: jobCards.routingOperationId }).from(jobCards)
    .where(inArray(jobCards.routingOperationId, steps.map(s => s.id))).limit(1)
  if (used) {
    const seq = steps.find(s => s.id === used.routingOperationId)?.sequence
    throw new AppError(`Step ${seq} is used by job cards and can't be removed — keep it and change its times or details instead`, 409)
  }
}

/** Steps changed → back to DRAFT (needs approving again) and stamped, so older quote costs read as stale. */
export const markRoutingEdited = async (tx: Db, routingId: string) => {
  await tx.update(itemRoutings)
    .set({ approvedAt: null, approvedBy: null, updatedAt: new Date() })
    .where(eq(itemRoutings.id, routingId))
}

/** Current steps of a routing (id + sequence), e.g. before replacing them. */
export const routingSteps = (tx: Db, routingId: string) =>
  tx.select({ id: routingOperations.id, sequence: routingOperations.sequence, machineId: routingOperations.machineId })
    .from(routingOperations).where(eq(routingOperations.routingId, routingId))
