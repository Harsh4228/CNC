// Creating a routing revision, shared by "New Routing" (item.controller) and the AI "confirm plan"
// (engineering.service): numeric revision (max + 1), the new revision becomes the only active one, and it is
// recorded as built for the item's current primary drawing revision.
import { eq, and, asc, desc, inArray, sql } from 'drizzle-orm'
import { itemRoutings, routingOperations, operationTools, operationGauges } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { findPrimaryRevision, type Db } from '@/modules/engineering/drawingLinks'
import type { RoutingOperationInput } from './master.types'

type StepInput = Omit<RoutingOperationInput, 'tools' | 'gauges'>

/** Copies every step of one routing (with its tools and gauges) into another. */
export const copyRoutingSteps = async (tx: Db, fromRoutingId: string, toRoutingId: string) => {
  const steps = await tx.select().from(routingOperations)
    .where(eq(routingOperations.routingId, fromRoutingId))
    .orderBy(asc(routingOperations.sequence))
  if (!steps.length) return

  const stepValues = steps.map(({ id: _id, routingId: _r, ...step }) => ({ ...step, routingId: toRoutingId }))
  const inserted = await tx.insert(routingOperations).values(stepValues).returning({ id: routingOperations.id })
  // Old step id → new step id (insert order is preserved by RETURNING)
  const newIdOf = new Map(steps.map((s, i) => [s.id, inserted[i].id]))
  const oldIds = steps.map(s => s.id)

  const [toolRows, gaugeRows] = await Promise.all([
    tx.select().from(operationTools).where(inArray(operationTools.routingOperationId, oldIds)),
    tx.select().from(operationGauges).where(inArray(operationGauges.routingOperationId, oldIds)),
  ])
  const toolValues = toolRows.map(({ id: _id, routingOperationId, ...t }) => ({ ...t, routingOperationId: newIdOf.get(routingOperationId)! }))
  const gaugeValues = gaugeRows.map(({ id: _id, routingOperationId, ...g }) => ({ ...g, routingOperationId: newIdOf.get(routingOperationId)! }))
  if (toolValues.length) await tx.insert(operationTools).values(toolValues)
  if (gaugeValues.length) await tx.insert(operationGauges).values(gaugeValues)
}

/**
 * Creates the item's next routing revision inside `tx` and returns it with the ids of the inserted steps
 * (same order as `operations`). Either `operations` or `copyFromCurrent`; neither → an empty routing.
 * `drawingRevisionId` defaults to the item's current primary drawing revision.
 */
export const createRoutingRevision = async (tx: Db, params: {
  itemId: string
  revision?: number
  operations?: StepInput[]
  copyFromCurrent?: boolean
  drawingRevisionId?: string | null
  createdBy?: string | null
}) => {
  const { itemId } = params
  const [{ maxRev }] = await tx
    .select({ maxRev: sql<number>`coalesce(max(${itemRoutings.revision}), 0)::int` })
    .from(itemRoutings)
    .where(eq(itemRoutings.itemId, itemId))
  const [current] = await tx
    .select({ id: itemRoutings.id })
    .from(itemRoutings)
    .where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, true)))
    .orderBy(desc(itemRoutings.revision))
    .limit(1)
  if (params.copyFromCurrent && !current) throw new AppError('This item has no current routing to copy from', 422)
  const drawingRevisionId = params.drawingRevisionId !== undefined
    ? params.drawingRevisionId
    : (await findPrimaryRevision(tx, itemId))?.id ?? null

  // The new revision becomes the active one; older revisions stay as history
  await tx.update(itemRoutings).set({ isActive: false }).where(eq(itemRoutings.itemId, itemId))
  const [routing] = await tx
    .insert(itemRoutings)
    .values({
      itemId,
      revision: params.revision ?? Number(maxRev) + 1,
      createdBy: params.createdBy ?? null,
      drawingRevisionId,
      needsReview: false,
    })
    .returning({ id: itemRoutings.id, revision: itemRoutings.revision })

  let stepIds: string[] = []
  if (params.copyFromCurrent && current) {
    await copyRoutingSteps(tx, current.id, routing.id)
  } else if (params.operations?.length) {
    const opValues = params.operations.map((op, i) => ({
      ...op,
      sequence: op.sequence ?? (i + 1) * 10,
      isExternal: op.isExternal ?? false,
      routingId: routing.id,
    }))
    const inserted = await tx.insert(routingOperations).values(opValues).returning({ id: routingOperations.id })
    stepIds = inserted.map(s => s.id)
  }
  const created = { ...routing, stepIds }
  return created
}

