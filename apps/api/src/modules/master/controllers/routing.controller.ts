import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { knownMachineTypes } from '../machineTypes'
import { openQueryCount } from '@/modules/engineering/drawingQueries'
import { stepFieldsFor, workTypeOf } from '../stepWork'
import { Request, Response, NextFunction } from 'express'
import { eq, count, desc, asc, sql, inArray, ne, and } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  items, itemRoutings, routingOperations, operations, operationTools, operationGauges, tools, gauges, cuttingInserts, machines,
  drawings, drawingRevisions, drawingDimensions, routingSnapshots, users, employees, camToolSpecs,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { routingCols, type RoutingOperationInput } from '../master.types'
import { listParams, sendPage, getPagination, whereAll, searchOn, routingStatus } from '../master.helpers'
import { findPrimaryRevision } from '@/modules/engineering/drawingLinks'
import { assertStepsRemovable, markRoutingEdited, routingSteps } from '../itemRouting'
import { writeAudit } from '@/services/auditLog'

/** Full routing: item, status and every operation with its tools and gauges. Shared with item.controller. */
export const findRouting = async (id: string) => {
  const [routing] = await db
    .select({
      ...routingCols, itemName: items.name, itemCode: items.code, itemDrawingNo: items.drawingNo,
      builtDrawingNo: drawings.drawingNo, builtRevision: drawingRevisions.revision, builtRevisionApprovedAt: drawingRevisions.approvedAt,
    })
    .from(itemRoutings)
    .leftJoin(items, eq(itemRoutings.itemId, items.id))
    .leftJoin(drawingRevisions, eq(itemRoutings.drawingRevisionId, drawingRevisions.id))
    .leftJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
    .where(eq(itemRoutings.id, id))
    .limit(1)
  if (!routing) throw new AppError('Routing not found', 404)
  const latestPrimary = await findPrimaryRevision(db, routing.itemId)

  const ops = await db
    .select({
      id: routingOperations.id, routingId: routingOperations.routingId, sequence: routingOperations.sequence,
      operationId: routingOperations.operationId, machineType: routingOperations.machineType, machineId: routingOperations.machineId,
      machineCode: machines.code, machineName: machines.name, machineActive: machines.isActive,
      setupTimeMin: routingOperations.setupTimeMin, cycleTimeMin: routingOperations.cycleTimeMin,
      loadUnloadTimeMin: routingOperations.loadUnloadTimeMin, unloadTimeMin: routingOperations.unloadTimeMin, measureTimeMin: routingOperations.measureTimeMin, otherCostPerPiece: routingOperations.otherCostPerPiece, otherCostNote: routingOperations.otherCostNote, qtyCheckEvery: routingOperations.qtyCheckEvery,
      usualBatch: routingOperations.usualBatch, inputWeightKg: routingOperations.inputWeightKg,
      outputWeightKg: routingOperations.outputWeightKg, pocketCount: routingOperations.pocketCount,
      drawingFile: routingOperations.drawingFile, setupSheetFile: routingOperations.setupSheetFile,
      fixturePhotoFile: routingOperations.fixturePhotoFile,
      isExternal: routingOperations.isExternal, workType: routingOperations.workType, vendorDays: routingOperations.vendorDays,
      vendorId: routingOperations.vendorId, notes: routingOperations.notes,
      cuttingSpeedMmin: routingOperations.cuttingSpeedMmin, feedMmRev: routingOperations.feedMmRev,
      depthOfCutMm: routingOperations.depthOfCutMm, spindleRpm: routingOperations.spindleRpm,
      coolantType: routingOperations.coolantType, fixtureCode: routingOperations.fixtureCode,
      surfaceFinishRa: routingOperations.surfaceFinishRa, workInstructions: routingOperations.workInstructions,
      qualityCheckType: routingOperations.qualityCheckType, inspectionFrequency: routingOperations.inspectionFrequency,
      settingApprovalRequired: routingOperations.settingApprovalRequired, firstOffQty: routingOperations.firstOffQty,
      ncProgramRef: routingOperations.ncProgramRef,
      externalRate: routingOperations.externalRate, externalRateUnit: routingOperations.externalRateUnit,
      operationName: operations.name, operationCode: operations.code, operationType: operations.operationType,
    })
    .from(routingOperations)
    .leftJoin(operations, eq(routingOperations.operationId, operations.id))
    .leftJoin(machines, eq(routingOperations.machineId, machines.id))
    .where(eq(routingOperations.routingId, id))
    .orderBy(asc(routingOperations.sequence))

  const opIds = ops.map(o => o.id)
  const [toolRows, gaugeRows] = opIds.length
    ? await Promise.all([
      db.select({
        id: operationTools.id, routingOperationId: operationTools.routingOperationId, toolId: operationTools.toolId,
        quantity: operationTools.quantity, expectedLifePieces: operationTools.expectedLifePieces,
        toolPosition: operationTools.toolPosition, insertGrade: operationTools.insertGrade,
        cuttingSpeedMmin: operationTools.cuttingSpeedMmin, feedMmRev: operationTools.feedMmRev,
        costPerPiece: operationTools.costPerPiece,
        toolPrice: operationTools.toolPrice, insertPrice: operationTools.insertPrice,
        toolCode: tools.code, toolName: tools.name, toolType: tools.toolType, toolSpec: tools.specification,
        toolLife: tools.totalLife, toolIsConsumable: tools.isConsumable,
        camLifeMin: camToolSpecs.lifeMinutes, camUsedMin: camToolSpecs.usedMinutes,
        insertId: operationTools.insertId, insertCode: cuttingInserts.code, insertName: cuttingInserts.name,
        insertSpec: cuttingInserts.grade, insertMake: cuttingInserts.make, insertEdges: cuttingInserts.cuttingEdges,
      })
        .from(operationTools)
        .leftJoin(tools, eq(operationTools.toolId, tools.id))
        .leftJoin(cuttingInserts, eq(operationTools.insertId, cuttingInserts.id))
        .leftJoin(camToolSpecs, eq(camToolSpecs.toolId, operationTools.toolId))
        .where(inArray(operationTools.routingOperationId, opIds)),
      db.select({
        id: operationGauges.id, routingOperationId: operationGauges.routingOperationId, gaugeId: operationGauges.gaugeId,
        parameter: operationGauges.parameter, nominalMm: operationGauges.nominalMm,
        tolerancePlusMm: operationGauges.tolerancePlusMm, toleranceMinusMm: operationGauges.toleranceMinusMm,
        unit: operationGauges.unit, checkFrequency: operationGauges.checkFrequency, notes: operationGauges.notes,
        gaugeName: gauges.name, gaugeCode: gauges.code,
      })
        .from(operationGauges)
        .leftJoin(gauges, eq(operationGauges.gaugeId, gauges.id))
        .where(inArray(operationGauges.routingOperationId, opIds)),
    ])
    : [[], []]

  const operationsWithTooling = ops.map(({ operationName, operationCode, operationType, machineCode, machineName, machineActive, ...op }) => {
    const opTools = toolRows
      .filter(t => t.routingOperationId === op.id)
      .map(({ toolCode, toolName, toolType, toolSpec, insertCode, insertName, insertSpec, insertMake, insertEdges, ...t }) => ({
        ...t,
        tool: toolName ? { code: toolCode, name: toolName, type: toolType, spec: toolSpec } : null,
        insert: insertCode ? { code: insertCode, name: insertName, grade: insertSpec, make: insertMake, edges: insertEdges } : null,
      }))
    const opGauges = gaugeRows
      .filter(g => g.routingOperationId === op.id)
      .map(({ gaugeName, gaugeCode, ...g }) => ({ ...g, gauge: gaugeName ? { code: gaugeCode, name: gaugeName } : null }))
    return {
      ...op,
      // "5.0000" reads as 5 everywhere it is printed
      cycleTimeMin: op.cycleTimeMin === null ? null : String(Number(op.cycleTimeMin)),
      loadUnloadTimeMin: op.loadUnloadTimeMin === null ? null : String(Number(op.loadUnloadTimeMin)),
      measureTimeMin: op.measureTimeMin === null ? null : String(Number(op.measureTimeMin)),
      unloadTimeMin: op.unloadTimeMin === null || op.unloadTimeMin === undefined ? null : String(Number(op.unloadTimeMin)),
      operation: operationName ? { name: operationName, code: operationCode, operationType } : null,
      machine: op.machineId ? { code: machineCode, name: machineName, isActive: machineActive } : null,
      tools: opTools,
      gauges: opGauges,
    }
  })

  // Routings kept for the item's other drawing revisions (one each): made current again with their revision
  const kept = await db
    .select({ revisionId: itemRoutings.drawingRevisionId, drawingNo: drawings.drawingNo, revision: drawingRevisions.revision, approvedAt: itemRoutings.approvedAt })
    .from(itemRoutings)
    .innerJoin(drawingRevisions, eq(itemRoutings.drawingRevisionId, drawingRevisions.id))
    .innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
    .where(and(eq(itemRoutings.itemId, routing.itemId), ne(itemRoutings.id, routing.id), ne(itemRoutings.drawingRevisionId, routing.drawingRevisionId ?? '00000000-0000-0000-0000-000000000000')))
    .orderBy(desc(itemRoutings.updatedAt))
  const keptForRevisions = [...new Map(kept.map(k => [k.revisionId, k])).values()]
    .map(({ drawingNo, revision, approvedAt }) => ({ drawingNo, revision, approved: !!approvedAt }))

  const { itemName, itemCode, itemDrawingNo, builtDrawingNo, builtRevision, builtRevisionApprovedAt, ...rest } = routing
  const fullRouting = {
    keptForRevisions,
    ...rest,
    item: itemName ? { name: itemName, code: itemCode, drawingNo: itemDrawingNo } : null,
    status: routingStatus(routing),
    // Drawing revision this routing was built for, and the item's latest primary revision (they differ → review)
    builtFor: builtDrawingNo ? { drawingNo: builtDrawingNo, revision: builtRevision, approvedAt: builtRevisionApprovedAt } : null,
    latestDrawing: latestPrimary
      ? { drawingNo: latestPrimary.drawingNo, revision: latestPrimary.revision, approvedAt: latestPrimary.approvedAt }
      : null,
    operations: operationsWithTooling,
  }
  return fullRouting
}

export const routingController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(itemRoutings, ['id', 'itemId', 'isActive', 'approvedBy', 'approvedAt', 'drawingRevisionId', 'needsReview', 'createdAt', 'updatedAt']), itemRoutings.id)
      const params = listParams(req)
      const { page, pageSize, offset } = getPagination(params)
      const where = tq.whereWith(whereAll([
        searchOn(params.search, items.name, items.code, items.drawingNo),
        params.itemId ? eq(itemRoutings.itemId, params.itemId) : undefined,
        // One routing per item: older (inactive) rows exist only for job-card history and are never listed
        eq(itemRoutings.isActive, true),
      ]))
      const opCount = db
        .select({ routingId: routingOperations.routingId, n: sql<number>`count(*)::int`.as('n') })
        .from(routingOperations)
        .groupBy(routingOperations.routingId)
        .as('op_count')

      const [rows, [{ total }]] = await Promise.all([
        db.select({
          ...routingCols,
          itemName: items.name, itemCode: items.code, itemDrawingNo: items.drawingNo,
          operationCount: sql<number>`coalesce(${opCount.n}, 0)::int`,
          sourceRevision: drawingRevisions.revision, sourceDrawingNo: drawings.drawingNo, sourceDrawingId: drawings.id,
        })
          .from(itemRoutings)
          .leftJoin(items, eq(itemRoutings.itemId, items.id))
          .leftJoin(opCount, eq(opCount.routingId, itemRoutings.id))
          .leftJoin(drawingRevisions, eq(itemRoutings.drawingRevisionId, drawingRevisions.id))
          .leftJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
          .where(where)
          .orderBy(...tq.orderBy(desc(itemRoutings.createdAt)))
          .limit(pageSize)
          .offset(offset),
        db.select({ total: count() }).from(itemRoutings).leftJoin(items, eq(itemRoutings.itemId, items.id)).where(where),
      ])

      const routings = rows.map(({ itemName, itemCode, itemDrawingNo, sourceRevision, sourceDrawingNo, sourceDrawingId, ...r }) => ({
        ...r,
        source: sourceRevision ? { drawingId: sourceDrawingId, drawingNo: sourceDrawingNo, revision: sourceRevision } : null,
        item: itemName ? { name: itemName, code: itemCode, drawingNo: itemDrawingNo } : null,
        status: routingStatus(r),
      }))
      sendPage(res, { items: routings, total: Number(total), page, pageSize })
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const routing = await findRouting(req.params.id)
      success(res, routing)
    } catch (err) { next(err) }
  },

  /**
   * Saves the full operation list of a routing in one transaction.
   * Lines with an id update that operation in place (so drawing dimensions, NC programs and job cards
   * stay linked); lines without one are inserted; operations left out are deleted unless job cards use them.
   * Tools and gauges of each saved operation are replaced. The routing goes back to DRAFT, and — as the
   * engineer has now worked on it — counts as reviewed for the item's current primary drawing.
   */
  updateOperations: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const routingId = req.params.id
      const ops = req.body as RoutingOperationInput[]
      const [routing] = await db.select({ id: itemRoutings.id, itemId: itemRoutings.itemId, isActive: itemRoutings.isActive })
        .from(itemRoutings).where(eq(itemRoutings.id, routingId)).limit(1)
      if (!routing) throw new AppError('Routing not found', 404)
      if (!routing.isActive) throw new AppError('This is an old routing kept for job-card history — edit the item\'s current routing', 409)

      const opIds = [...new Set(ops.map(o => o.operationId))]
      const opTypes = new Map<string, string | null>()
      if (opIds.length) {
        const found = await db.select({ id: operations.id, operationType: operations.operationType }).from(operations).where(inArray(operations.id, opIds))
        found.forEach(f => opTypes.set(f.id, f.operationType))
        const missing = opIds.filter(id => !found.some(f => f.id === id))
        if (missing.length) throw new AppError(`Operation ${missing[0]} not found`, 404)
      }

      const current = await routingSteps(db, routingId)
      const currentIds = new Set(current.map(c => c.id))
      const foreign = ops.find(o => o.id && !currentIds.has(o.id))
      if (foreign) throw new AppError('An operation in the list does not belong to this routing. Reload and try again.', 409)

      const keep = new Set(ops.flatMap(o => (o.id ? [o.id] : [])))
      const removed = current.filter(c => !keep.has(c.id))
      await assertStepsRemovable(db, removed)
      const primary = await findPrimaryRevision(db, routing.itemId)

      // A step on one exact machine takes that machine's type. A machine that has since been switched off may stay
      // on a step that already had it (saving other changes must not fail), but cannot be newly picked.
      const machineIds = [...new Set(ops.flatMap(o => (o.machineId ? [o.machineId] : [])))]
      const picked = machineIds.length
        ? await db.select({ id: machines.id, code: machines.code, machineType: machines.machineType, isActive: machines.isActive }).from(machines).where(inArray(machines.id, machineIds))
        : []
      const hadMachine = new Map(current.map(c => [c.id, c.machineId]))
      for (const o of ops) {
        if (!o.machineId) continue
        const m = picked.find(p => p.id === o.machineId)
        if (!m) throw new AppError('A machine picked in the routing no longer exists. Pick the machine again', 404)
        if (!m.isActive && hadMachine.get(o.id ?? '') !== m.id) throw new AppError(`Machine ${m.code} is not active — pick another machine`, 422)
        o.machineType = m.machineType
      }

      // Every step names one of the company's machine types (or none)
      const knownTypes = await knownMachineTypes()
      const unknownType = ops.map(o => o.machineType).find(t => t && !knownTypes.has(t))
      if (unknownType) throw new AppError(`Machine type ${unknownType} is not in your list — add it under Master → Machines → Machine types`, 422)

      await db.transaction(async (tx) => {
        await markRoutingEdited(tx, routingId)
        await tx.update(itemRoutings).set({ needsReview: false, drawingRevisionId: primary?.id ?? null }).where(eq(itemRoutings.id, routingId))
        if (removed.length) await tx.delete(routingOperations).where(inArray(routingOperations.id, removed.map(r => r.id)))

        for (const [i, { id, tools: opTools, gauges: opGauges, ...op }] of ops.entries()) {
          // Fields made consistent with the step's kind (machine / in-house / outside)
          const kind = workTypeOf(op, opTypes.get(op.operationId))
          const values = stepFieldsFor(kind, { ...op, routingId, sequence: op.sequence ?? i + 1 })
          let opId = id
          if (opId) {
            await tx.update(routingOperations).set(values).where(eq(routingOperations.id, opId))
            await tx.delete(operationTools).where(eq(operationTools.routingOperationId, opId))
            await tx.delete(operationGauges).where(eq(operationGauges.routingOperationId, opId))
          } else {
            ;[{ id: opId }] = await tx.insert(routingOperations).values(values).returning({ id: routingOperations.id })
          }
          if (opTools.length && kind === 'MACHINE') await tx.insert(operationTools).values(opTools.map(t => ({ ...t, routingOperationId: opId! })))
          if (opGauges.length) await tx.insert(operationGauges).values(opGauges.map(g => ({ ...g, routingOperationId: opId! })))
        }
      })

      const updated = await findRouting(routingId)
      success(res, updated, 'Routing operations updated')
    } catch (err) { next(err) }
  },

  /** Returns all drawing dimensions linked to this routing's operations, grouped by operation. */
  getDimensions: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const routingId = req.params.id
      const ops = await db
        .select({ id: routingOperations.id, sequence: routingOperations.sequence, machineType: routingOperations.machineType })
        .from(routingOperations)
        .where(eq(routingOperations.routingId, routingId))
        .orderBy(asc(routingOperations.sequence))

      if (!ops.length) return success(res, { byOperation: [] })

      const opIds = ops.map(o => o.id)
      const dims = await db
        .select({
          id: drawingDimensions.id,
          balloonNo: drawingDimensions.balloonNo,
          dimensionName: drawingDimensions.dimensionName,
          dimensionType: drawingDimensions.dimensionType,
          nominalValue: drawingDimensions.nominalValue,
          tolerancePlus: drawingDimensions.tolerancePlus,
          toleranceMinus: drawingDimensions.toleranceMinus,
          toleranceText: drawingDimensions.toleranceText,
          limitType: drawingDimensions.limitType,
          upperLimit: drawingDimensions.upperLimit,
          lowerLimit: drawingDimensions.lowerLimit,
          measuringInstrument: drawingDimensions.measuringInstrument,
          quantity: drawingDimensions.quantity,
          featureDescription: drawingDimensions.featureDescription,
          unit: drawingDimensions.unit,
          isCritical: drawingDimensions.isCritical,
          gdtSymbol: drawingDimensions.gdtSymbol,
          standardReference: drawingDimensions.standardReference,
          notes: drawingDimensions.notes,
          routingOperationId: drawingDimensions.routingOperationId,
        })
        .from(drawingDimensions)
        .where(inArray(drawingDimensions.routingOperationId, opIds))
        .orderBy(drawingDimensions.balloonNo)

      const byOperation = ops.map(op => ({
        routingOperationId: op.id,
        sequence: op.sequence,
        dimensions: dims.filter(d => d.routingOperationId === op.id),
      }))

      success(res, { byOperation })
    } catch (err) { next(err) }
  },

  /**
   * Approval needs an approved drawing revision: the one the routing was built for (a routing from before
   * drawing tracking takes the item's current primary revision). Needs-review routings must be reviewed first.
   */
  approve: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [existing] = await db
        .select({
          itemId: itemRoutings.itemId, drawingRevisionId: itemRoutings.drawingRevisionId,
          needsReview: itemRoutings.needsReview, isActive: itemRoutings.isActive,
        })
        .from(itemRoutings)
        .where(eq(itemRoutings.id, req.params.id))
        .limit(1)
      if (!existing) throw new AppError('Routing not found', 404)
      if (!existing.isActive) throw new AppError('This is an old routing kept for job-card history', 409)
      if (existing.needsReview) {
        throw new AppError('The item\'s drawing has a newer revision. Update the steps or click "Mark reviewed" before approving', 422)
      }
      const [{ steps }] = await db.select({ steps: count() }).from(routingOperations).where(eq(routingOperations.routingId, req.params.id))
      if (!Number(steps)) throw new AppError('Add at least one step before approving the routing', 422)

      const revisionId = existing.drawingRevisionId ?? (await findPrimaryRevision(db, existing.itemId))?.id
      if (!revisionId) throw new AppError('The item has no drawing revision to approve this routing against', 422)
      const [revision] = await db.select({ revision: drawingRevisions.revision, approvedAt: drawingRevisions.approvedAt })
        .from(drawingRevisions).where(eq(drawingRevisions.id, revisionId)).limit(1)
      if (!revision?.approvedAt) {
        throw new AppError(`Drawing revision ${revision?.revision ?? ''} is not approved yet. Approve it in Engineering → Drawings first`, 422)
      }
      const openQueries = await openQueryCount(db, revisionId)
      if (openQueries) {
        throw new AppError(`Drawing revision ${revision.revision} has ${openQueries} open customer ${openQueries === 1 ? 'query' : 'queries'}. Record the customer's answer on the Drawings tab first`, 422)
      }

      // Approval + a read-only snapshot of the approved steps (history without user-managed revisions)
      const full = await findRouting(req.params.id)
      const routing = await db.transaction(async (tx) => {
        const [updated] = await tx
          .update(itemRoutings)
          .set({ approvedBy: req.user!.userId, approvedAt: new Date(), drawingRevisionId: revisionId })
          .where(eq(itemRoutings.id, req.params.id))
          .returning(routingCols)
        await tx.insert(routingSnapshots).values({
          routingId: req.params.id, drawingRevisionId: revisionId, approvedBy: req.user!.userId,
          stepCount: full.operations.length, steps: full.operations,
        })
        return updated
      })
      const approved = { ...routing, status: routingStatus(routing) }
      success(res, approved, 'Routing approved')
    } catch (err) { next(err) }
  },

  /**
   * Admin only (route): APPROVED → DRAFT, with a reason in the audit log. The approval snapshot stays in the
   * history; the steps are untouched (so quote costs are not flagged stale).
   */
  revertApproval: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await db.transaction(async (tx) => {
        const [before] = await tx.select({ approvedAt: itemRoutings.approvedAt, approvedBy: itemRoutings.approvedBy })
          .from(itemRoutings).where(eq(itemRoutings.id, req.params.id)).limit(1)
        if (!before) throw new AppError('Routing not found', 404)
        if (!before.approvedAt) throw new AppError('The routing is not approved', 400)
        await tx.update(itemRoutings).set({ approvedAt: null, approvedBy: null }).where(eq(itemRoutings.id, req.params.id))
        await writeAudit(tx, {
          userId: req.user!.userId, action: 'REVERT_APPROVAL', entityType: 'routing', entityId: req.params.id,
          oldValues: before, newValues: { status: 'DRAFT', reason: req.body.reason },
        })
      })
      const routing = await findRouting(req.params.id)
      success(res, routing, 'Routing approval reverted — it is a draft again')
    } catch (err) { next(err) }
  },

  /** Approved versions of the routing, newest first (steps frozen at each approval). */
  history: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db
        .select({
          id: routingSnapshots.id, approvedAt: routingSnapshots.approvedAt, approvedBy: routingSnapshots.approvedBy,
          stepCount: routingSnapshots.stepCount, steps: routingSnapshots.steps,
          drawingNo: drawings.drawingNo, drawingRevision: drawingRevisions.revision, approverName: employees.name,
        })
        .from(routingSnapshots)
        .leftJoin(drawingRevisions, eq(routingSnapshots.drawingRevisionId, drawingRevisions.id))
        .leftJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
        .leftJoin(users, eq(routingSnapshots.approvedBy, users.id))
        .leftJoin(employees, eq(users.employeeId, employees.id))
        .where(eq(routingSnapshots.routingId, req.params.id))
        .orderBy(desc(routingSnapshots.approvedAt))
      const history = rows.map(({ drawingNo, drawingRevision, approverName, ...r }) => ({
        ...r,
        drawing: drawingNo ? { drawingNo, revision: drawingRevision } : null,
        approvedByName: approverName,
      }))
      success(res, history)
    } catch (err) { next(err) }
  },

  /**
   * The drawing changed but the process does not: keep this routing, re-point it to the current primary
   * drawing revision and clear the review flag. It needs approving again against that revision.
   */
  markReviewed: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [existing] = await db.select({ itemId: itemRoutings.itemId }).from(itemRoutings)
        .where(eq(itemRoutings.id, req.params.id)).limit(1)
      if (!existing) throw new AppError('Routing not found', 404)
      const current = await findPrimaryRevision(db, existing.itemId)
      await db.update(itemRoutings)
        .set({ needsReview: false, drawingRevisionId: current?.id ?? null, approvedBy: null, approvedAt: null })
        .where(eq(itemRoutings.id, req.params.id))
      const routing = await findRouting(req.params.id)
      success(res, routing, 'Routing marked as reviewed')
    } catch (err) { next(err) }
  },
}
