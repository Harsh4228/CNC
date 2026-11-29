// Routing tab → "Dimensions → operations": drawing dimensions put on steps (setups) by hand, several at once. A
// dimension can be checked on more than one setup (e.g. turned in Op 10, checked again after Op 20): each setup it is
// on carries its inspection check row (limits, gauge, how often), found by the check's name. drawing_dimensions.
// routing_operation_id keeps the first setup it was put on ("made in"); deleting a setup removes its checks (cascade)
// and that link (set null).
import { and, eq, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawingDimensions, gauges, itemRoutings, operationGauges, routingOperations } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { markRoutingEdited } from '@/modules/master/itemRouting'
import { loadRevision, dimensionColumns, balloonOrder } from './engineeringFlow'
import { checkParameter, checkRowFor, pickGauge } from './planGauges'

/** add: put on this setup too · move: only on this setup · remove: off this setup (no setup = off every setup) */
export type AssignMode = 'add' | 'move' | 'remove'

/** The steps of the routing built for this drawing revision (each revision keeps its own); none yet → the item's */
const itemSteps = async (tx: typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0], itemId: string | null, revisionId: string) => {
  if (!itemId) return []
  const rows = await tx.select({ id: routingOperations.id, rev: itemRoutings.drawingRevisionId }).from(routingOperations)
    .innerJoin(itemRoutings, eq(itemRoutings.id, routingOperations.routingId))
    .where(eq(itemRoutings.itemId, itemId))
  const own = rows.filter(r => r.rev === revisionId)
  return (own.length ? own : rows).map(r => ({ id: r.id }))
}

/** Every setup each dimension is on: its link plus every step with its check row */
export const dimensionSteps = async (revisionId: string): Promise<Record<string, string[]>> => {
  const rev = await loadRevision(revisionId)
  const dims = await db.select(dimensionColumns).from(drawingDimensions).where(eq(drawingDimensions.revisionId, revisionId))
  const steps = await itemSteps(db, rev.itemId, revisionId)
  const checks = steps.length
    ? await db.select({ stepId: operationGauges.routingOperationId, parameter: operationGauges.parameter }).from(operationGauges)
      .where(inArray(operationGauges.routingOperationId, steps.map(s => s.id)))
    : []
  const out: Record<string, string[]> = {}
  for (const d of dims) {
    const name = checkParameter(d)
    const on = new Set(checks.filter(c => c.parameter === name).map(c => c.stepId))
    if (d.routingOperationId) on.add(d.routingOperationId)
    out[d.id] = [...on]
  }
  return out
}

export const assignDimensions = async (revisionId: string, dimensionIds: string[], stepId: string | null, mode: AssignMode = 'move') => {
  const rev = await loadRevision(revisionId)
  if (mode === 'add' && !stepId) throw new AppError('Choose the setup to add to', 422)
  return db.transaction(async tx => {
    const dims = await tx.select(dimensionColumns).from(drawingDimensions)
      .where(and(eq(drawingDimensions.revisionId, revisionId), inArray(drawingDimensions.id, dimensionIds)))
    if (dims.length !== new Set(dimensionIds).size) throw new AppError('A dimension does not belong to this drawing revision — reload and try again', 409)

    const step = stepId
      ? (await tx.select({ id: routingOperations.id, routingId: routingOperations.routingId, qualityCheckType: routingOperations.qualityCheckType, inspectionFrequency: routingOperations.inspectionFrequency })
        .from(routingOperations).where(eq(routingOperations.id, stepId)).limit(1))[0]
      : null
    if (stepId && !step) throw new AppError('That routing step no longer exists — reload the routing', 404)

    const names = dims.map(checkParameter)
    const allSteps = (await itemSteps(tx, rev.itemId, revisionId)).map(s => s.id)
    const touched = new Set<string>()

    // Off setups: "remove" from this one (or from all), "move" from every other one
    if (mode !== 'add') {
      const offSteps = mode === 'remove' ? (stepId ? [stepId] : allSteps) : allSteps.filter(id => id !== stepId)
      if (offSteps.length) {
        const gone = await tx.delete(operationGauges)
          .where(and(inArray(operationGauges.routingOperationId, offSteps), inArray(operationGauges.parameter, names)))
          .returning({ stepId: operationGauges.routingOperationId })
        for (const g of gone) touched.add(g.stepId)
      }
      for (const d of dims) if (d.routingOperationId && offSteps.includes(d.routingOperationId)) touched.add(d.routingOperationId)
    }

    // The "made in" link: move → this setup; add → this setup when it had none; remove → cleared where it pointed
    // at a setup it left (another setup it is still on keeps it linked through its check)
    const now = new Date()
    if (mode === 'move') {
      await tx.update(drawingDimensions).set({ routingOperationId: stepId, updatedAt: now }).where(inArray(drawingDimensions.id, dims.map(d => d.id)))
    } else if (mode === 'add') {
      const unlinked = dims.filter(d => !d.routingOperationId).map(d => d.id)
      if (unlinked.length) await tx.update(drawingDimensions).set({ routingOperationId: stepId, updatedAt: now }).where(inArray(drawingDimensions.id, unlinked))
    } else {
      const cleared = dims.filter(d => d.routingOperationId && (!stepId || d.routingOperationId === stepId)).map(d => d.id)
      if (cleared.length) await tx.update(drawingDimensions).set({ routingOperationId: null, updatedAt: now }).where(inArray(drawingDimensions.id, cleared))
    }

    let added = 0
    if (step && mode !== 'remove') {
      const current = await tx.select({ id: operationGauges.id, parameter: operationGauges.parameter, gaugeId: operationGauges.gaugeId }).from(operationGauges)
        .where(eq(operationGauges.routingOperationId, step.id))
      const existing = new Set(current.map(r => r.parameter))
      const gaugeMaster = await tx.select({ id: gauges.id, code: gauges.code, name: gauges.name, gaugeType: gauges.gaugeType, rangeMin: gauges.rangeMin, rangeMax: gauges.rangeMax, calibrationStatus: gauges.calibrationStatus })
        .from(gauges).where(eq(gauges.isActive, true))
      // Added again (e.g. after gauges were entered in the master): a check still without a gauge gets one now
      for (const d of dims) {
        const row = current.find(r => r.parameter === checkParameter(d) && !r.gaugeId)
        const gaugeId = row ? d.gaugeId ?? pickGauge(d, gaugeMaster) : null
        if (row && gaugeId) await tx.update(operationGauges).set({ gaugeId }).where(eq(operationGauges.id, row.id))
      }
      const rows = dims
        .filter(d => d.limitType !== 'REF' && !existing.has(checkParameter(d)))
        .sort(balloonOrder)
        .map(d => ({ routingOperationId: step.id, ...checkRowFor(d, step, gaugeMaster) }))
      if (rows.length) await tx.insert(operationGauges).values(rows)
      added = rows.length
      touched.add(step.id)
    }

    // The routing changed: approval goes back to draft
    if (touched.size) {
      const routings = await tx.selectDistinct({ id: routingOperations.routingId }).from(routingOperations).where(inArray(routingOperations.id, [...touched]))
      for (const r of routings) await markRoutingEdited(tx, r.id)
    }
    return { linked: dims.length, checksAdded: added, itemId: rev.itemId }
  })
}
