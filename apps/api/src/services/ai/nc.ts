import { z } from 'zod'
import { type ContentBlock, S, callJson, drawingBlock, nullableNum, nullableStr } from './core'
import { type ProcessDimension, dimensionLine } from './process'
import { type SetupPlan, setupPlanSection } from './setupPlan'

// ═════════════════════════════════════════════════════════════════════════════
// 3. NC PROGRAM GENERATION
// ═════════════════════════════════════════════════════════════════════════════

export const CONTROLLERS = ['FANUC', 'SIEMENS', 'HAAS', 'MAZAK', 'MITSUBISHI', 'HEIDENHAIN', 'OKUMA', 'OTHER'] as const

const ncResultZ = z.object({
  programNo: z.string(),
  controller: z.string(),
  code: z.string(),
  toolList: z.array(z.object({
    toolNo: z.string(),
    description: z.string(),
    offset: nullableStr,
    speed: nullableStr,
    feed: nullableStr,
  })),
  workOffset: z.string(),
  setupNotes: z.array(z.string()),
  estimatedCycleTimeMin: nullableNum,
  warnings: z.array(z.string()),
})

export type NcCodeResult = z.infer<typeof ncResultZ>

const ncJsonSchema = S.obj({
  programNo: S.str,
  controller: S.str,
  code: S.str,
  toolList: S.arr(S.obj({ toolNo: S.str, description: S.str, offset: S.nstr, speed: S.nstr, feed: S.nstr })),
  workOffset: S.str,
  setupNotes: S.strArr,
  estimatedCycleTimeMin: S.nnum,
  warnings: S.strArr,
})

const NC_SYSTEM = `You are an expert CNC programmer. You write NC programs that a setter loads, proves out with single-block and reduced rapid, and then runs in production.

Program requirements:
- Exact dialect of the named controller (FANUC/HAAS: % O-number, G-codes; SIEMENS 840D: MPF, ; comments, CYCLE calls where standard; HEIDENHAIN: conversational/ISO as appropriate; MAZAK/OKUMA/MITSUBISHI: their EIA/ISO dialect).
- Units: metric (G21; Siemens G71) whenever the drawing is in mm — inch mode (G20/G70) only for inch drawings. A wrong unit mode crashes the machine.
- Safe start block (cancel comp/cycles, units, plane, absolute), tool change at a safe position, spindle and coolant on/off, return home and M30 at the end.
- Lathe: G96 constant surface speed ALWAYS preceded by a spindle clamp (G50 S<max> / LIMS=) at or below the machine max rpm, G99 feed per rev, G41/G42 nose compensation on finish passes, roughing cycles (G71/G70 or CYCLE95) where they fit.
- Milling: G54 work offset, G43 tool length comp, G41/G42 on finish contours, canned cycles (G81/G83/G84 etc.) for holes, helical/ramp entry rather than plunging end mills.
- Coordinates must follow the drawing geometry exactly (diameters, shoulder positions measured from the part zero, lengths); remove stock in realistic passes from the raw stock size, not in one cut.
- Machine every feature listed for this operation to its given "machine to" value (the mid-tolerance target computed from the limits), roughing then finishing. Never machine REF dimensions to size and never violate a MIN wall / thickness. Use the drawing for geometry (positions, contours, depths) — do not invent features that are not on it.
- Comment every tool and every feature with its balloon/dimension so the setter can follow along. Add an M00/M01 optional stop with a comment before finishing critical characteristics so they can be gauged.
- Respect the machine's limits (max rpm, travels, turning diameter).
- Anything you had to assume (stock, zero point, clamping, unknown geometry) must be listed in warnings; the program must be proved out before production.
- code: the full program as plain text with real newlines.`

export async function generateNcCode(params: {
  filePath?: string | null
  programRef: string
  programNo: string
  controller: string
  machine: { code: string; name: string; machineType: string; controllerMake: string | null; axes: number | null; maxRpm: number | null; maxTurningDiaMm: string | null; travels: string | null } | null
  machineType: string
  operation: {
    sequence: number
    name: string
    fixtureCode: string | null
    workInstructions: string | null
    cuttingSpeedMmin: string | null
    feedMmRev: string | null
    depthOfCutMm: string | null
    spindleRpm: number | null
    coolantType: string | null
    surfaceFinishRa: string | null
    notes: string | null
  }
  previousOperations: Array<{ sequence: number; name: string; machineType: string | null }>
  itemName: string
  itemCode: string
  drawingNo: string | null
  material: string | null
  stock: string | null
  sizeVariant: string | null
  dimensions: ProcessDimension[]
  /** The programmer-approved setup plan of this version: features to program, and the NEEDS_CAM ones to leave out */
  setupPlan?: SetupPlan | null
}): Promise<NcCodeResult> {
  const m = params.machine
  const machineLine = m
    ? `${m.code} ${m.name} — ${m.machineType}${m.controllerMake ? `, ${m.controllerMake}` : ''}${m.axes ? `, ${m.axes}-axis` : ''}${m.maxRpm ? `, max ${m.maxRpm} rpm` : ''}${m.maxTurningDiaMm ? `, max turning Ø${m.maxTurningDiaMm}` : ''}${m.travels ? `, travels ${m.travels}` : ''}`
    : `generic ${params.machineType}`
  const op = params.operation
  const cutting = [
    op.cuttingSpeedMmin && `cutting speed ${op.cuttingSpeedMmin} m/min`,
    op.feedMmRev && `feed ${op.feedMmRev} mm/rev`,
    op.depthOfCutMm && `depth of cut ${op.depthOfCutMm} mm`,
    op.spindleRpm && `spindle ${op.spindleRpm} rpm`,
    op.coolantType && `coolant ${op.coolantType}`,
    op.surfaceFinishRa && `surface finish Ra ${op.surfaceFinishRa} µm`,
  ].filter(Boolean).join(', ')
  const dimLines = params.dimensions.length
    ? params.dimensions.map(d => dimensionLine(d, '- ')).join('\n')
    : '(no dimensions assigned to this operation — derive the features for this operation from the drawing and the work instructions)'

  const text = `MES PROGRAM REF: ${params.programRef} (put it in the header comment)
CONTROLLER PROGRAM NUMBER: ${params.programNo} (adapt the format if this controller names programs differently)
CONTROLLER: ${params.controller}
MACHINE: ${machineLine}

PART: ${params.itemName} (${params.itemCode})${params.drawingNo ? `, drawing ${params.drawingNo}` : ''}
MATERIAL: ${params.material ?? 'not specified'}
${params.sizeVariant ? `SIZE: ${params.sizeVariant}\n` : ''}RAW STOCK: ${params.stock ?? 'not specified'}

THIS OPERATION: Op ${op.sequence} — ${op.name}
ALREADY DONE BEFORE THIS OP: ${params.previousOperations.length ? params.previousOperations.map(p => `Op ${p.sequence} ${p.name}${p.machineType ? ` (${p.machineType})` : ''}`).join('; ') : 'nothing (first operation)'}
FIXTURE / CLAMPING: ${op.fixtureCode ?? 'not specified'}
CUTTING DATA FROM ROUTING: ${cutting || 'not specified — choose suitable values'}
WORK INSTRUCTIONS:
${op.workInstructions ?? '-'}
${op.notes ? `NOTES:\n${op.notes}\n` : ''}
FEATURES TO PRODUCE IN THIS OPERATION:
${dimLines}
${params.setupPlan ? `\n${setupPlanSection(params.setupPlan)}\n` : ''}
Write the NC program for this operation only.`

  const content: ContentBlock[] = []
  if (params.filePath) content.push(await drawingBlock(params.filePath))
  content.push({ type: 'text', text })

  return callJson({
    task: 'NC program generation',
    system: NC_SYSTEM,
    content,
    jsonSchema: ncJsonSchema,
    zod: ncResultZ,
    maxTokens: 64000,
    effort: 'high',
  })
}

