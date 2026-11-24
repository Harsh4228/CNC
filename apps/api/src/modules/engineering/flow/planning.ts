// Process plan, NC programs and setup plans from AI.
import * as fs from 'fs'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawings, drawingRevisions, drawingExtractions, drawingDimensions, items, machines, operations, itemRoutings, routingOperations, tools, ncPrograms, ncProgramVersions, operationTools, fixtureAssets } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { isAiConfigured, isAiReadableDrawing, planProcess, generateNcCode, generateSetupPlan, ensureNcPlaceholders, type SetupPlan } from '@/services/ai.service'
import { addNcVersion } from '../ncProgramVersions'
import { type MachineRow, assertPlanSource, balloonOrder, controllerFor, dimensionColumns, itemModelSummary, loadRevision, machineForAi, machineInfoColumns } from './shared'

// ─── 2. PROCESS PLAN ───────────────────────────────────────────────────────

export const planProcessForRevision = async (revisionId: string) => {
  if (!isAiConfigured()) throw new AppError('AI is not available for your company. Ask SpindleIQ support to switch it on.', 503)
  const rev = await loadRevision(revisionId)
  await assertPlanSource(rev, 'plan the process')
  const [extraction] = await db.select().from(drawingExtractions).where(eq(drawingExtractions.revisionId, revisionId)).limit(1)
  const dims = (await db.select(dimensionColumns).from(drawingDimensions).where(eq(drawingDimensions.revisionId, revisionId))).sort(balloonOrder)
  if (!dims.length) throw new AppError('No dimensions on this drawing yet. Extract the drawing (or add dimensions) first.', 400)

  const [opMaster, shopMachines, toolMaster] = await Promise.all([
    db.select({ code: operations.code, name: operations.name, operationType: operations.operationType })
      .from(operations).where(eq(operations.isActive, true)).orderBy(asc(operations.code)),
    db.select(machineInfoColumns).from(machines).where(eq(machines.isActive, true)).orderBy(asc(machines.code)),
    db.select({ code: tools.code, name: tools.name, toolType: tools.toolType, specification: tools.specification })
      .from(tools).where(eq(tools.isActive, true)).orderBy(asc(tools.code)),
  ])

  const refs = dims.map((d, i) => ({ ref: `D${i + 1}`, dim: d }))
  const byRef = new Map(refs.map(r => [r.ref, r.dim]))
  let notes: string[] = []
  try { notes = extraction?.notes ? JSON.parse(extraction.notes) : [] } catch { /* legacy plain text */ }

  const plan = await planProcess({
    filePath: rev.filePath && isAiReadableDrawing(rev.filePath) && fs.existsSync(rev.filePath) ? rev.filePath : null,
    itemName: `${rev.itemName} (${rev.itemCode})`,
    material: rev.material ?? extraction?.material ?? null,
    partType: extraction?.partType ?? null,
    partDescription: extraction?.partDescription ?? null,
    stockSuggestion: extraction?.stockSuggestion ?? null,
    generalTolerance: extraction?.generalTolerance ?? null,
    sizeVariant: extraction?.selectedVariant ?? null,
    notes,
    dimensions: refs.map(({ ref, dim }) => ({ ref, ...dim })),
    operationMaster: opMaster,
    toolMaster,
    machines: shopMachines.map(machineForAi),
    modelSummary: await itemModelSummary(rev.itemId),
  })

  const assigned = new Set<string>()
  const ops = plan.operations
    .sort((a, b) => a.sequence - b.sequence)
    .map(op => {
      const dimensionIds = op.dimensionRefs.flatMap(r => {
        const d = byRef.get(r.trim().toUpperCase())
        if (!d || assigned.has(d.id)) return []
        assigned.add(d.id)
        return [d.id]
      })
      const matched = opMaster.find(m => m.code === op.existingOperationCode)
      const toolCodes = new Set(toolMaster.map(t => t.code.toUpperCase()))
      const opTools = op.tools.map(t => ({ ...t, existingToolCode: t.existingToolCode && toolCodes.has(t.existingToolCode.toUpperCase()) ? t.existingToolCode : null }))
      return { ...op, tools: opTools, existingOperationCode: matched ? matched.code : null, dimensionIds }
    })
  const unassigned = refs.filter(r => !assigned.has(r.dim.id))

  return {
    revisionId,
    itemId: rev.itemId,
    summary: plan.summary,
    rawMaterial: plan.rawMaterial,
    assumptions: [
      ...plan.assumptions,
      ...(unassigned.length ? [`Not assigned to any operation: ${unassigned.map(r => r.dim.balloonNo ? `#${r.dim.balloonNo}` : r.dim.dimensionName).join(', ')} — assign them after confirming.`] : []),
    ],
    operations: ops,
    dimensions: refs.map(({ ref, dim }) => ({
      id: dim.id, ref, balloonNo: dim.balloonNo, dimensionName: dim.dimensionName, isCritical: dim.isCritical,
    })),
  }
}

// ─── 3. NC PROGRAMS ────────────────────────────────────────────────────────

export const generateNcCodeForOperation = async (routingOperationId: string, opts: { machineId?: string | null; controller?: string | null; programRef?: string | null; ncVersionId?: string | null }) => {
  if (!isAiConfigured()) throw new AppError('AI is not available for your company. Ask SpindleIQ support to switch it on.', 503)

  const [op] = await db
    .select({
      id: routingOperations.id, routingId: routingOperations.routingId, sequence: routingOperations.sequence,
      machineType: routingOperations.machineType, isExternal: routingOperations.isExternal,
      cuttingSpeedMmin: routingOperations.cuttingSpeedMmin, feedMmRev: routingOperations.feedMmRev,
      depthOfCutMm: routingOperations.depthOfCutMm, spindleRpm: routingOperations.spindleRpm,
      coolantType: routingOperations.coolantType, fixtureCode: routingOperations.fixtureCode,
      surfaceFinishRa: routingOperations.surfaceFinishRa, workInstructions: routingOperations.workInstructions,
      notes: routingOperations.notes, ncProgramRef: routingOperations.ncProgramRef,
      operationName: operations.name, operationType: operations.operationType,
      itemId: itemRoutings.itemId, itemName: items.name, itemCode: items.code,
      drawingNo: items.drawingNo, material: items.materialSpec,
    })
    .from(routingOperations)
    .innerJoin(itemRoutings, eq(routingOperations.routingId, itemRoutings.id))
    .innerJoin(items, eq(itemRoutings.itemId, items.id))
    .leftJoin(operations, eq(routingOperations.operationId, operations.id))
    .where(eq(routingOperations.id, routingOperationId))
    .limit(1)
  if (!op) throw new AppError('Routing operation not found', 404)
  if (op.isExternal) throw new AppError('This is an external (subcontracted) operation — it has no NC program.', 400)

  const [previous, dims, currentRev] = await Promise.all([
    db.select({ sequence: routingOperations.sequence, name: operations.name, machineType: routingOperations.machineType })
      .from(routingOperations).leftJoin(operations, eq(routingOperations.operationId, operations.id))
      .where(and(eq(routingOperations.routingId, op.routingId), sql`${routingOperations.sequence} < ${op.sequence}`))
      .orderBy(asc(routingOperations.sequence)),
    db.select(dimensionColumns).from(drawingDimensions).where(eq(drawingDimensions.routingOperationId, routingOperationId)),
    db.select({ id: drawingRevisions.id, filePath: drawingRevisions.filePath })
      .from(drawingRevisions).innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
      .where(and(eq(drawings.itemId, op.itemId), eq(drawingRevisions.isCurrent, true))).limit(1),
  ])
  const rev = currentRev[0]
  const [extraction] = rev
    ? await db.select({ stock: drawingExtractions.stockSuggestion, material: drawingExtractions.material, size: drawingExtractions.selectedVariant })
      .from(drawingExtractions).where(eq(drawingExtractions.revisionId, rev.id)).limit(1)
    : []

  // Machine: the one asked for, else the first active machine of this operation's type
  let machine: (MachineRow & { id: string }) | undefined
  if (opts.machineId) {
    ;[machine] = await db.select(machineInfoColumns).from(machines).where(eq(machines.id, opts.machineId)).limit(1)
    if (!machine) throw new AppError('Machine not found', 404)
  } else if (op.machineType) {
    ;[machine] = await db.select(machineInfoColumns).from(machines)
      .where(and(eq(machines.isActive, true), sql`${machines.machineType}::text = ${op.machineType.toUpperCase()}`))
      .orderBy(asc(machines.code)).limit(1)
  }
  const controller = opts.controller || controllerFor(machine?.controllerMake)
  const programRef = opts.programRef || op.ncProgramRef || `${op.itemCode}-OP${op.sequence}`

  // Programmer workflow: the code follows the version's setup plan — only once a person has approved that plan
  let setupPlan: SetupPlan | null = null
  if (opts.ncVersionId) {
    const [ver] = await db
      .select({ setupPlan: ncProgramVersions.setupPlan, approvedAt: ncProgramVersions.setupPlanApprovedAt, status: ncProgramVersions.status })
      .from(ncProgramVersions)
      .innerJoin(ncPrograms, eq(ncProgramVersions.ncProgramId, ncPrograms.id))
      .where(and(eq(ncProgramVersions.id, opts.ncVersionId), eq(ncPrograms.routingOperationId, routingOperationId)))
      .limit(1)
    if (!ver) throw new AppError('NC program version not found for this operation', 404)
    if (ver.status !== 'DRAFT') throw new AppError('Code can only be generated for a draft version', 409)
    if (!ver.setupPlan || !ver.approvedAt) throw new AppError('Approve the setup plan first — the code is written from it', 409)
    setupPlan = ver.setupPlan as SetupPlan
  }

  const result = await generateNcCode({
    filePath: rev?.filePath && isAiReadableDrawing(rev.filePath) && fs.existsSync(rev.filePath) ? rev.filePath : null,
    programRef,
    programNo: `O${String(op.sequence).padStart(4, '0')}`,
    controller,
    machine: machine ? machineForAi(machine) : null,
    machineType: op.machineType ?? 'VMC',
    operation: {
      sequence: op.sequence, name: op.operationName ?? 'Operation', fixtureCode: op.fixtureCode,
      workInstructions: op.workInstructions, cuttingSpeedMmin: op.cuttingSpeedMmin, feedMmRev: op.feedMmRev,
      depthOfCutMm: op.depthOfCutMm, spindleRpm: op.spindleRpm, coolantType: op.coolantType,
      surfaceFinishRa: op.surfaceFinishRa, notes: op.notes,
    },
    previousOperations: previous.map(p => ({ sequence: p.sequence, name: p.name ?? 'Operation', machineType: p.machineType })),
    itemName: op.itemName, itemCode: op.itemCode, drawingNo: op.drawingNo,
    material: op.material ?? extraction?.material ?? null,
    stock: extraction?.stock ?? null,
    sizeVariant: extraction?.size ?? null,
    dimensions: dims.sort(balloonOrder),
    setupPlan,
  })

  return {
    ...result,
    // Every NEEDS_CAM feature keeps its placeholder, even when the AI left one out
    code: setupPlan ? ensureNcPlaceholders(result.code, setupPlan) : result.code,
    programRef,
    controller,
    machineId: machine?.id ?? null,
    machineName: machine ? `${machine.code} — ${machine.name}` : null,
    operationId: routingOperationId,
    dimensionCount: dims.length,
  }
}

// ─── 4. SETUP PLAN ─────────────────────────────────────────────────────────

/**
 * AI setup plan generation for a routing operation.
 * Loads ALL data from the DB — the AI prompt is built entirely from DB rows.
 * Never puts client-provided text into the prompt as instructions.
 */
export const generateSetupPlanForOperation = async (routingOperationId: string, opts: { machineId?: string | null; userId: string; ncVersionId?: string | null }) => {
  if (!isAiConfigured()) throw new AppError('AI is not available for your company. Ask SpindleIQ support to switch it on.', 503)

  const [op] = await db
    .select({
      id: routingOperations.id, routingId: routingOperations.routingId, sequence: routingOperations.sequence,
      machineType: routingOperations.machineType, isExternal: routingOperations.isExternal,
      cuttingSpeedMmin: routingOperations.cuttingSpeedMmin, feedMmRev: routingOperations.feedMmRev,
      depthOfCutMm: routingOperations.depthOfCutMm, spindleRpm: routingOperations.spindleRpm,
      coolantType: routingOperations.coolantType, fixtureCode: routingOperations.fixtureCode,
      workInstructions: routingOperations.workInstructions, notes: routingOperations.notes,
      operationName: operations.name,
      itemId: itemRoutings.itemId, itemName: items.name, itemCode: items.code, material: items.materialSpec,
    })
    .from(routingOperations)
    .innerJoin(itemRoutings, eq(routingOperations.routingId, itemRoutings.id))
    .innerJoin(items, eq(itemRoutings.itemId, items.id))
    .leftJoin(operations, eq(routingOperations.operationId, operations.id))
    .where(eq(routingOperations.id, routingOperationId))
    .limit(1)
  if (!op) throw new AppError('Routing operation not found', 404)
  if (op.isExternal) throw new AppError('This is an external (subcontracted) operation — it has no setup plan.', 400)

  const [previous, dims, currentRev] = await Promise.all([
    db.select({ sequence: routingOperations.sequence, name: operations.name, machineType: routingOperations.machineType })
      .from(routingOperations).leftJoin(operations, eq(routingOperations.operationId, operations.id))
      .where(and(eq(routingOperations.routingId, op.routingId), sql`${routingOperations.sequence} < ${op.sequence}`))
      .orderBy(asc(routingOperations.sequence)),
    db.select(dimensionColumns).from(drawingDimensions).where(eq(drawingDimensions.routingOperationId, routingOperationId)),
    db.select({ id: drawingRevisions.id, filePath: drawingRevisions.filePath })
      .from(drawingRevisions).innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
      .where(and(eq(drawings.itemId, op.itemId), eq(drawingRevisions.isCurrent, true))).limit(1),
  ])
  const rev = currentRev[0]
  const [extraction] = rev
    ? await db.select({ stock: drawingExtractions.stockSuggestion, material: drawingExtractions.material, partType: drawingExtractions.partType })
      .from(drawingExtractions).where(eq(drawingExtractions.revisionId, rev.id)).limit(1)
    : []

  // If a machineId is given, verify it exists in the DB (never trust client for prompt data)
  if (opts.machineId) {
    const [m] = await db.select({ id: machines.id }).from(machines).where(eq(machines.id, opts.machineId)).limit(1)
    if (!m) throw new AppError('Machine not found', 404)
  }
  // Planning for a version that is already open (the version page): checked before the paid AI call
  let target: { id: string; ncProgramId: string } | null = null
  if (opts.ncVersionId) {
    const [ver] = await db
      .select({ id: ncProgramVersions.id, ncProgramId: ncProgramVersions.ncProgramId, status: ncProgramVersions.status })
      .from(ncProgramVersions)
      .innerJoin(ncPrograms, eq(ncProgramVersions.ncProgramId, ncPrograms.id))
      .where(and(eq(ncProgramVersions.id, opts.ncVersionId), eq(ncPrograms.routingOperationId, routingOperationId)))
      .limit(1)
    if (!ver) throw new AppError('NC program version not found for this operation', 404)
    if (ver.status !== 'DRAFT') throw new AppError('A setup plan can only be made for a draft version', 409)
    target = ver
  }

  // The step's tools and the shop's fixtures, as data for the plan (fixtures: what the tool room has in service)
  const [stepTools, shopFixtures] = await Promise.all([
    db.select({ toolId: tools.id, position: operationTools.toolPosition, name: tools.name, type: tools.toolType, spec: tools.specification, insertGrade: operationTools.insertGrade })
      .from(operationTools).innerJoin(tools, eq(operationTools.toolId, tools.id))
      .where(eq(operationTools.routingOperationId, routingOperationId)).orderBy(asc(operationTools.toolPosition)),
    db.select({ id: fixtureAssets.id, code: fixtureAssets.code, name: fixtureAssets.name, type: fixtureAssets.assetType })
      .from(fixtureAssets).where(inArray(fixtureAssets.status, ['AVAILABLE', 'IN_USE']))
      .orderBy(asc(fixtureAssets.code)).limit(60),
  ])

  const aiPlan = await generateSetupPlan({
    filePath: rev?.filePath && isAiReadableDrawing(rev.filePath) && fs.existsSync(rev.filePath) ? rev.filePath : null,
    operation: {
      sequence: op.sequence,
      name: op.operationName ?? 'Operation',
      machineType: op.machineType,
      fixtureCode: op.fixtureCode,
      workInstructions: op.workInstructions,
      cuttingSpeedMmin: op.cuttingSpeedMmin,
      feedMmRev: op.feedMmRev,
      depthOfCutMm: op.depthOfCutMm,
      spindleRpm: op.spindleRpm,
      coolantType: op.coolantType,
      notes: op.notes,
    },
    previousOperations: previous.map(p => ({ sequence: p.sequence, name: p.name ?? 'Operation', machineType: p.machineType })),
    itemName: op.itemName,
    itemCode: op.itemCode,
    material: op.material ?? extraction?.material ?? null,
    stock: extraction?.stock ?? null,
    partType: extraction?.partType ?? null,
    dimensions: dims.sort(balloonOrder),
    stepTools,
    fixtures: shopFixtures,
    modelSummary: await itemModelSummary(op.itemId),
  })
  // A suggested fixture that is one of the shop's is linked to it; tools named like the step's tools keep their id
  const setupPlan: SetupPlan = {
    ...aiPlan,
    operations: aiPlan.operations.map(o => {
      const fixture = o.fixtureSuggestion ? shopFixtures.find(f => f.code.toUpperCase() === o.fixtureSuggestion!.trim().toUpperCase()) : undefined
      return {
        ...o,
        fixtureId: fixture?.id ?? null, fixtureCode: fixture?.code ?? null, fixtureName: fixture?.name ?? null,
        tools: (o.tools ?? []).map(t => ({ ...t, toolId: stepTools.find(st => st.name.toLowerCase() === t.description.toLowerCase())?.toolId ?? null })),
      }
    }),
  }

  // The plan is a suggestion until the programmer approves it (approval cleared on a new plan)
  if (target) {
    await db.update(ncProgramVersions)
      .set({ setupPlan: setupPlan as unknown as Record<string, unknown>, setupPlanApprovedBy: null, setupPlanApprovedAt: null })
      .where(eq(ncProgramVersions.id, target.id))
    return {
      setupPlan, operationId: routingOperationId, opName: op.operationName ?? 'Operation', itemId: op.itemId,
      programId: target.ncProgramId, versionId: target.id,
    }
  }

  // Otherwise a new DRAFT version (no code yet) so the programmer has somewhere to work on it
  const programRef = `${op.itemCode}-OP${op.sequence}`
  const { programId, version } = await db.transaction(tx => addNcVersion(tx, {
    routingOperationId,
    programNo: programRef,
    filePath: null,
    machineId: opts.machineId ?? null,
    notes: 'AI setup plan generated — approve it, then put the code in',
    setupPlan: setupPlan as unknown as Record<string, unknown>,
    userId: opts.userId,
  }))

  return {
    setupPlan,
    operationId: routingOperationId,
    opName: op.operationName ?? 'Operation',
    itemId: op.itemId,
    programId,
    versionId: version.id,
  }
}
