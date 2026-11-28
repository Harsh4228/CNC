// Routing tab → "Dimensions → operations": drawing dimensions put on a step (setup) by hand, several at once. Each
// one is linked to the step and added to the step's inspection checks (limits, gauge, how often); moved off a step,
// its check row there goes with it. The engineer then sets the step's tools / NC program as usual.
import { and, eq, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawingDimensions, gauges, operationGauges, routingOperations } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { markRoutingEdited } from '@/modules/master/itemRouting'
import { loadRevision, dimensionColumns, balloonOrder } from './engineeringFlow'
import { checkParameter, checkRowFor, pickGauge } from './planGauges'

export const assignDimensions = async (revisionId: string, dimensionIds: string[], stepId: string | null) => {
  const rev = await loadRevision(revisionId)
  return db.transaction(async tx => {
    const dims = await tx.select(dimensionColumns).from(drawingDimensions)
      .where(and(eq(drawingDimensions.revisionId, revisionId), inArray(drawingDimensions.id, dimensionIds)))
    if (dims.length !== new Set(dimensionIds).size) throw new AppError('A dimension does not belong to this drawing revision — reload and try again', 409)

    const step = stepId
      ? (await tx.select({ id: routingOperations.id, routingId: routingOperations.routingId, qualityCheckType: routingOperations.qualityCheckType, inspectionFrequency: routingOperations.inspectionFrequency })
        .from(routingOperations).where(eq(routingOperations.id, stepId)).limit(1))[0]
      : null
    if (stepId && !step) throw new AppError('That routing step no longer exists — reload the routing', 404)

    // Off the step they were on: their check rows there go too (found by the name the check carries)
    const moving = dims.filter(d => d.routingOperationId && d.routingOperationId !== stepId)
    const oldSteps = [...new Set(moving.map(d => d.routingOperationId!))]
    for (const old of oldSteps) {
      const names = moving.filter(d => d.routingOperationId === old).map(checkParameter)
      await tx.delete(operationGauges).where(and(eq(operationGauges.routingOperationId, old), inArray(operationGauges.parameter, names)))
    }
    await tx.update(drawingDimensions).set({ routingOperationId: stepId, updatedAt: new Date() })
      .where(inArray(drawingDimensions.id, dims.map(d => d.id)))

    let added = 0
    if (step) {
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
    }

    // The routing changed: approval goes back to draft
    const touchedSteps = [...oldSteps, ...(step ? [step.id] : [])]
    if (touchedSteps.length) {
      const routings = await tx.selectDistinct({ id: routingOperations.routingId }).from(routingOperations).where(inArray(routingOperations.id, touchedSteps))
      for (const r of routings) await markRoutingEdited(tx, r.id)
    }
    return { linked: dims.length, checksAdded: added, itemId: rev.itemId }
  })
}
