// Process plan: AI proposal → engineer edits → confirm creates the routing and links dimensions.
import { Request, Response, NextFunction } from 'express'
import { knownMachineTypes } from '@/modules/master/machineTypes'
import { and, eq, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawingDimensions, operations, itemRoutings, routingOperations, operationGauges, operationTools, vendors, gauges } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { startAiJob } from '@/services/aiJobs'
import { findRouting } from '@/modules/master/controllers/routing.controller'
import { ensureItemRouting, assertStepsRemovable, markRoutingEdited, routingSteps } from '@/modules/master/itemRouting'
import { findPrimaryRevision } from '../drawingLinks'
import { planProcessForRevision, loadRevision, assertPlanSource, dimensionColumns, balloonOrder, cut } from '../engineeringFlow'
import type { ConfirmPlanBody } from '../engineering.types'
import { resolvePlanTools } from '../planTools'
import { stepFieldsFor, workTypeOf } from '@/modules/master/stepWork'
import { pickGauge } from '../planGauges'
import type { PreviousStep } from '../flow/planning'

export const processPlanController = {
  /** AI step: runs as a background job — the response is { jobId }, poll GET /ai-jobs/:jobId. */
  plan: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const revId = req.params.revId
      const body = (req.body ?? {}) as { instructions?: string | null; previousPlan?: PreviousStep[] }
      success(res, startAiJob('plan', req.user!.userId, () => planProcessForRevision(revId, body)), 'Planning started', 202)
    } catch (err) { next(err) }
  },

  /** Replaces the item's routing steps with the (engineer-edited) plan and links each dimension to its operation. */
  confirm: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const revisionId = req.params.revId
      const userId = req.user!.userId
      const body = req.body as ConfirmPlanBody
      const rev = await loadRevision(revisionId)
      if (!body.operations.length) throw new AppError('The plan has no operations', 400)
      if (!rev.itemId) throw new AppError('Assign this drawing to an item before creating its routing', 422)
      await assertPlanSource(rev, 'create the routing')
      const itemId = rev.itemId

      const { routingId, createdTools } = await db.transaction(async tx => {
        // Resolve every operation against the master (code → name), creating missing master entries
        const master: { id: string; code: string; name: string; operationType?: string | null }[] = await tx.select({ id: operations.id, code: operations.code, name: operations.name, operationType: operations.operationType }).from(operations)
        const codes = new Set(master.map(m => m.code.toUpperCase()))
        const operationIds: string[] = []
        for (const op of body.operations) {
          const found = master.find(m => op.existingOperationCode && m.code === op.existingOperationCode)
            ?? master.find(m => m.name.trim().toLowerCase() === op.operationName.trim().toLowerCase())
          if (found) { operationIds.push(found.id); continue }

          const base = `OP-${op.operationName.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '')}`.slice(0, 44)
          let code = base
          for (let n = 2; codes.has(code.toUpperCase()); n++) code = `${base}-${n}`
          codes.add(code.toUpperCase())
          const [created] = await tx.insert(operations).values({
            code, name: op.operationName.trim().slice(0, 255), operationType: op.operationType,
            description: 'Created from AI process plan',
          }).returning({ id: operations.id, code: operations.code, name: operations.name, operationType: operations.operationType })
          master.push(created)
          operationIds.push(created.id)
        }

        // The item's one routing (master/itemRouting): the plan replaces its steps — refused when job cards use
        // them — and the routing goes back to DRAFT, reviewed for this revision when it is the primary drawing's
        // current one, otherwise for the primary's.
        const routing = { id: await ensureItemRouting(tx, itemId, userId) }
        await assertStepsRemovable(tx, await routingSteps(tx, routing.id))
        await tx.delete(routingOperations).where(eq(routingOperations.routingId, routing.id))
        await markRoutingEdited(tx, routing.id)
        const builtFor = rev.isPrimary && rev.isCurrent ? revisionId : (await findPrimaryRevision(tx, itemId))?.id ?? null
        await tx.update(itemRoutings).set({ needsReview: false, drawingRevisionId: builtFor }).where(eq(itemRoutings.id, routing.id))

        const num = (v: number | null | undefined) => (v == null || !isFinite(v) ? null : String(v))
        // Outside steps: the vendor the plan named
        const vendorRows = await tx.select({ id: vendors.id, code: vendors.code }).from(vendors)
        const vendorIdOf = (code: string | null | undefined) => (code ? vendorRows.find(v => v.code.toUpperCase() === code.trim().toUpperCase())?.id ?? null : null)
        // Planned cutting tools → tool master (matched or created) → each step's tool list
        // Outsourced steps are the vendor's work: no tools, machine or cutting data
        // Hand work in-house (inspection, washing, packing) has no tools either
        const planTools = await resolvePlanTools(tx, body.operations.map((op, i) => (
          workTypeOf({ isExternal: op.isExternal }, master.find(m => m.id === operationIds[i])?.operationType) === 'MACHINE' ? op : { ...op, tools: [] })))
        // Steps are numbered 1, 2, 3 in the plan's order (the AI may number them 10, 20, 30)
        const stepNo = new Map(body.operations.map((op, i) => [i, op.sequence] as const)
          .sort((a, b) => a[1] - b[1] || a[0] - b[0]).map(([i], rank) => [i, rank + 1]))
        // A type the company does not have (e.g. removed since the plan was made) is left empty for the engineer
        const knownTypes = await knownMachineTypes(tx)
        const inserted = await tx.insert(routingOperations).values(body.operations.map((op, i) => {
          const fixtureLong = op.fixtureNote && op.fixtureNote.length > 100
          const kind = workTypeOf({ isExternal: op.isExternal }, master.find(m => m.id === operationIds[i])?.operationType)
          return stepFieldsFor(kind, {
            routingId: routing.id,
            sequence: stepNo.get(i)!,
            operationId: operationIds[i],
            machineType: op.machineType && knownTypes.has(op.machineType) ? op.machineType : null,
            isExternal: op.isExternal,
            vendorId: op.isExternal ? vendorIdOf(op.vendorCode) : null,
            setupTimeMin: num(op.setupTimeMin),
            cycleTimeMin: num(op.cycleTimeMin),
            cuttingSpeedMmin: op.isExternal ? null : num(op.cuttingSpeedMmin),
            feedMmRev: op.isExternal ? null : num(op.feedMmRev),
            depthOfCutMm: op.isExternal ? null : num(op.depthOfCutMm),
            spindleRpm: op.isExternal ? null : op.spindleRpm ?? null,
            coolantType: op.isExternal ? null : cut(op.coolantType, 50),
            fixtureCode: cut(op.fixtureNote, 100),
            surfaceFinishRa: op.isExternal ? null : num(op.surfaceFinishRa),
            qualityCheckType: cut(op.qualityCheckType, 50),
            inspectionFrequency: op.inspectionFrequency ?? null,
            workInstructions: [fixtureLong ? `Fixture / clamping: ${op.fixtureNote}` : null, op.workInstructions?.trim() || null]
              .filter(Boolean).join('\n\n') || null,
            notes: [
              planTools.perOp[i].instruments.length ? `Check with: ${planTools.perOp[i].instruments.join(', ')}` : null,
              op.reasoning ? `Planning note: ${op.reasoning}` : null,
            ].filter(Boolean).join('\n\n') || null,
          })
        })).returning({ id: routingOperations.id })

        const toolRows = inserted.flatMap((o, i) => planTools.perOp[i].rows.map(r => ({ ...r, routingOperationId: o.id })))
        if (toolRows.length) await tx.insert(operationTools).values(toolRows)

        // Re-link this drawing's dimensions to the new operations
        await tx.update(drawingDimensions).set({ routingOperationId: null, updatedAt: new Date() })
          .where(eq(drawingDimensions.revisionId, revisionId))
        for (let i = 0; i < body.operations.length; i++) {
          const ids = body.operations[i].dimensionIds
          if (!ids.length) continue
          await tx.update(drawingDimensions).set({ routingOperationId: inserted[i].id, updatedAt: new Date() })
            .where(and(eq(drawingDimensions.revisionId, revisionId), inArray(drawingDimensions.id, ids)))
        }

        // Inspection plan per operation: every inspected dimension with its limits, instrument and gauge
        const linked = await tx.select(dimensionColumns).from(drawingDimensions)
          .where(and(eq(drawingDimensions.revisionId, revisionId), inArray(drawingDimensions.routingOperationId, inserted.map(o => o.id))))
        const toNumber = (v: string | null) => (v != null && v.trim() !== '' && !isNaN(parseFloat(v)) ? parseFloat(v) : null)
        const gaugeMaster = await tx.select({ id: gauges.id, code: gauges.code, name: gauges.name, gaugeType: gauges.gaugeType, rangeMin: gauges.rangeMin, rangeMax: gauges.rangeMax, calibrationStatus: gauges.calibrationStatus })
          .from(gauges).where(eq(gauges.isActive, true))
        const fmt = (v: number) => String(+v.toFixed(5))
        const gaugeRows = linked
          .filter(d => d.limitType !== 'REF')
          .sort(balloonOrder)
          .map(d => {
            const opIdx = inserted.findIndex(o => o.id === d.routingOperationId)
            const op = body.operations[opIdx]
            const upper = toNumber(d.upperLimit)
            const lower = toNumber(d.lowerLimit)
            // A size given as limits (Ø4.804-4.808) has no nominal: the middle of the limits, ± half the band
            // A thread is checked GO / NO-GO: no number to measure ("6-15/16" is not a size of 6)
            const nominal = d.dimensionType === 'THREAD' ? null
              : toNumber(d.nominalValue) ?? (upper != null && lower != null ? (upper + lower) / 2 : null)
            const freq = op.qualityCheckType === '100%' || d.isCritical ? '1' : op.inspectionFrequency ? String(op.inspectionFrequency) : null
            return {
              routingOperationId: d.routingOperationId!,
              gaugeId: d.gaugeId ?? pickGauge(d, gaugeMaster),
              // Quantity in the parameter so the inspector checks every one of the identical features
              parameter: `${d.balloonNo ? `#${d.balloonNo} ` : ''}${d.quantity > 1 ? `${d.quantity}X ` : ''}${d.dimensionName}${d.featureDescription ? ` — ${d.featureDescription}` : ''}`.slice(0, 255),
              // In the drawing's own unit (the row's unit says which) — an inch drawing is checked in inches
              nominalMm: nominal != null ? fmt(nominal) : null,
              tolerancePlusMm: nominal != null && upper != null ? fmt(upper - nominal) : null,
              toleranceMinusMm: nominal != null && lower != null ? fmt(nominal - lower) : null,
              unit: d.unit.slice(0, 20),
              checkFrequency: freq,
              notes: [d.measuringInstrument, d.limitType === 'MIN' ? `min ${d.lowerLimit}` : d.limitType === 'MAX' ? `max ${d.upperLimit}` : null, d.isCritical ? 'CRITICAL' : null]
                .filter(Boolean).join(' · ') || null,
            }
          })
        if (gaugeRows.length) await tx.insert(operationGauges).values(gaugeRows)
        return { routingId: routing.id, createdTools: planTools.created }
      })

      const message = createdTools.length
        ? `Routing created from process plan — ${createdTools.length} new tool${createdTools.length === 1 ? '' : 's'} added to the tool master`
        : 'Routing created from process plan'
      success(res, await findRouting(routingId), message, 201)
    } catch (err) { next(err) }
  },
}
