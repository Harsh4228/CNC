import { z } from 'zod'
import { type ContentBlock, S, callJson, drawingBlock, nullableNum, nullableStr } from './core'

// ═════════════════════════════════════════════════════════════════════════════
// 2. PROCESS PLANNING
// ═════════════════════════════════════════════════════════════════════════════

export const MACHINE_TYPES = [
  'VMC', 'HMC', 'VTL', 'LATHE', 'TURNING_CENTER', 'TURN_MILL', 'MILLING', 'BORING',
  'DRILLING', 'TAPPING', 'GRINDING', 'EDM', 'WIRE_CUT', 'SAWING', 'WELDING', 'INSPECTION', 'OTHER',
] as const
export const OPERATION_TYPES = ['MACHINING', 'INSPECTION', 'QUALITY_CHECK', 'EXTERNAL', 'DEBURRING', 'ASSEMBLY'] as const
/** Values of a step the engineer's instructions give explicitly: they are kept instead of the program's */
export const FROM_INSTRUCTIONS = ['SETUP_TIME', 'CYCLE_TIME', 'CUTTING_DATA'] as const
export const RADIAL_METHODS = ['ROTARY', 'SIDE_CLAMPINGS'] as const
export const TOOL_TYPES = [
  'TURNING_INSERT', 'GROOVING', 'THREADING', 'BORING_BAR', 'DRILL', 'CENTER_DRILL', 'REAMER', 'TAP', 'END_MILL',
  'FACE_MILL', 'BALL_NOSE', 'CHAMFER_MILL', 'SLOT_MILL', 'DEBURR', 'SAW_BLADE', 'GRINDING_WHEEL', 'OTHER',
] as const

const plannedToolZ = z.object({
  position: nullableStr,
  existingToolCode: nullableStr,
  /** The INSERT MASTER entry this tool carries (null = none / not in the master) */
  existingInsertCode: nullableStr,
  name: z.string(),
  toolType: z.enum(TOOL_TYPES),
  specification: nullableStr,
  insertGrade: nullableStr,
  quantity: z.number().int(),
  expectedLifePieces: z.number().int().nullable(),
  cuttingSpeedMmin: nullableNum,
  feedMmRev: nullableNum,
})
export type PlannedTool = z.infer<typeof plannedToolZ>

const plannedOperationZ = z.object({
  sequence: z.number().int(),
  operationName: z.string(),
  existingOperationCode: nullableStr,
  operationType: z.enum(OPERATION_TYPES),
  // One of the company's machine types (the JSON schema below limits it to them)
  machineType: z.string(),
  isExternal: z.boolean(),
  /** Outside steps: the VENDORS entry that does it */
  vendorCode: nullableStr,
  setupTimeMin: z.number(),
  cycleTimeMin: z.number(),
  dimensionRefs: z.array(z.string()),
  fixtureNote: nullableStr,
  cuttingSpeedMmin: nullableNum,
  feedMmRev: nullableNum,
  depthOfCutMm: nullableNum,
  spindleRpm: z.number().int().nullable(),
  coolantType: nullableStr,
  surfaceFinishRa: nullableNum,
  qualityCheckType: z.enum(['FIRST_PIECE', 'SAMPLING', '100%']),
  inspectionFrequency: z.number().int().nullable(),
  tools: z.array(plannedToolZ),
  workInstructions: z.string(),
  reasoning: z.string(),
  /** The CAM setup (number in MACHINING FROM THE 3D MODEL) this step runs; null when there is none or it runs none */
  camSetup: z.number().int().nullable(),
  fromInstructions: z.array(z.enum(FROM_INSTRUCTIONS)),
})

const processPlanZ = z.object({
  summary: z.string(),
  rawMaterial: z.string(),
  operations: z.array(plannedOperationZ),
  assumptions: z.array(z.string()),
  /** CAM setups the engineer's instructions take out of the plan, and why */
  camSetupsLeftOut: z.array(z.object({ setup: z.number().int(), reason: z.string() })),
  /** How the radial holes are made, when the engineer says so */
  radialHoles: z.enum(RADIAL_METHODS).nullable(),
  /** Dimension refs the engineer's instructions place on a particular step (never moved to another one) */
  fixedDimensionRefs: z.array(z.string()),
})

export type PlannedOperation = z.infer<typeof plannedOperationZ>
export type ProcessPlanResult = z.infer<typeof processPlanZ>

/** The plan's JSON schema; machineType is limited to the company's own machine types */
const processPlanJsonSchema = (machineTypes: readonly string[]) => S.obj({
  summary: S.str,
  rawMaterial: S.str,
  operations: S.arr(S.obj({
    sequence: S.int,
    operationName: S.str,
    existingOperationCode: S.nstr,
    operationType: S.enum(OPERATION_TYPES),
    machineType: S.enum(machineTypes.length ? [...machineTypes] : [...MACHINE_TYPES]),
    isExternal: S.bool,
    vendorCode: S.nstr,
    setupTimeMin: S.num,
    cycleTimeMin: S.num,
    dimensionRefs: S.strArr,
    fixtureNote: S.nstr,
    cuttingSpeedMmin: S.nnum,
    feedMmRev: S.nnum,
    depthOfCutMm: S.nnum,
    spindleRpm: S.nint,
    coolantType: S.nstr,
    surfaceFinishRa: S.nnum,
    qualityCheckType: S.enum(['FIRST_PIECE', 'SAMPLING', '100%']),
    inspectionFrequency: S.nint,
    tools: S.arr(S.obj({
      position: S.nstr,
      existingToolCode: S.nstr,
      existingInsertCode: S.nstr,
      name: S.str,
      toolType: S.enum(TOOL_TYPES),
      specification: S.nstr,
      insertGrade: S.nstr,
      quantity: S.int,
      expectedLifePieces: S.nint,
      cuttingSpeedMmin: S.nnum,
      feedMmRev: S.nnum,
    })),
    workInstructions: S.str,
    reasoning: S.str,
    camSetup: S.nint,
    fromInstructions: S.arr(S.enum(FROM_INSTRUCTIONS)),
  })),
  assumptions: S.strArr,
  camSetupsLeftOut: S.arr(S.obj({ setup: S.int, reason: S.str })),
  radialHoles: { anyOf: [S.enum(RADIAL_METHODS), { type: 'null' }] },
  fixedDimensionRefs: S.strArr,
})

const PLANNING_SYSTEM = `You are a senior CNC process-planning engineer. You turn a customer drawing into the routing a job shop will actually run: the sequence of operations (each one machine setup), what each achieves, how long it takes, and how it is checked.

Rules:
- Plan for the machines this shop has (listed below). Prefer the fewest setups that still hold the tolerances. Pick the smallest machine type that fits the part: a turning center / CNC lathe for parts within its turning diameter; a VTL only for large or heavy parts beyond the lathes (roughly over Ø400 mm) or when the engineer asks for it. Use machine types from the list; if a step genuinely needs a capability the shop lacks (heat treatment, plating, cylindrical grinding without a grinder), make it an external operation (isExternal true, operationType EXTERNAL).
- Outside work (isExternal true): set vendorCode to the VENDORS entry that does it when one fits (or the engineer names it), otherwise null. Each machine setup at a vendor is its own operation (e.g. "VMC setup 1" and "VMC setup 2" are two steps). Outside steps have no tools, cutting data or times of ours (setupTimeMin and cycleTimeMin 0).
- Start with raw-material preparation when needed (sawing/facing), end with final inspection; deburring is its own step only when it is real work. After final inspection come only the finishing steps the engineer asks for (washing, rust-preventive oil, marking, packing). Dispatch is never a routing step.
- Rough before finish; finish critical fits last in their setup; plan datum features first so later setups locate on them.
- Limits are already computed from the drawing; do not reinterpret tolerances. REF dimensions are not produced to size; MIN / MAX dimensions (e.g. casting wall thickness) are checks, usually on the as-cast / as-forged surface — assign them to inspection unless they are machined.
- For castings / forgings plan from the supplied blank: machine only the surfaces that carry toleranced dimensions, GD&T or finish callouts; do not plan bar-stock turning of the whole part.
- Every dimension ref (D1, D2, ...) must appear in exactly one operation's dimensionRefs: the operation where the feature is finally produced. Inspection-only characteristics go to the inspection operation.
- existingOperationCode: the code of the shop's operation master entry that matches, otherwise null (a new master entry is then created from operationName).
- Cutting data: realistic values for the material and tooling (carbide unless the material needs otherwise). spindleRpm follows from cutting speed and the governing diameter. Use null where a value does not apply (e.g. inspection).
- Times in minutes: setupTimeMin per batch, cycleTimeMin per piece, realistic for a job shop.
- qualityCheckType: 100% for operations producing critical characteristics, otherwise FIRST_PIECE or SAMPLING with inspectionFrequency (every N pieces).
- tools: the CUTTING tools of the operation only — never measuring instruments (CMM, vernier, micrometer, gauges: those are checks, not tools). List EVERY tool the setup needs, in turret order: roughing, finishing / profiling, boring (rough and finish), grooving / undercut, threading — an external thread needs an external threading holder, an internal thread an internal threading bar. In-house manual steps (inspection, washing, oiling, packing, hand deburring) and outside steps have no tools ([]). One entry per tool:
  position: turret / magazine position (T01, T02, … continuing across operations), null for manual tools;
  existingToolCode: the code of the TOOL MASTER entry that is the same tool (same type and size / holder), otherwise null (a new master entry is then created from this tool);
  existingInsertCode: for an insert tool, the code of the INSERT MASTER entry it carries (same ISO shape / size / radius, e.g. CNMG 120408), otherwise null; a holder from the TOOL MASTER plus an insert from the INSERT MASTER is the preferred pair;
  name: short master name, e.g. "CNMG 120408 turning insert", "Twist drill Ø19", "End mill Ø12 4F carbide";
  toolType: from the list; specification: ISO insert code / diameter / holder, e.g. "CNMG 120408 + PCLNR 2525"; insertGrade: e.g. "P25", "K20" (null when not an insert);
  quantity: tools of this kind used; expectedLifePieces: with an insert, the parts ONE cutting edge makes for this material and cut; without an insert, the parts one tool makes;
  cuttingSpeedMmin / feedMmRev: this tool's cutting data (feed per rev; for milling cutters the feed per rev of the cutter).
- workInstructions: numbered step-by-step instructions an operator can follow at the machine: clamping/datum, sequence of cuts, in-process checks with the gauge to use, deburr and handling notes.
- reasoning: one or two sentences on why this grouping and machine.
- assumptions: anything you had to assume (stock size, batch size, missing tolerances).
- When the engineer gives instructions, follow them: they know the shop, the customer and the vendors. They come before every default in these rules and before CAM's setups. When they list the steps (Op 1, Op 2 … or one step per line), the plan has EXACTLY those steps in that order — none dropped, merged or added; a step with no matching OPERATION MASTER entry gets existingOperationCode null and operationName as the engineer wrote it (a master entry is created). Where they disagree with the drawing, the drawing wins and you say so in assumptions. When an earlier plan is given, improve that plan: change what the instructions ask for and keep the rest unless it is wrong.
- fromInstructions: the values of this step the engineer's instructions give explicitly — SETUP_TIME, CYCLE_TIME, CUTTING_DATA (cutting speed / feed of the step or of its tools) — and the step then carries exactly those values; also the values an EARLIER PLAN marks "set by the engineer" that you keep. [] otherwise.
- fixedDimensionRefs: the dimension refs the engineer's instructions (or the earlier plan's "set by the engineer") put on a particular step; [] otherwise.
- When the input has MACHINING FROM THE 3D MODEL, CAM has made numbered setups with their code. camSetup: on each in-house machining step, the number of the CAM setup it runs; each number on one step only; null on every other step and on a machining step that runs none of them (for example finish turning after heat treatment). Without instructions about the machining, plan one step per CAM setup in its order. With instructions, follow them: a step that runs a CAM setup on another machine type of the same kind (a turning center instead of a VTL) keeps that setup's number. A CAM setup whose work the instructions send elsewhere (outside to a vendor, a radial drill, a conventional machine, another step) is not planned as its own step: list it in camSetupsLeftOut with the reason in the engineer's words, and when one step of the plan does that work, also set camSetup on that step to its number. Leaving a CAM setup out without listing it puts it back. When the instructions want a different split of the machining than CAM's setups, map each step to the CAM setup closest to it and say the difference in assumptions. Without MACHINING FROM THE 3D MODEL: camSetup null, camSetupsLeftOut [].
- radialHoles: ROTARY (4th axis) or SIDE_CLAMPINGS (one 3-axis clamping per hole direction) only when the engineer says how radial holes are made; null otherwise.`

/** A reviewed, resolved drawing dimension as stored in drawing_dimensions. */
export interface ProcessDimension {
  balloonNo: string | null
  dimensionName: string
  featureDescription: string | null
  dimensionType: string
  nominalValue: string | null
  toleranceText: string | null
  limitType: string | null
  upperLimit: string | null
  lowerLimit: string | null
  unit: string
  quantity: number
  isCritical: boolean
  gdtSymbol: string | null
  datumReference: string | null
  surfaceFinishRa: string | null
  measuringInstrument: string | null
}

/** One line per dimension with its computed limits and machining target — the model never recomputes them. */
export function dimensionLine(d: ProcessDimension, prefix: string) {
  const u = d.upperLimit != null ? parseFloat(d.upperLimit) : NaN
  const l = d.lowerLimit != null ? parseFloat(d.lowerLimit) : NaN
  let limits: string
  switch (d.limitType) {
    case 'REF': limits = 'REFERENCE ONLY (not machined to size, not inspected)'; break
    case 'MIN': limits = `minimum ${d.lowerLimit ?? d.nominalValue} (no upper limit)`; break
    case 'MAX': limits = d.dimensionType === 'GDT' ? `tolerance zone ${d.upperLimit}` : `maximum ${d.upperLimit ?? d.nominalValue}`; break
    default:
      limits = !isNaN(u) && !isNaN(l)
        ? `limits ${d.lowerLimit} … ${d.upperLimit} → machine to ${+((u + l) / 2).toFixed(4)}`
        : d.toleranceText ? `tolerance ${d.toleranceText} (limits not computed)` : 'no tolerance given'
  }
  const extra = [
    d.featureDescription && `feature: ${d.featureDescription}`,
    d.quantity > 1 && `qty ${d.quantity}`,
    d.gdtSymbol && `GD&T ${d.gdtSymbol}${d.datumReference ? ` to datum ${d.datumReference}` : ''}`,
    d.surfaceFinishRa && `Ra ${d.surfaceFinishRa}`,
    d.measuringInstrument && `checked with ${d.measuringInstrument}`,
    d.isCritical && 'CRITICAL',
  ].filter(Boolean).join(', ')
  return `${prefix}${d.balloonNo ? `[balloon ${d.balloonNo}] ` : ''}${d.dimensionName} (${d.dimensionType}) nominal ${d.nominalValue ?? '-'} ${d.unit}; ${limits}${extra ? ` — ${extra}` : ''}`
}

export async function planProcess(params: {
  filePath?: string | null
  itemName: string
  material: string | null
  partType: string | null
  partDescription: string | null
  stockSuggestion: string | null
  generalTolerance: string | null
  notes: string[]
  sizeVariant: string | null
  dimensions: Array<{ ref: string } & ProcessDimension>
  operationMaster: Array<{ code: string; name: string; operationType: string }>
  toolMaster: Array<{ code: string; name: string; toolType: string | null; specification: string | null }>
  insertMaster?: Array<{ code: string; name: string; grade: string | null; cuttingEdges: number }>
  vendors?: Array<{ code: string; name: string; vendorType: string }>
  /** What the engineer asked for this plan ("re-plan with instructions") */
  instructions?: string | null
  /** The plan being improved (the saved routing, or the plan under review), as text */
  previousPlan?: string | null
  machines: Array<{ code: string; name: string; machineType: string; controllerMake: string | null; axes: number | null; maxRpm: number | null; maxTurningDiaMm: string | null; travels: string | null }>
  /** The company's machine types (Master → Machines → Machine types); without them the standard list */
  machineTypes?: Array<{ code: string; name: string }>
  /** Measured from the part's 3D model (services/model3d) — helps choose stock, setups and workholding */
  modelSummary?: string | null
}): Promise<ProcessPlanResult> {
  const dimLines = params.dimensions.map(d => dimensionLine(d, `${d.ref}: `)).join('\n')
  const typeList = params.machineTypes?.length ? params.machineTypes : MACHINE_TYPES.map(code => ({ code, name: code }))

  const machineLines = params.machines.length
    ? params.machines.map(m => `- ${m.code} ${m.name}: ${m.machineType}${m.controllerMake ? `, ${m.controllerMake} control` : ''}${m.axes ? `, ${m.axes}-axis` : ''}${m.maxRpm ? `, max ${m.maxRpm} rpm` : ''}${m.maxTurningDiaMm ? `, max turning Ø${m.maxTurningDiaMm}` : ''}${m.travels ? `, travels ${m.travels}` : ''}`).join('\n')
    : '(no machines registered — assume a typical job shop: CNC lathe, VMC, drilling, saw)'

  const opLines = params.operationMaster.length
    ? params.operationMaster.map(o => `- ${o.code}: ${o.name} (${o.operationType})`).join('\n')
    : '(empty)'

  const toolLines = params.toolMaster.length
    ? params.toolMaster.map(t => `- ${t.code}: ${t.name}${t.toolType ? ` (${t.toolType})` : ''}${t.specification ? ` — ${t.specification}` : ''}`).join('\n')
    : '(empty)'

  const insertLines = params.insertMaster?.length
    ? params.insertMaster.map(t => `- ${t.code}: ${t.name}${t.grade ? `, grade ${t.grade}` : ''}, ${t.cuttingEdges} edges`).join('\n')
    : '(empty)'
  const vendorLines = params.vendors?.length
    ? params.vendors.map(v => `- ${v.code}: ${v.name} (${v.vendorType})`).join('\n')
    : '(none registered)'
  const ins = params.instructions?.trim()

  const text = `PART: ${params.itemName}
PART TYPE: ${params.partType ?? 'unknown'}
DESCRIPTION: ${params.partDescription ?? '-'}
MATERIAL: ${params.material ?? 'not specified'}
${params.sizeVariant ? `SIZE (from the drawing's size table): ${params.sizeVariant}\n` : ''}SUGGESTED STOCK: ${params.stockSuggestion ?? '-'}
GENERAL TOLERANCE: ${params.generalTolerance ?? 'not specified'}
${params.modelSummary ? `3D MODEL OF THE PART (measured from the model file — data; the drawing is authoritative, use it for the overall size, round features and how the part can be held in each setup):\n${params.modelSummary}\n` : ''}
DRAWING NOTES:
${params.notes.length ? params.notes.map(n => `- ${n}`).join('\n') : '-'}

DIMENSIONS (reviewed by an engineer; limits are computed — use them as given; use these refs):
${dimLines}

SHOP MACHINES:
${machineLines}

MACHINE TYPES (machineType must be one of these codes):
${typeList.map(t => `- ${t.code}: ${t.name}`).join('\n')}

OPERATION MASTER:
${opLines}

TOOL MASTER:
${toolLines}

INSERT MASTER:
${insertLines}

VENDORS (for outside work):
${vendorLines}
${params.previousPlan?.trim() ? `
EARLIER PLAN (improve it):
${params.previousPlan.trim()}
` : ''}${ins ? `
<engineer_instructions>
${ins}
</engineer_instructions>
` : ''}
${params.previousPlan?.trim() || ins ? 'Create the improved process plan.' : 'Create the process plan.'}`

  const content: ContentBlock[] = []
  if (params.filePath) content.push(await drawingBlock(params.filePath))
  content.push({ type: 'text', text })

  return callJson({
    task: 'process planning',
    system: PLANNING_SYSTEM,
    content,
    jsonSchema: processPlanJsonSchema(typeList.map(t => t.code)),
    zod: processPlanZ,
    maxTokens: 48000,
    effort: 'high',
  })
}

