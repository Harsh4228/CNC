// GET /master/items/:id/manufacturing — read-only "Make it" view of an item: the process strip (model → release),
// the machining steps with their program state, the 3D model link and warnings. Reads only; nothing is stored.
// The rules live in itemManufacturingStatus.ts.
import { Request, Response, NextFunction } from 'express'
import { and, asc, desc, eq, inArray, count, isNull } from 'drizzle-orm'
import { db } from '@/config/database'
import { items, itemRoutings, routingOperations, operations, machines, drawingDimensions, ncPrograms, ncProgramVersions } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { findPrimaryRevision } from '@/modules/engineering/drawingLinks'
import { instructionStatesForSteps } from '@/modules/engineering/workInstructions'
import { deriveManufacturing, type OpFacts, type ProgramState } from './itemManufacturingStatus'

const RANK: Record<string, number> = { NONE: 0, DRAFT: 1, PROVEN: 2, RELEASED: 3 }
const num = (v: string | null) => (v == null ? null : Number(v))

export async function itemManufacturing(itemId: string) {
  const [item] = await db.select({
    name: items.name, code: items.code, status: items.status, startFrom: items.startFrom, rawMaterialId: items.rawMaterialId,
    materialSpec: items.materialSpec, stockWeightKg: items.stockWeightKg, weightKg: items.weightKg, boughtPricePerPiece: items.boughtPricePerPiece,
  }).from(items).where(eq(items.id, itemId)).limit(1)
  if (!item) throw new AppError('Item not found', 404)

  const primary = await findPrimaryRevision(db, itemId)
  const [dimTotal, dimOpen] = primary
    ? await Promise.all([
      db.select({ n: count() }).from(drawingDimensions).where(eq(drawingDimensions.revisionId, primary.id)),
      db.select({ n: count() }).from(drawingDimensions).where(and(eq(drawingDimensions.revisionId, primary.id), isNull(drawingDimensions.verifiedAt))),
    ])
    : [[{ n: 0 }], [{ n: 0 }]]

  const [routing] = await db.select({ id: itemRoutings.id, approvedAt: itemRoutings.approvedAt, needsReview: itemRoutings.needsReview })
    .from(itemRoutings).where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, true))).orderBy(desc(itemRoutings.createdAt)).limit(1)
  const steps = routing
    ? await db.select({
      id: routingOperations.id, sequence: routingOperations.sequence, workType: routingOperations.workType, isExternal: routingOperations.isExternal,
      name: operations.name, machineName: machines.name, machineType: routingOperations.machineType,
      setupTimeMin: routingOperations.setupTimeMin, cycleTimeMin: routingOperations.cycleTimeMin,
    }).from(routingOperations)
      .leftJoin(operations, eq(routingOperations.operationId, operations.id))
      .leftJoin(machines, eq(routingOperations.machineId, machines.id))
      .where(eq(routingOperations.routingId, routing.id)).orderBy(asc(routingOperations.sequence))
    : []
  const machining = steps.filter(s => !s.isExternal && (s.workType ?? 'MACHINE') === 'MACHINE')
  const ids = machining.map(m => m.id)

  const versions = ids.length
    ? await db.select({
      opId: ncPrograms.routingOperationId, programId: ncPrograms.id, versionId: ncProgramVersions.id, version: ncProgramVersions.version,
      status: ncProgramVersions.status, simulation: ncProgramVersions.simulationStatus,
      setupPlan: ncProgramVersions.setupPlan, setupApprovedAt: ncProgramVersions.setupPlanApprovedAt,
    }).from(ncPrograms).innerJoin(ncProgramVersions, eq(ncProgramVersions.ncProgramId, ncPrograms.id))
      .where(and(inArray(ncPrograms.routingOperationId, ids), eq(ncPrograms.isActive, true)))
    : []
  const instructions = await instructionStatesForSteps(db, ids)

  const ops: OpFacts[] = machining.map(m => {
    // Best version of the step: released > proven > draft, newest first
    const best = versions.filter(v => v.opId === m.id && v.status in RANK)
      .sort((a, b) => (RANK[b.status] - RANK[a.status]) || (b.version - a.version))[0]
    const plan = best?.setupPlan as { operations?: unknown[] } | null | undefined
    return {
      id: m.id, sequence: m.sequence, name: m.name ?? 'Operation', machine: m.machineName ?? m.machineType ?? null,
      setupTimeMin: num(m.setupTimeMin), cycleTimeMin: num(m.cycleTimeMin),
      programId: best?.programId ?? null, versionId: best?.versionId ?? null, version: best?.version ?? null,
      state: (best?.status ?? 'NONE') as ProgramState,
      setupCount: Array.isArray(plan?.operations) ? plan!.operations!.length : 0,
      setupApproved: !!best?.setupApprovedAt,
      simulation: best?.simulation === 'PASS' || best?.simulation === 'FAIL' ? best.simulation : null,
      instructionReleased: instructions.get(m.id) === 'RELEASED',
    }
  })

  const materialOk = item.startFrom === 'BOUGHT' ? !!item.boughtPricePerPiece : item.startFrom === 'CUSTOMER' ? true : !!item.rawMaterialId
  const status = deriveManufacturing({
    hasDrawing: !!primary?.filePath, hasModel: !!primary?.modelFilePath, drawingApproved: !!primary?.approvedAt,
    dimensions: Number(dimTotal[0]?.n ?? 0), unverifiedDimensions: Number(dimOpen[0]?.n ?? 0),
    hasRouting: steps.length > 0, routingApproved: !!routing?.approvedAt, routingNeedsReview: !!routing?.needsReview,
    ops, itemReleased: item.status === 'RELEASED', materialOk: materialOk && !!item.stockWeightKg && !!item.weightKg,
  })

  return {
    ...status,
    ops,
    model: { revisionId: primary?.id ?? null, hasModel: !!primary?.modelFilePath, hasDrawing: !!primary?.filePath },
    material: { spec: item.materialSpec, stockWeightKg: num(item.stockWeightKg), finishWeightKg: num(item.weightKg), startFrom: item.startFrom },
  }
}

export const itemManufacturingController = {
  get: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await itemManufacturing(req.params.id)) } catch (err) { next(err) }
  },
}
