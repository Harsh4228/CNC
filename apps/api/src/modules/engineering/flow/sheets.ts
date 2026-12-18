// Setup sheet and tool offset sheet data.
import { and, asc, eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { camToolSpecs, drawingDimensions, items, machines, operations, routingOperations, gauges, tools, ncPrograms, ncProgramVersions, operationTools, operationGauges } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { type SetupPlan } from '@/services/ai.service'
import { balloonOrder, dimensionColumns } from './shared'
import { proofStates } from '../ncProveOut.service'

// ─── 5. SETUP SHEET DATA ───────────────────────────────────────────────────

/**
 * Assemble setup sheet data for a NC program version.
 * No AI call — pure data assembly from routing tables.
 */
export const generateSetupSheetData = async (ncProgramId: string, ncVersionId: string) => {
  const [ver] = await db
    .select({
      id: ncProgramVersions.id, version: ncProgramVersions.version, status: ncProgramVersions.status,
      setupPlan: ncProgramVersions.setupPlan, source: ncProgramVersions.source, notes: ncProgramVersions.notes,
      ncProgramId: ncProgramVersions.ncProgramId,
    })
    .from(ncProgramVersions)
    .where(and(eq(ncProgramVersions.id, ncVersionId), eq(ncProgramVersions.ncProgramId, ncProgramId)))
    .limit(1)
  if (!ver) throw new AppError('NC program version not found', 404)

  const [prog] = await db
    .select({
      id: ncPrograms.id, programNo: ncPrograms.programNo, machineType: ncPrograms.machineType,
      controller: ncPrograms.controller, routingOperationId: ncPrograms.routingOperationId,
      itemId: ncPrograms.itemId, machineId: ncPrograms.machineId,
    })
    .from(ncPrograms)
    .where(eq(ncPrograms.id, ver.ncProgramId))
    .limit(1)
  if (!prog) throw new AppError('NC program not found', 404)

  const [item] = await db
    .select({ id: items.id, name: items.name, code: items.code, materialSpec: items.materialSpec, drawingNo: items.drawingNo })
    .from(items)
    .where(eq(items.id, prog.itemId))
    .limit(1)

  let operation: null | {
    id: string; sequence: number; name: string | null; machineType: string | null;
    fixtureCode: string | null; workInstructions: string | null; notes: string | null
    fixturePhotoFile: string | null; dncProgramNo: string | null
  } = null
  let opTools: Array<{ toolId: string; toolName: string | null; toolType: string | null; specification: string | null; insertGrade: string | null; toolPosition: string | null; quantity: number; camLifeMin?: number | null; camUsedMin?: string | null }> = []
  let opGauges: Array<{ gaugeId: string | null; gaugeName: string | null; gaugeCode: string | null; parameter: string; nominalMm: string | null; unit: string }> = []
  let opDims: typeof dims = []

  const dims = await (prog.routingOperationId
    ? db.select(dimensionColumns).from(drawingDimensions)
      .where(eq(drawingDimensions.routingOperationId, prog.routingOperationId))
    : Promise.resolve([]))

  if (prog.routingOperationId) {
    const [op] = await db
      .select({
        id: routingOperations.id, sequence: routingOperations.sequence,
        machineType: routingOperations.machineType, fixtureCode: routingOperations.fixtureCode,
        workInstructions: routingOperations.workInstructions, notes: routingOperations.notes,
        opName: operations.name, fixturePhotoFile: routingOperations.fixturePhotoFile, dncProgramNo: routingOperations.dncProgramNo,
      })
      .from(routingOperations)
      .leftJoin(operations, eq(routingOperations.operationId, operations.id))
      .where(eq(routingOperations.id, prog.routingOperationId))
      .limit(1)
    if (op) {
      operation = {
        id: op.id, sequence: op.sequence, name: op.opName, machineType: op.machineType, fixtureCode: op.fixtureCode,
        workInstructions: op.workInstructions, notes: op.notes, fixturePhotoFile: op.fixturePhotoFile, dncProgramNo: op.dncProgramNo,
      }
      const [toolRows, gaugeRows] = await Promise.all([
        db.select({
          toolId: operationTools.toolId, toolName: tools.name, toolType: tools.toolType,
          specification: tools.specification, insertGrade: operationTools.insertGrade,
          toolPosition: operationTools.toolPosition, quantity: operationTools.quantity,
          camLifeMin: camToolSpecs.lifeMinutes, camUsedMin: camToolSpecs.usedMinutes,
        })
          .from(operationTools)
          .leftJoin(tools, eq(operationTools.toolId, tools.id))
          .leftJoin(camToolSpecs, eq(camToolSpecs.toolId, operationTools.toolId))
          .where(eq(operationTools.routingOperationId, prog.routingOperationId!)),
        db.select({
          gaugeId: operationGauges.gaugeId, gaugeName: gauges.name, gaugeCode: gauges.code,
          parameter: operationGauges.parameter, nominalMm: operationGauges.nominalMm, unit: operationGauges.unit,
        })
          .from(operationGauges)
          .leftJoin(gauges, eq(operationGauges.gaugeId, gauges.id))
          .where(eq(operationGauges.routingOperationId, prog.routingOperationId!)),
      ])
      opTools = toolRows
      opGauges = gaugeRows
      opDims = dims
    }
  }

  let machine: null | { id: string; name: string; code: string; machineType: string } = null
  if (prog.machineId) {
    const [m] = await db
      .select({ id: machines.id, name: machines.name, code: machines.code, machineType: machines.machineType })
      .from(machines)
      .where(eq(machines.id, prog.machineId))
      .limit(1)
    machine = m ?? null
  }

  return {
    version: { id: ver.id, version: ver.version, status: ver.status, source: ver.source, notes: ver.notes, setupPlan: ver.setupPlan },
    program: { id: prog.id, programNo: prog.programNo, machineType: prog.machineType, controller: prog.controller },
    item,
    operation,
    tools: opTools,
    gauges: opGauges,
    dimensions: opDims.sort(balloonOrder),
    machine,
    proof: (await proofStates([ver.id])).get(ver.id) ?? null,
  }
}

// ─── 6. TOOL OFFSET SHEET DATA ─────────────────────────────────────────────

/**
 * Assemble tool offset sheet data for a NC program version.
 * Returns the tool list for a programmer/setter to fill in measured offsets.
 */
export const generateToolOffsetSheetData = async (ncProgramId: string, ncVersionId: string) => {
  const [ver] = await db
    .select({ id: ncProgramVersions.id, version: ncProgramVersions.version, ncProgramId: ncProgramVersions.ncProgramId, setupPlan: ncProgramVersions.setupPlan })
    .from(ncProgramVersions)
    .where(and(eq(ncProgramVersions.id, ncVersionId), eq(ncProgramVersions.ncProgramId, ncProgramId)))
    .limit(1)
  if (!ver) throw new AppError('NC program version not found', 404)

  const [prog] = await db
    .select({ id: ncPrograms.id, programNo: ncPrograms.programNo, routingOperationId: ncPrograms.routingOperationId })
    .from(ncPrograms)
    .where(eq(ncPrograms.id, ver.ncProgramId))
    .limit(1)
  if (!prog) throw new AppError('NC program not found', 404)

  let toolRows: Array<{
    toolNo: string; description: string; holder: string | null
    expectedDiameterMm: number | null; expectedLengthMm: number | null
    insertGrade: string | null; notes: string | null
  }> = []

  // The approved setup plan's tool list wins: it has the holders and stick-outs the program was simulated with
  const planTools = ((ver.setupPlan as SetupPlan | null)?.operations ?? []).flatMap(o => o.tools ?? [])
  if (planTools.length) {
    toolRows = planTools.map(t => ({
      toolNo: t.toolNo, description: t.description, holder: t.holder, expectedDiameterMm: null,
      expectedLengthMm: t.stickOutMm, insertGrade: null, notes: t.notes,
    }))
  } else if (prog.routingOperationId) {
    const rows = await db
      .select({
        toolPosition: operationTools.toolPosition, toolName: tools.name, toolType: tools.toolType,
        specification: tools.specification, insertGrade: operationTools.insertGrade,
      })
      .from(operationTools)
      .leftJoin(tools, eq(operationTools.toolId, tools.id))
      .where(eq(operationTools.routingOperationId, prog.routingOperationId))
      .orderBy(asc(operationTools.toolPosition))

    toolRows = rows.map((r, i) => ({
      toolNo: r.toolPosition ?? `T${String(i + 1).padStart(2, '0')}`,
      description: r.toolName ?? 'Unknown tool',
      holder: r.toolType,
      expectedDiameterMm: null,  // the setter measures it on the presetter
      expectedLengthMm: null,
      insertGrade: r.insertGrade,
      notes: r.specification,
    }))
  }

  const [op] = prog.routingOperationId
    ? await db
      .select({ opName: operations.name, sequence: routingOperations.sequence })
      .from(routingOperations)
      .leftJoin(operations, eq(routingOperations.operationId, operations.id))
      .where(eq(routingOperations.id, prog.routingOperationId))
      .limit(1)
    : [undefined]

  return {
    programNo: prog.programNo,
    operationName: op ? `Op ${op.sequence} — ${op.opName ?? 'Operation'}` : prog.programNo,
    tools: toolRows,
  }
}
