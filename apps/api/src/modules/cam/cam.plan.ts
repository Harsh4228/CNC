// The machining steps of a routing, made from the item's 3D model: one step per lathe clamping and per VMC side,
// each with its program, the tools the program calls and the time the program takes.
import { generate, itemModelRevision } from './cam.service'
import { defaultGenerateInput } from './cam.defaults'
import { AppError } from '@/middleware/errorHandler'
import type { SetupOperation } from '@/services/ai/setupPlan'

export interface CamStepTool {
  position: string; existingToolCode: null; existingInsertCode: null; name: string
  toolType: 'TURNING_INSERT' | 'GROOVING' | 'THREADING' | 'BORING_BAR' | 'DRILL' | 'CENTER_DRILL' | 'TAP' | 'END_MILL' | 'FACE_MILL' | 'OTHER'
  specification: null; insertGrade: null; quantity: 1; expectedLifePieces: null; cuttingSpeedMmin: null; feedMmRev: null
}
export interface CamStep {
  kind: 'LATHE' | 'VMC'
  name: string
  program: { ref: string; code: string; controller: 'FANUC' | 'SIEMENS'; minutes: number }
  tools: CamStepTool[]
  notes: string[]
  setupTimeMin: number
  /** The setup as a setup plan reads it: clamping, zero, stock and the features the program machines */
  setup: Omit<SetupOperation, 'opNo' | 'machineType'>
}
export interface CamPlan { revId: string; drawingNo: string; unitNote: string; steps: CamStep[]; warnings: string[] }

const tool = (position: string, name: string, toolType: CamStepTool['toolType']): CamStepTool => ({
  position, existingToolCode: null, existingInsertCode: null, name, toolType, specification: null, insertGrade: null,
  quantity: 1, expectedLifePieces: null, cuttingSpeedMmin: null, feedMmRev: null,
})

/** The tools a lathe program calls: each T word, named by the comment block it opens */
export function latheTools(code: string): CamStepTool[] {
  const found = new Map<string, { position: string; titles: string[]; type: CamStepTool['toolType'] }>()
  let title = ''
  for (const raw of code.split('\n')) {
    const line = raw.trim()
    const comment = /^\((.+)\)$/.exec(line)
    if (comment && !/^(STOCK|Z0|Z IS|PI|O\d)/i.test(comment[1])) title = comment[1]
    const t = /^T(\d{4})$/.exec(line)
    if (!t) continue
    const upper = title.toUpperCase()
    const type: CamStepTool['toolType'] = /THREAD/.test(upper) ? 'THREADING' : /GROOVE|PART OFF/.test(upper) ? 'GROOVING' : /BORE/.test(upper) ? 'BORING_BAR' : 'TURNING_INSERT'
    const entry = found.get(`${line}${type}`) ?? { position: line, titles: [], type }
    if (title && !entry.titles.includes(title)) entry.titles.push(title)
    found.set(`${line}${type}`, entry)
  }
  const say = (t: string) => t.toLowerCase().replace(/^./, c => c.toUpperCase())
  return [...found.values()].map(e => tool(e.position, `${e.titles.map(say).join(' / ') || 'Turning tool'} (${e.position})`, e.type))
}

/** The tools a VMC program lists, "T2 DRILL 6.35" → T2, DRILL 6.35 */
export function millTools(list: string[]): CamStepTool[] {
  return list.map((entry) => {
    const [position, ...rest] = entry.split(' ')
    const name = rest.join(' ')
    const type: CamStepTool['toolType'] = /SPOT/.test(name) ? 'CENTER_DRILL' : /TAP/.test(name) ? 'TAP' : /FACE MILL/.test(name) ? 'FACE_MILL' : /END MILL/.test(name) ? 'END_MILL' : /DRILL/.test(name) ? 'DRILL' : 'OTHER'
    return tool(position, name.toLowerCase().replace(/^./, c => c.toUpperCase()), type)
  })
}

type Feature = SetupOperation['features'][number]
const feature = (n: number, type: Feature['type'], description: string, tool: string | null = null): Feature => ({
  id: `F${n}`, type, description, status: 'AI_GENERATED', toolRecommendation: tool, cuttingStrategy: null, placeholderFilled: false,
})
const setupTools = (tools: CamStepTool[]) => tools.map(t => ({ toolNo: t.position, description: t.name, holder: null, stickOutMm: null, notes: null }))

/** The features of a lathe clamping, from what its program machines */
function latheSetup(s: { end: 'A' | 'B'; code: string; stockR: number; faceStock: number; grooves: unknown[]; threads: unknown[]; finishBore: unknown[]; preHoleR: number; notes: string[] }, tools: CamStepTool[]): CamStep['setup'] {
  const length = /\(STOCK DIA ([\d.]+) - LENGTH ([\d.]+)\)/.exec(s.code)
  const features: Feature[] = [feature(1, 'face_mill', `Face end ${s.end} (${s.faceStock} mm of stock)`, 'T0101')]
  let n = 2
  features.push(feature(n++, 'turn', 'Rough and finish the outside profile'))
  if (s.finishBore.length) features.push(feature(n++, 'bore', `Rough and finish bore${s.preHoleR ? ` from a Ø${Math.round(2 * s.preHoleR * 1000) / 1000} hole` : ''}`))
  if (s.grooves.length) features.push(feature(n++, 'turn', `${s.grooves.length} groove(s)`))
  if (s.threads.length) features.push(feature(n++, 'other', `${s.threads.length} thread(s) cut with G76`))
  return {
    clampingMethod: `Chuck (soft jaws) on the diameter left by the other clamping; end ${s.end} faces the tool`,
    jawSizeMm: null, workOffset: 'G54',
    workZeroDescription: `Z0 = finished face of end ${s.end}, X0 = the part's axis`,
    stockDimensions: length ? `Ø${length[1]} × ${length[2]} mm` : `Ø${Math.round(2 * s.stockR * 1000) / 1000} mm`,
    features, notes: s.notes.join(' '), locatingSurfaces: s.end === 'A' ? 'Rough outside of the blank' : 'Finished diameter from end A',
    clampPoints: 'Chuck jaws; keep the tool and holder clear of them (see the program notes)',
    zeroMeasuringMethod: 'TOUCH_OFF', fixtureSuggestion: null, tools: setupTools(tools),
  }
}

/** The features of a VMC program, from the tools it calls */
function millSetup(side: 'A' | 'B' | 'R', notes: string[], tools: CamStepTool[], holes: number): CamStep['setup'] {
  const type = (t: CamStepTool): Feature['type'] => (t.toolType === 'TAP' ? 'tap' : t.toolType === 'END_MILL' ? 'pocket' : t.toolType === 'FACE_MILL' ? 'face_mill' : t.toolType === 'CENTER_DRILL' ? 'chamfer' : 'drill')
  const features = tools.map((t, i) => feature(i + 1, type(t), `${t.name}${t.toolType === 'DRILL' || t.toolType === 'TAP' ? ` — ${holes} position(s) in this setup` : ''}`, t.position))
  return {
    clampingMethod: side === 'R' ? 'Part held on the rotary (4th axis), axis along X' : 'Vice or fixture; the part sits on its other end',
    jawSizeMm: null, workOffset: side === 'R' ? 'G55' : 'G54',
    workZeroDescription: side === 'R' ? 'X0 = finished face of end A, Z0 = the part axis, A zero as set in CAM' : `X0 Y0 = the part's axis, Z0 = the outer face of side ${side}`,
    stockDimensions: null, features, notes: notes.join(' '),
    locatingSurfaces: side === 'R' ? 'Finished outside diameters' : 'Finished face and diameter turned on the lathe',
    clampPoints: 'Keep every move clear of the clamps (the program does not know them)',
    zeroMeasuringMethod: 'PROBE', fixtureSuggestion: null, tools: setupTools(tools),
  }
}

/** Setting up and proving the first piece, by kind of clamping: a standard allowance, the engineer adjusts it */
const SETUP_MIN = { LATHE: 30, VMC: 40, ROTARY: 50 }

export async function camPlanForItem(itemId: string): Promise<CamPlan | null> {
  const found = await itemModelRevision(itemId)
  if (!found) return null
  const made = await generate(found.revId, defaultGenerateInput())
  const steps: CamStep[] = []
  made.setups.forEach((s, i) => steps.push({
    kind: 'LATHE', name: `CNC turning – setup ${steps.length + 1} (end ${s.end})`,
    program: { ref: `${found.drawingNo}-T${i + 1}`.slice(0, 100), code: s.code, controller: 'FANUC', minutes: s.minutes },
    tools: latheTools(s.code), notes: s.notes, setupTimeMin: SETUP_MIN.LATHE,
    setup: latheSetup(s, latheTools(s.code)),
  }))
  for (const d of made.drill) {
    if (!d.holes && !d.tools.length) continue
    const label = d.side === 'R' ? '4th axis (radial holes)' : `side ${d.side}`
    steps.push({
      kind: 'VMC', name: `VMC – setup ${steps.filter(x => x.kind === 'VMC').length + 1} (${label})`,
      program: { ref: `${found.drawingNo}-V${d.side}`.slice(0, 100), code: d.code, controller: 'SIEMENS', minutes: d.minutes },
      tools: millTools(d.tools), notes: d.notes, setupTimeMin: d.side === 'R' ? SETUP_MIN.ROTARY : SETUP_MIN.VMC,
      setup: millSetup(d.side, d.notes, millTools(d.tools), d.holes),
    })
  }
  return { revId: found.revId, drawingNo: found.drawingNo, unitNote: made.part.unitNote, steps, warnings: made.part.warnings }
}

/**
 * The CAM step that belongs to a routing step: the n-th lathe (or mill) step of the routing gets CAM's n-th lathe (or
 * mill) setup. `null` for a step that is not machining here; a person is asked for a model when there is none.
 */
export async function camStepForOperation(operation: {
  id: string; machineType: string | null; machining: boolean; itemId: string
  siblings: { id: string; machineType: string | null }[]
}): Promise<{ cam: CamPlan; step: CamStep } | null> {
  if (!operation.machining) return null
  const cam = await camPlanForItem(operation.itemId)
  if (!cam) {
    throw new AppError('This item has no 3D model yet. Upload its 3D model (STEP, Parasolid, or the NX / SolidWorks / Solid Edge part file) in CAM, or under Engineering → Drawings: the setup and program are made from the model, not guessed.', 422)
  }
  const kind = (t: string | null) => (/vmc|mill|machining cent|hmc/i.test(t ?? '') ? 'VMC' : 'LATHE') as 'LATHE' | 'VMC'
  const mine = kind(operation.machineType)
  const same = operation.siblings.filter(o => kind(o.machineType) === mine)
  const ofKind = cam.steps.filter(x => x.kind === mine)
  const step = ofKind[same.findIndex(o => o.id === operation.id)]
  if (!step) {
    throw new AppError(`CAM made ${ofKind.length} ${mine === 'VMC' ? 'mill' : 'lathe'} setup(s) from the 3D model; this routing has more ${mine === 'VMC' ? 'mill' : 'lathe'} steps than that. Plan the process again, or remove the extra step.`, 422)
  }
  return { cam, step }
}
