// Process plan, NC programs and setup plans from AI.
import * as fs from 'fs'
import { listMachineTypes } from '@/modules/master/machineTypes'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawings, drawingRevisions, drawingExtractions, drawingDimensions, items, machines, operations, itemRoutings, routingOperations, tools, ncPrograms, ncProgramVersions, operationTools, fixtureAssets, cuttingInserts, vendors } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { isAiConfigured, isAiReadableDrawing, planProcess, generateNcCode, generateSetupPlan, ensureNcPlaceholders, type SetupPlan } from '@/services/ai.service'
import { addNcVersion } from '../ncProgramVersions'
import { camPlanForItem, camStepForOperation, type CamChoices } from '@/modules/cam/cam.plan'
import { loadMachineKinds } from '@/modules/cam/routeShop.service'
import { camKindFor } from '@/modules/cam/routeShop'
import {
  camSummaryText, choicesDiffer, choicesFromOps, choicesFromPlan, markEngineerValues, mergeCamSteps, remapCamSetups,
  type CamOperation, type FromInstruction,
} from './camMerge'
import { type MachineRow, assertPlanSource, balloonOrder, controllerFor, dimensionColumns, itemModelSummary, loadRevision, machineForAi, machineInfoColumns } from './shared'

// ─── 2. PROCESS PLAN ───────────────────────────────────────────────────────

/** One step of a plan being improved — the plan under review (sent by the screen) or the saved routing */
export interface PreviousStep {
  sequence: number; operationName: string; machineType?: string | null; isExternal?: boolean; vendorCode?: string | null
  setupTimeMin?: number | null; cycleTimeMin?: number | null; balloons?: string[]; tools?: string[]
  /** The CAM program the step runs (its number ends with the setup's key: T1, VA, VR, C1 …) */
  camProgramRef?: string | null
  /** Values the engineer gave (instructions or edits): kept when planned again */
  fromInstructions?: FromInstruction[]
  cuttingSpeedMmin?: number | null; feedMmRev?: number | null
}

const VALUE_NAME: Record<FromInstruction, string> = { SETUP_TIME: 'setup time', CYCLE_TIME: 'cycle time', CUTTING_DATA: 'cutting data' }

/** The earlier plan as the AI reads it */
export const previousPlanText = (steps: PreviousStep[]) => [...steps].sort((a, b) => a.sequence - b.sequence).map(s => [
  `- Step ${s.sequence}: ${s.operationName}`,
  s.isExternal ? ` [OUTSIDE${s.vendorCode ? `, vendor ${s.vendorCode}` : ''}]` : s.machineType ? ` [${s.machineType}]` : '',
  s.camProgramRef ? `; runs CAM program ${s.camProgramRef}` : '',
  s.setupTimeMin || s.cycleTimeMin ? `; setup ${s.setupTimeMin ?? 0} min, cycle ${s.cycleTimeMin ?? 0} min` : '',
  s.cuttingSpeedMmin || s.feedMmRev ? `; cutting ${[s.cuttingSpeedMmin && `Vc ${s.cuttingSpeedMmin} m/min`, s.feedMmRev && `feed ${s.feedMmRev} mm/rev`].filter(Boolean).join(', ')}` : '',
  s.fromInstructions?.length ? `; set by the engineer: ${s.fromInstructions.map(f => VALUE_NAME[f]).join(', ')}` : '',
  s.balloons?.length ? `; makes balloons ${s.balloons.join(', ')}` : '; no drawing dimensions',
  s.tools?.length ? `; tools: ${s.tools.join(' | ')}` : '',
].join('')).join('\n')

/** The item's saved routing steps, in the shape of a previous plan (null when it has none) */
const savedRouting = async (itemId: string): Promise<PreviousStep[] | null> => {
  const [routing] = await db.select({ id: itemRoutings.id }).from(itemRoutings)
    .where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, true))).limit(1)
  if (!routing) return null
  const steps = await db.select({
    id: routingOperations.id, sequence: routingOperations.sequence, name: operations.name, machineType: routingOperations.machineType,
    isExternal: routingOperations.isExternal, vendorCode: vendors.code, setup: routingOperations.setupTimeMin, cycle: routingOperations.cycleTimeMin,
    programRef: routingOperations.ncProgramRef, vc: routingOperations.cuttingSpeedMmin, feed: routingOperations.feedMmRev,
  }).from(routingOperations)
    .leftJoin(operations, eq(routingOperations.operationId, operations.id))
    .leftJoin(vendors, eq(routingOperations.vendorId, vendors.id))
    .where(eq(routingOperations.routingId, routing.id)).orderBy(asc(routingOperations.sequence))
  if (!steps.length) return null
  const ids = steps.map(s => s.id)
  const [stepTools, dims] = await Promise.all([
    db.select({ op: operationTools.routingOperationId, pos: operationTools.toolPosition, tool: tools.code, insert: cuttingInserts.code, life: operationTools.expectedLifePieces })
      .from(operationTools).innerJoin(tools, eq(operationTools.toolId, tools.id)).leftJoin(cuttingInserts, eq(operationTools.insertId, cuttingInserts.id))
      .where(inArray(operationTools.routingOperationId, ids)),
    db.select({ op: drawingDimensions.routingOperationId, balloon: drawingDimensions.balloonNo, name: drawingDimensions.dimensionName })
      .from(drawingDimensions).where(inArray(drawingDimensions.routingOperationId, ids)),
  ])
  const num = (v: string | null) => (v == null ? null : Number(v))
  return steps.map(s => ({
    sequence: s.sequence, operationName: s.name ?? 'Step', machineType: s.machineType, isExternal: s.isExternal, vendorCode: s.vendorCode,
    setupTimeMin: num(s.setup), cycleTimeMin: num(s.cycle), camProgramRef: s.programRef, cuttingSpeedMmin: num(s.vc), feedMmRev: num(s.feed),
    balloons: dims.filter(d => d.op === s.id).map(d => (d.balloon ? `#${d.balloon}` : d.name)),
    tools: stepTools.filter(t => t.op === s.id).map(t => [t.pos, t.tool, t.insert && `+ ${t.insert}`, t.life && `(${t.life} pcs${t.insert ? '/edge' : ''})`].filter(Boolean).join(' ')),
  }))
}

export const planProcessForRevision = async (revisionId: string, opts: { instructions?: string | null; previousPlan?: PreviousStep[] | null; withoutModel?: boolean } = {}) => {
  if (!isAiConfigured()) throw new AppError('AI is not available for your company. Ask SpindleIQ support to switch it on.', 503)
  const rev = await loadRevision(revisionId)
  await assertPlanSource(rev, 'plan the process')
  const [extraction] = await db.select().from(drawingExtractions).where(eq(drawingExtractions.revisionId, revisionId)).limit(1)
  const dims = (await db.select(dimensionColumns).from(drawingDimensions).where(eq(drawingDimensions.revisionId, revisionId))).sort(balloonOrder)
  if (!dims.length) throw new AppError('No dimensions on this drawing yet. Extract the drawing (or add dimensions) first.', 400)

  const [opMaster, shopMachines, toolMaster, insertMaster, vendorList] = await Promise.all([
    db.select({ code: operations.code, name: operations.name, operationType: operations.operationType })
      .from(operations).where(eq(operations.isActive, true)).orderBy(asc(operations.code)),
    db.select(machineInfoColumns).from(machines).where(eq(machines.isActive, true)).orderBy(asc(machines.code)),
    db.select({ code: tools.code, name: tools.name, toolType: tools.toolType, specification: tools.specification })
      .from(tools).where(eq(tools.isActive, true)).orderBy(asc(tools.code)),
    db.select({ code: cuttingInserts.code, name: cuttingInserts.name, grade: cuttingInserts.grade, cuttingEdges: cuttingInserts.cuttingEdges })
      .from(cuttingInserts).where(eq(cuttingInserts.isActive, true)).orderBy(asc(cuttingInserts.code)),
    db.select({ code: vendors.code, name: vendors.name, vendorType: vendors.vendorType })
      .from(vendors).where(eq(vendors.isActive, true)).orderBy(asc(vendors.code)),
  ])
  const kinds = rev.itemId ? await loadMachineKinds() : null
  const kindOf = (type: string | null | undefined) => (kinds ? camKindFor(type, kinds.types, kinds.machines) : null)
  // The plan being improved: the one under review, else the routing saved for the item
  const earlier = opts.previousPlan?.length ? opts.previousPlan : rev.itemId ? await savedRouting(rev.itemId) : null
  // The machining steps come from the item's 3D model (CAM): its code, tools and times are the steps' own. CAM is made the
  // way the plan being improved has it (its machine types, its radial holes, the cutting data the engineer gave), so the
  // AI sees the setups that plan runs.
  const before: CamChoices = earlier ? { ...choicesFromPlan(earlier, kindOf), cuttingSource: 'as the engineer asked' } : {}
  let cam = rev.itemId ? await camPlanForItem(rev.itemId, before) : null
  if (!cam && !opts.withoutModel) {
    throw new AppError('This item has no 3D model yet. Upload its 3D model (STEP, Parasolid, or the NX / SolidWorks / Solid Edge part file) in CAM, or under Engineering → Drawings, then plan again: the setups, code and times are made from the model.', 422)
  }
  // Times and cutting data a person changed on that plan stay theirs
  const previous = earlier && cam ? markEngineerValues(earlier, cam) : earlier

  const refs = dims.map((d, i) => ({ ref: `D${i + 1}`, dim: d }))
  const byRef = new Map(refs.map(r => [r.ref, r.dim]))
  let notes: string[] = []
  try { notes = extraction?.notes ? JSON.parse(extraction.notes) : [] } catch { /* legacy plain text */ }

  const plan = await planProcess({
    machineTypes: await listMachineTypes(),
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
    insertMaster,
    vendors: vendorList.map(v => ({ ...v, vendorType: String(v.vendorType) })),
    instructions: opts.instructions ?? null,
    previousPlan: previous ? previousPlanText(previous) : null,
    machines: shopMachines.map(machineForAi),
    modelSummary: [await itemModelSummary(rev.itemId), cam && camSummaryText(cam)].filter(Boolean).join('\n\n') || null,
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
      const insertCodes = new Set(insertMaster.map(t => t.code.toUpperCase()))
      const opTools = op.tools.map(t => ({
        ...t,
        existingToolCode: t.existingToolCode && toolCodes.has(t.existingToolCode.toUpperCase()) ? t.existingToolCode : null,
        existingInsertCode: t.existingInsertCode && insertCodes.has(t.existingInsertCode.toUpperCase()) ? t.existingInsertCode : null,
      }))
      const vendor = op.isExternal && op.vendorCode ? vendorList.find(v => v.code.toUpperCase() === op.vendorCode!.trim().toUpperCase()) : undefined
      return { ...op, tools: op.isExternal ? [] : opTools, vendorCode: vendor?.code ?? null, existingOperationCode: matched ? matched.code : null, dimensionIds }
    })
  let planned: ((typeof ops)[number] | CamOperation)[] = ops
  let mergeNotes: string[] = []
  if (cam && rev.itemId) {
    // What the plan asks of CAM (from the engineer's instructions): another machine type of the same kind, the radial
    // holes the other way, the cutting data they gave. The code, limits and times are then made that way, and the
    // AI's setup numbers are moved onto that run.
    let mapped = ops
    let leftOut = plan.camSetupsLeftOut
    const want = choicesFromOps(ops, cam, kindOf, plan.radialHoles ?? before.radial ?? null)
    if (choicesDiffer(cam, want, before)) {
      const again = await camPlanForItem(rev.itemId, { types: { ...before.types, ...want.types }, radial: want.radial, cutting: want.cutting, cuttingSource: 'as the engineer asked' })
      if (again) {
        ;({ ops: mapped, leftOut } = remapCamSetups(ops, leftOut, cam, again))
        cam = again
      }
    }
    const fixed = new Set(plan.fixedDimensionRefs.flatMap(r => { const d = byRef.get(r.trim().toUpperCase()); return d ? [d.id] : [] }))
    const merged = mergeCamSteps(mapped, cam, kindOf, dims, { leftOut, fixed })
    planned = merged.operations
    mergeNotes = merged.notes
  }
  const placed = new Set(planned.flatMap(o => o.dimensionIds))
  const unassigned = refs.filter(r => !placed.has(r.dim.id))
  // The engineer listed the steps ("Op 1: …", "Step 2 – …"): say so when the plan has a different number
  const listed = (opts.instructions ?? '').split(/\r?\n/).filter(l => /^\s*[-*•]?\s*(op(eration)?|step|setup)\s*\.?\s*\d+\s*[:.)–-]/i.test(l)).length
  const countWarning = listed && listed !== planned.length
    ? [`You listed ${listed} steps; this plan has ${planned.length}. Check which one is ${planned.length < listed ? 'missing' : 'extra'} and tell the AI again, or fix it here.`]
    : []
  const fromModel = planned.filter(o => 'camProgram' in o).length

  return {
    revisionId,
    itemId: rev.itemId,
    summary: plan.summary,
    rawMaterial: plan.rawMaterial,
    instructions: opts.instructions?.trim() || null,
    improvedFrom: previous ? (opts.previousPlan?.length ? 'review' : 'saved') : null,
    vendors: vendorList.map(v => ({ code: v.code, name: v.name })),
    assumptions: [
      ...countWarning,
      ...plan.assumptions,
      ...(cam ? [
        `Machining setups, code and times are made from the 3D model (${cam.drawingNo}) by CAM: ${fromModel} of its ${cam.steps.length} setup(s) are in this plan. Check each program against the drawing and prove it out before release.`,
        ...mergeNotes,
        ...cam.assumptions,
        ...cam.warnings,
      ] : []),
      ...(unassigned.length ? [`Not assigned to any operation: ${unassigned.map(r => r.dim.balloonNo ? `#${r.dim.balloonNo}` : r.dim.dimensionName).join(', ')} — assign them after confirming.`] : []),
    ],
    operations: planned,
    dimensions: refs.map(({ ref, dim }) => ({
      id: dim.id, ref, balloonNo: dim.balloonNo, dimensionName: dim.dimensionName, isCritical: dim.isCritical,
    })),
  }
}

// ─── 3. NC PROGRAMS ────────────────────────────────────────────────────────

/**
 * A machining step's code from the item's 3D model (CAM): the n-th lathe (or mill) step of the routing gets CAM's
 * n-th lathe (or mill) setup. Null for a step that is not machining here. No model: the person is asked for one.
 */
const camCodeForOperation = async (routingOperationId: string) => {
  const [op] = await db.select({
    id: routingOperations.id, routingId: routingOperations.routingId, sequence: routingOperations.sequence, machineType: routingOperations.machineType,
    isExternal: routingOperations.isExternal, operationType: operations.operationType, itemId: itemRoutings.itemId, itemCode: items.code,
    programRef: routingOperations.ncProgramRef, vc: routingOperations.cuttingSpeedMmin, feed: routingOperations.feedMmRev,
  }).from(routingOperations)
    .innerJoin(itemRoutings, eq(routingOperations.routingId, itemRoutings.id))
    .innerJoin(items, eq(itemRoutings.itemId, items.id))
    .leftJoin(operations, eq(routingOperations.operationId, operations.id))
    .where(eq(routingOperations.id, routingOperationId)).limit(1)
  if (!op || op.isExternal || op.operationType !== 'MACHINING') return null
  const siblings = await db.select({ id: routingOperations.id, machineType: routingOperations.machineType })
    .from(routingOperations).leftJoin(operations, eq(routingOperations.operationId, operations.id))
    .where(and(eq(routingOperations.routingId, op.routingId), eq(routingOperations.isExternal, false), eq(operations.operationType, 'MACHINING')))
    .orderBy(asc(routingOperations.sequence))
  const made = await camStepForOperation({
    id: op.id, machineType: op.machineType, machining: true, itemId: op.itemId, siblings, programRef: op.programRef,
    cutting: await stepCutting(op.id, op.vc, op.feed),
  })
  if (!made) return null
  const { cam, step } = made
  return {
    programNo: step.program.ref, controller: step.program.controller, code: step.program.code,
    toolList: step.tools.map(t => ({ toolNo: t.position, description: t.name, offset: null, speed: null, feed: null })),
    workOffset: 'G54', setupNotes: step.notes, estimatedCycleTimeMin: Math.round(step.program.minutes * 100) / 100,
    warnings: ['Made by CAM from the 3D model. Simulate and prove it out before release.', ...cam.warnings],
    programRef: step.program.ref, machineId: null, machineName: null, operationId: routingOperationId, dimensionCount: 0,
  }
}

/** A routing step's own cutting data (speed, feed and its tools' speeds) — the CAM program is made with it */
const stepCutting = async (routingOperationId: string, vc: string | null, feed: string | null) => {
  const rows = await db.select({ toolType: tools.toolType, speed: operationTools.cuttingSpeedMmin })
    .from(operationTools).innerJoin(tools, eq(operationTools.toolId, tools.id))
    .where(eq(operationTools.routingOperationId, routingOperationId)).orderBy(asc(operationTools.toolPosition))
  const n = (v: string | null) => (v == null ? null : Number(v))
  return { cuttingSpeedMmin: n(vc), feedMmRev: n(feed), tools: rows.map(r => ({ toolType: String(r.toolType ?? ''), cuttingSpeedMmin: n(r.speed) })) }
}

export const generateNcCodeForOperation = async (routingOperationId: string, opts: { machineId?: string | null; controller?: string | null; programRef?: string | null; ncVersionId?: string | null }) => {
  const fromModel = await camCodeForOperation(routingOperationId)
  if (fromModel) return { ...fromModel, programRef: opts.programRef || fromModel.programRef }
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
  const [op] = await db
    .select({
      id: routingOperations.id, routingId: routingOperations.routingId, sequence: routingOperations.sequence,
      machineType: routingOperations.machineType, isExternal: routingOperations.isExternal,
      cuttingSpeedMmin: routingOperations.cuttingSpeedMmin, feedMmRev: routingOperations.feedMmRev,
      depthOfCutMm: routingOperations.depthOfCutMm, spindleRpm: routingOperations.spindleRpm,
      coolantType: routingOperations.coolantType, fixtureCode: routingOperations.fixtureCode,
      workInstructions: routingOperations.workInstructions, notes: routingOperations.notes, ncProgramRef: routingOperations.ncProgramRef,
      operationName: operations.name, operationType: operations.operationType,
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

  // A machining step's setup is made from the item's 3D model (CAM); without a model a person is asked for one
  const siblings = await db.select({ id: routingOperations.id, machineType: routingOperations.machineType })
    .from(routingOperations).leftJoin(operations, eq(routingOperations.operationId, operations.id))
    .where(and(eq(routingOperations.routingId, op.routingId), eq(routingOperations.isExternal, false), eq(operations.operationType, 'MACHINING')))
    .orderBy(asc(routingOperations.sequence))
  const made = await camStepForOperation({
    id: op.id, machineType: op.machineType, machining: op.operationType === 'MACHINING', itemId: op.itemId, siblings, programRef: op.ncProgramRef,
    cutting: await stepCutting(op.id, op.cuttingSpeedMmin, op.feedMmRev),
  })
  if (!made && !isAiConfigured()) throw new AppError('AI is not available for your company. Ask SpindleIQ support to switch it on.', 503)

  const aiPlan = made ? {
    assumptions: [
      `Made by CAM from the 3D model (${made.cam.drawingNo}): the clamping, zero and features follow the program that is made for this step.`,
      'Clamping, jaws and fixture are a suggestion — the programmer decides them and approves the plan.',
      ...made.cam.warnings,
    ],
    operations: [{ opNo: String(op.sequence), machineType: op.machineType ?? '', ...made.step.setup }],
    programmingNotes: 'The code for this setup is made from the same 3D model, so it follows these features.',
  } : await generateSetupPlan({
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
