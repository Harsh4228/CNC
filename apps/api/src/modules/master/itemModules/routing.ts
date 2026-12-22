// Routing module: the item needs routing steps, reviewed after a drawing change and approved.
import { and, count, eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { itemRoutings, routingOperations } from '@/db/schema'
import type { ItemModule } from './collect'

export const routingModule: ItemModule = {
  key: 'routing',
  label: 'Routing',
  releaseBlockers: async (itemId) => {
    const [routing] = await db.select({ id: itemRoutings.id, approvedAt: itemRoutings.approvedAt, needsReview: itemRoutings.needsReview })
      .from(itemRoutings).where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, true))).limit(1)
    const [{ steps }] = routing
      ? await db.select({ steps: count() }).from(routingOperations).where(eq(routingOperations.routingId, routing.id))
      : [{ steps: 0 }]
    if (!routing || !Number(steps)) return ['Add the routing steps']
    if (routing.needsReview) return ['Review the routing (the drawing changed)']
    if (!routing.approvedAt) return ['Approve the routing']
    return []
  },
}
