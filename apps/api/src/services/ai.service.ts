/**
 * AI Service — powered by Claude (Anthropic).
 *
 * Provides three manufacturing-intelligence functions:
 *   1. extractDrawing   — parses raw PDF text → title block + dimensions (better than regex)
 *   2. planProcess      — analyzes dimensions → suggests operation sequence + grouping
 *   3. generateNcCode   — operation + dimensions + machine → G-code program template
 *
 * If ANTHROPIC_API_KEY is not set the functions throw a clear error.
 * The PDF text extraction layer (pdfExtract.service.ts) falls back to regex when AI is unavailable.
 */

import Anthropic from '@anthropic-ai/sdk'

function getClient(): Anthropic {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key || key.startsWith('your-')) {
    throw new Error('ANTHROPIC_API_KEY not configured. Add it to your .env file.')
  }
  return new Anthropic({ apiKey: key })
}

const MODEL = 'claude-sonnet-4-6'

// ── 1. Drawing extraction ─────────────────────────────────────────────────────

export interface AiExtractedDimension {
  balloonNo?: string
  dimensionName: string
  dimensionType: 'DIAMETER' | 'RADIUS' | 'LENGTH' | 'ANGLE' | 'THREAD' | 'GDT' | 'DEPTH' | 'CHAMFER' | 'OTHER'
  nominalValue?: string
  tolerancePlus?: string
  toleranceMinus?: string
  unit: string
  gdtSymbol?: string
  datumReference?: string
  isCritical?: boolean
  notes?: string
}

export interface AiExtractResult {
  titleBlock: {
    documentNo?: string
    drawingNo?: string
    title?: string
    drawnBy?: string
    checkedBy?: string
    approvedBy?: string
    issueDate?: string
    issueNo?: string
    material?: string
    scale?: string
    company?: string
  }
  dimensions: AiExtractedDimension[]
  generalTolerance?: string
  unit: string
}

export async function extractDrawing(rawPdfText: string): Promise<AiExtractResult> {
  const client = getClient()

  const prompt = `You are a precision manufacturing engineering assistant. Analyze the following raw text extracted from a CNC engineering drawing PDF and extract all structured data.

RAW PDF TEXT:
---
${rawPdfText.slice(0, 12000)}
---

Extract and return JSON in EXACTLY this format (no extra keys, no markdown, pure JSON):
{
  "titleBlock": {
    "documentNo": "string or null",
    "drawingNo": "string like MC-198 or null",
    "title": "part name/title or null",
    "drawnBy": "name or null",
    "checkedBy": "name or null",
    "approvedBy": "name or null",
    "issueDate": "date string or null",
    "issueNo": "string or null",
    "material": "material spec like EN8, SS304 or null",
    "scale": "like 1:1 or null",
    "company": "company name or null"
  },
  "dimensions": [
    {
      "balloonNo": "1",
      "dimensionName": "Ø32 h6",
      "dimensionType": "DIAMETER",
      "nominalValue": "32",
      "tolerancePlus": "+0.000",
      "toleranceMinus": "-0.016",
      "unit": "mm",
      "gdtSymbol": null,
      "datumReference": null,
      "isCritical": false,
      "notes": "ISO fit h6"
    }
  ],
  "generalTolerance": "ISO 2768-m or null",
  "unit": "mm"
}

Rules for dimension extraction:
- dimensionType must be one of: DIAMETER, RADIUS, LENGTH, ANGLE, THREAD, GDT, DEPTH, CHAMFER, OTHER
- isCritical = true if tolerance is tight (< ±0.010mm) or marked as critical/key characteristic
- Extract ALL numbered balloon dimensions even if tolerance is missing
- For GD&T callouts (parallelism, roundness, etc.) use type GDT
- tolerancePlus must start with + (e.g., "+0.05"), toleranceMinus must start with - (e.g., "-0.05")
- If symmetric tolerance ±0.05, set tolerancePlus="+0.05" and toleranceMinus="-0.05"
- nominalValue is a number string (e.g., "32.5"), not a label
- balloonNo is the circled number on the drawing

Return ONLY valid JSON, nothing else.`

  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 4096,
    messages: [{ role: 'user', content: prompt }],
  })

  const text = (message.content[0] as any).text as string

  // Strip any markdown fences Claude might add
  const jsonStr = text.replace(/^```json?\n?/m, '').replace(/\n?```$/m, '').trim()

  try {
    return JSON.parse(jsonStr) as AiExtractResult
  } catch {
    throw new Error('AI returned invalid JSON for drawing extraction: ' + text.slice(0, 200))
  }
}

// ── 2. Process planning ───────────────────────────────────────────────────────

export interface ProcessPlanOperation {
  sequence: number             // 10, 20, 30...
  operationName: string        // "Rough Turning", "Face Milling", "Drilling", "Cylindrical Grinding"
  machineType: string          // "LATHE", "VMC", "HMC", "GRINDING", "DRILLING"
  setupTimeMin: number         // estimated setup time in minutes
  cycleTimeMin: number         // estimated cycle time per piece in minutes
  dimensionBalloonNos: string[]   // which balloon numbers are achieved in this op
  reasoning: string            // why this grouping was chosen
  fixtureNote?: string         // clamping/fixturing suggestion
  qualityCheckType?: string    // "100%" or "SAMPLING"
}

export interface ProcessPlanResult {
  operations: ProcessPlanOperation[]
  summary: string              // overall process plan summary
  materialNotes?: string       // material handling notes
}

export async function planProcess(params: {
  itemName: string
  material: string
  dimensions: Array<{
    balloonNo?: string | null
    dimensionName: string
    dimensionType: string
    nominalValue?: string | null
    tolerancePlus?: string | null
    toleranceMinus?: string | null
    unit: string
    isCritical?: boolean | null
  }>
  generalTolerance?: string | null
}): Promise<ProcessPlanResult> {
  const client = getClient()

  const dimList = params.dimensions
    .map((d, i) => {
      const tol = d.tolerancePlus && d.toleranceMinus
        ? `${d.tolerancePlus}/${d.toleranceMinus}`
        : d.tolerancePlus || d.toleranceMinus || 'unspecified'
      const critical = d.isCritical ? ' [CRITICAL]' : ''
      return `  Balloon ${d.balloonNo ?? (i + 1)}: ${d.dimensionName} | Type: ${d.dimensionType} | ${d.nominalValue ?? '?'} ${d.unit} | Tol: ${tol}${critical}`
    })
    .join('\n')

  const prompt = `You are a senior CNC/VMC manufacturing process planning engineer with 20+ years experience. Create a process plan (routing) for the following part.

PART: ${params.itemName}
MATERIAL: ${params.material || 'not specified'}
GENERAL TOLERANCE: ${params.generalTolerance || 'not specified'}

DRAWING DIMENSIONS:
${dimList}

TASK: Group these dimensions into manufacturing operations in the correct sequence. Each operation should be achievable on a single machine setup.

Process planning rules:
1. TURNING (LATHE): All cylindrical diameters (OD/ID), radii on axis, facing, grooving, threading on diameter
2. MILLING (VMC/HMC): Flat faces, slots, keyways, holes (drilled/bored), pockets, non-cylindrical features
3. DRILLING/TAPPING: Bolt holes, threaded holes (separate op if many holes or different machines)
4. GRINDING: OD/ID dimensions with very tight tolerances (< ±0.010mm), Ra requirements < 0.8µm
5. INSPECTION: All critical/key characteristics must be listed for 100% inspection
6. Sequence rough operations before finish operations on same machine
7. Estimate setup time (15-60 min for lathe, 30-90 min for VMC) and cycle time per piece

Return ONLY valid JSON in this format:
{
  "operations": [
    {
      "sequence": 10,
      "operationName": "Rough Turning",
      "machineType": "LATHE",
      "setupTimeMin": 20,
      "cycleTimeMin": 8,
      "dimensionBalloonNos": ["1","2","3"],
      "reasoning": "OD and length dimensions achieved on lathe in first setup",
      "fixtureNote": "Chuck on raw OD",
      "qualityCheckType": "SAMPLING"
    }
  ],
  "summary": "3-operation process: turning → VMC → inspection",
  "materialNotes": "EN8 - standard machining speeds, good chip control"
}

If balloon number is unknown for a dimension, use its index number. Include ALL dimensions in at least one operation.`

  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 3000,
    messages: [{ role: 'user', content: prompt }],
  })

  const text = (message.content[0] as any).text as string
  const jsonStr = text.replace(/^```json?\n?/m, '').replace(/\n?```$/m, '').trim()

  try {
    return JSON.parse(jsonStr) as ProcessPlanResult
  } catch {
    throw new Error('AI returned invalid JSON for process planning: ' + text.slice(0, 200))
  }
}

// ── 3. NC code generation ─────────────────────────────────────────────────────

export interface NcCodeResult {
  programNo: string        // e.g. "O0001"
  controller: string       // e.g. "FANUC 0i-MF"
  code: string             // full G-code program as a string
  toolList: string[]       // tool summary lines
  notes: string[]          // important programmer notes
}

export async function generateNcCode(params: {
  programNo?: string
  operationName: string
  machineType: string       // LATHE, VMC, HMC, GRINDING
  controller?: string       // FANUC, SIEMENS, MAZATROL
  itemName: string
  material: string
  dimensions: Array<{
    balloonNo?: string | null
    dimensionName: string
    dimensionType: string
    nominalValue?: string | null
    tolerancePlus?: string | null
    toleranceMinus?: string | null
    unit: string
    isCritical?: boolean | null
  }>
  cuttingSpeedMmin?: number | null
  feedMmRev?: number | null
  depthOfCutMm?: number | null
  spindleRpm?: number | null
  coolantType?: string | null
  fixtureCode?: string | null
  workInstructions?: string | null
}): Promise<NcCodeResult> {
  const client = getClient()

  const controller = params.controller?.toUpperCase() || 'FANUC'
  const isLathe = ['LATHE', 'TURNING_CENTER', 'TURN_MILL'].includes(params.machineType?.toUpperCase())
  const isVmc = ['VMC', 'HMC', 'MILLING'].includes(params.machineType?.toUpperCase())

  const dimList = params.dimensions
    .map(d => {
      const tol = d.tolerancePlus && d.toleranceMinus
        ? `${d.tolerancePlus}/${d.toleranceMinus}`
        : 'general tolerance'
      return `  [${d.balloonNo ?? '?'}] ${d.dimensionName}: ${d.nominalValue ?? '?'} ${d.unit} tol ${tol}${d.isCritical ? ' ★CRITICAL' : ''}`
    })
    .join('\n')

  const params_str = [
    params.cuttingSpeedMmin ? `Cutting speed: ${params.cuttingSpeedMmin} m/min` : '',
    params.feedMmRev ? `Feed: ${params.feedMmRev} mm/rev` : '',
    params.depthOfCutMm ? `Depth of cut: ${params.depthOfCutMm} mm` : '',
    params.spindleRpm ? `Spindle RPM: ${params.spindleRpm}` : '',
    params.coolantType ? `Coolant: ${params.coolantType}` : '',
    params.fixtureCode ? `Fixture: ${params.fixtureCode}` : '',
  ].filter(Boolean).join('\n')

  const prompt = `You are an expert CNC NC programmer specializing in ${controller} controller. Generate a complete NC program for the following operation.

OPERATION: ${params.operationName}
MACHINE TYPE: ${params.machineType}
CONTROLLER: ${controller}
PART: ${params.itemName}
MATERIAL: ${params.material || 'steel'}
PROGRAM NUMBER: ${params.programNo || 'O0001'}

DIMENSIONS TO ACHIEVE:
${dimList}

CUTTING PARAMETERS:
${params_str || 'Use standard parameters for this material and operation'}

WORK INSTRUCTIONS:
${params.workInstructions || 'Standard machining setup'}

Generate a complete, production-ready NC program that:
1. Has proper program header with O-number, part name, date
2. Tool setup calls (T01 M06 etc.) with tool comments
3. Safety positions (G28, G53 home moves)
4. ${isLathe ? 'Constant surface speed (G96) and feed per revolution (G99)' : 'Absolute coordinates (G90), cutter radius compensation where needed'}
5. Cutting moves for EACH listed dimension with comments
6. Quality checkpoints for critical dimensions (★ marked)
7. Program end (M30)

${controller === 'FANUC' ? 'Use Fanuc format: % sign at start/end, O-number, N-blocks optional' : ''}
${controller === 'SIEMENS' ? 'Use Siemens 840D format: ; comments, MPF extension' : ''}

Return ONLY valid JSON:
{
  "programNo": "O0001",
  "controller": "${controller}",
  "code": "% (full program here, use \\n for newlines)",
  "toolList": ["T01 - Face Mill Ø80mm INSERT: SEKN1203", "T02 - Drill Ø10mm"],
  "notes": ["Verify workpiece clamping torque", "Check Z-datum before running"]
}`

  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 6000,
    messages: [{ role: 'user', content: prompt }],
  })

  const text = (message.content[0] as any).text as string
  const jsonStr = text.replace(/^```json?\n?/m, '').replace(/\n?```$/m, '').trim()

  try {
    return JSON.parse(jsonStr) as NcCodeResult
  } catch {
    throw new Error('AI returned invalid JSON for NC code generation: ' + text.slice(0, 200))
  }
}

// ── Availability check ────────────────────────────────────────────────────────

export function isAiConfigured(): boolean {
  const key = process.env.ANTHROPIC_API_KEY
  return !!key && !key.startsWith('your-')
}
