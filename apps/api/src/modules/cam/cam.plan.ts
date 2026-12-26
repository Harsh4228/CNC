// The machining steps of a routing, made from the item's 3D model: one step per lathe clamping and per VMC side,
// each with its program, the tools the program calls and the time the program takes. The settings come from the shop's
// own data (routeShop.ts): the work material's cutting data, the item's raw stock, the drawing's threads and tapped
// holes, the control and spindle limit of the machine type the step runs on, and the shop's recorded setup times.
import { SIDE_HOLDER, generate, itemModelRevision } from './cam.service'
import { defaultGenerateInput } from './cam.defaults'
import { generateSchema, type GenerateInput } from './cam.validation'
import { levelDiameters } from './lathe'
import { readLatheTime } from './codeTimeLathe'
import { readCodeTime } from './codeTime'
import { round3, type PartFeatures } from './features'
import { loadMachineKinds, loadRouteShop } from './routeShop.service'
import {
  HANDLING_MIN, applyCuttingOverride, camKindFor, controlFor, cuttingFor, cuttingOverrideFor, materialGroupOf, setupMinutes, stockFor,
  threadsFor, typeForKind, type CamKind, type ControlChoice, type CuttingOverride,
} from './routeShop'
import { AppError } from '@/middleware/errorHandler'
import type { SetupOperation } from '@/services/ai/setupPlan'

export interface CamStepTool {
  /** The tool-master entry and insert the plan chose for the same tool (camMerge.withMasterTools); null from CAM itself */
  position: string; existingToolCode: string | null; existingInsertCode: string | null; name: string
  toolType: 'TURNING_INSERT' | 'GROOVING' | 'THREADING' | 'BORING_BAR' | 'DRILL' | 'CENTER_DRILL' | 'TAP' | 'END_MILL' | 'FACE_MILL' | 'OTHER'
  specification: string | null; insertGrade: string | null; quantity: 1; expectedLifePieces: number | null; cuttingSpeedMmin: number | null; feedMmRev: number | null
}
/** How a turned part's radial holes are made: one 4th-axis (rotary) setup, or one 3-axis side clamping per direction */
export type RadialMethod = 'ROTARY' | 'SIDE_CLAMPINGS'
/** What a routing asks of CAM; left out = from the shop's data */
export interface CamChoices {
  /** The machine type of each kind of setup (its control, spindle limit and 4th axis are used) */
  types?: Partial<Record<CamKind, string | null>>
  /** How a turned part's radial holes are made; null: on the 4th axis unless the shop's machining centres have none */
  radial?: RadialMethod | null
  /** Cutting data of each kind that replaces the shop's (cuttingOverrideFor), and where it came from (said in the assumptions) */
  cutting?: Partial<Record<CamKind, CuttingOverride>>
  cuttingSource?: string
}
/** What one setup produces, so each drawing dimension can go to the setup that makes it (diameters in mm) */
export interface CamMakes {
  outside: number[]
  bores: number[]
  holes: number[]
  threads: { major: number; internal: boolean }[]
}
export interface CamStep {
  kind: CamKind
  /**
   * Which setup of the model this is, the same in every run (the end of its program number): T1, T2 the lathe clampings;
   * VA, VB the VMC from each end; VR the 4th axis; C1, C2 … the side clampings
   */
  key: string
  /** Made for a turned part's radial holes (the 4th-axis program or a side clamping) */
  radial: boolean
  name: string
  /** The company's machine type the step is planned on */
  machineType: string | null
  program: { ref: string; code: string; controller: ControlChoice['controller']; minutes: number }
  /** Cycle time per piece: the program's time and loading / unloading */
  cycle: { programMin: number; handlingMin: number; totalMin: number }
  /** The main cutting data the program was made with (m/min; mm/rev for turning, mm/tooth for milling) */
  cutting: { vc: number; feed: number }
  tools: CamStepTool[]
  notes: string[]
  setupTimeMin: number
  makes: CamMakes
  /** The setup as a setup plan reads it: clamping, zero, stock and the features the program machines */
  setup: Omit<SetupOperation, 'opNo' | 'machineType'>
}
export interface CamPlan {
  revId: string; drawingNo: string; unitNote: string; steps: CamStep[]; warnings: string[]
  /** How the settings were chosen from the shop's data (and what was assumed), for the plan's assumptions */
  assumptions: string[]
  /** The machine type each kind of setup was planned on (null: the shop has no type of that kind) */
  types: Record<CamKind, string | null>
  /** A turned part's radial holes and how this run makes them (null: it has none) */
  radial: { holes: number; method: RadialMethod } | null
}

const tool = (position: string, name: string, toolType: CamStepTool['toolType'], vc: number | null = null, feed: number | null = null): CamStepTool => ({
  position, existingToolCode: null, existingInsertCode: null, name, toolType, specification: null, insertGrade: null,
  quantity: 1, expectedLifePieces: null, cuttingSpeedMmin: vc, feedMmRev: feed,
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
    const type: CamStepTool['toolType'] = /THREAD/.test(upper) ? 'THREADING' : /GROOVE|PART OFF/.test(upper) ? 'GROOVING' : /BORE/.test(upper) ? 'BORING_BAR' : /DRILL/.test(upper) ? 'DRILL' : 'TURNING_INSERT'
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

/** Diameters of the straight runs of a finished profile ([z, r] points): the sizes this setup turns or bores */
export function straightDiameters(points: [number, number][]): number[] {
  const out = new Set<number>()
  for (let i = 1; i < points.length; i++) {
    const [z1, r1] = points[i - 1], [z2, r2] = points[i]
    if (Math.abs(r1 - r2) < 0.0015 && Math.abs(z2 - z1) >= 0.05 && r1 > 0.01) out.add(round3(2 * r1))
  }
  return [...out].sort((a, b) => a - b)
}

type Feature = SetupOperation['features'][number]
const feature = (n: number, type: Feature['type'], description: string, toolNo: string | null = null): Feature => ({
  id: `F${n}`, type, description, status: 'AI_GENERATED', toolRecommendation: toolNo, cuttingStrategy: null, placeholderFilled: false,
})
const setupTools = (tools: CamStepTool[]) => tools.map(t => ({ toolNo: t.position, description: t.name, holder: null, stickOutMm: null, notes: null }))

/** The features of a lathe clamping, from what its program machines */
function latheSetup(s: { end: 'A' | 'B'; code: string; stockR: number; faceStock: number; grooves: unknown[]; threads: unknown[]; finishBore: unknown[]; preHoleR: number; notes: string[] }, tools: CamStepTool[]): CamStep['setup'] {
  const length = /\(STOCK DIA ([\d.]+) - LENGTH ([\d.]+)\)/.exec(s.code)
  const features: Feature[] = [feature(1, 'face_mill', `Face end ${s.end} (${s.faceStock} mm of stock)`, tools[0]?.position ?? null)]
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
function millSetup(side: 'A' | 'B' | 'R', notes: string[], tools: CamStepTool[], holes: number, clamp?: { method: string; zero: string }): CamStep['setup'] {
  const type = (t: CamStepTool): Feature['type'] => (t.toolType === 'TAP' ? 'tap' : t.toolType === 'END_MILL' ? 'pocket' : t.toolType === 'FACE_MILL' ? 'face_mill' : t.toolType === 'CENTER_DRILL' || /^Countersink/.test(t.name) ? 'chamfer' : 'drill')
  const features = tools.map((t, i) => feature(i + 1, type(t), `${t.name}${t.toolType === 'DRILL' || t.toolType === 'TAP' ? ` — ${holes} position(s) in this setup` : ''}`, t.position))
  return {
    clampingMethod: clamp?.method ?? (side === 'R' ? 'Part held on the rotary (4th axis), axis along X' : 'Vice or fixture; the part sits on its other end'),
    jawSizeMm: null, workOffset: side === 'R' ? 'G55' : 'G54',
    workZeroDescription: clamp?.zero ?? (side === 'R' ? 'X0 = finished face of end A, Z0 = the part axis, A zero as set in CAM' : `X0 Y0 = the part's axis, Z0 = the outer face of side ${side}`),
    stockDimensions: null, features, notes: notes.join(' '),
    locatingSurfaces: clamp ? 'Finished faces from the earlier setups' : side === 'R' ? 'Finished outside diameters' : 'Finished face and diameter turned on the lathe',
    clampPoints: 'Keep every move clear of the clamps (the program does not know them)',
    zeroMeasuringMethod: 'PROBE', fixtureSuggestion: null, tools: setupTools(tools),
  }
}

/** The program's own time read back from its code with the machine's limits, else the generator's estimate */
function programTime(kind: CamKind, code: string, estimate: number, limits: ControlChoice['limits'], safeZ: number): number {
  if (!limits) return estimate
  const read = kind === 'LATHE' ? readLatheTime(code, limits) : readCodeTime(code, safeZ, limits)
  // Lines the reader does not understand (a Siemens CYCLE call) would be left out of its total: keep the estimate then
  return read.unread ? Math.max(estimate, read.totalMin) : read.totalMin
}

interface Context {
  types: Record<CamKind, string | null>
  control: Record<CamKind, ControlChoice>
  cutting: ReturnType<typeof cuttingFor>
  taps: { holeDia: number; major: number }[]
  lathe: { major: number; internal: boolean }[]
  assumptions: string[]
}

/**
 * The settings for this part from the shop's data. `wanted` is the machine type a routing step already names (its
 * control and spindle limit are used); otherwise the shop's usual type of each kind. `basic`: Fanuc lathe and Fanuc /
 * Siemens VMC text only (after the control's own form was refused).
 */
function settingsFor(part: PartFeatures, shop: Awaited<ReturnType<typeof loadRouteShop>>, choices: CamChoices, basic: boolean, ctx: { value?: Context }): GenerateInput {
  const assumptions: string[] = []
  const wanted = choices.types ?? {}
  const types = {
    LATHE: typeForKind('LATHE', shop.types, shop.machines, part, wanted.LATHE),
    VMC: typeForKind('VMC', shop.types, shop.machines, part, wanted.VMC),
  }
  const control = {
    LATHE: controlFor('LATHE', types.LATHE, shop.camMachines, shop.machines),
    VMC: controlFor('VMC', types.VMC, shop.camMachines, shop.machines),
  }
  if (basic) {
    control.LATHE = { ...control.LATHE, lathe: 'FANUC', controller: 'FANUC' }
    const mill = control.VMC.mill === 'SIEMENS' ? 'SIEMENS' : 'FANUC'
    control.VMC = { ...control.VMC, mill, controller: mill }
  }
  const group = materialGroupOf(shop.material)
  if (!group) assumptions.push(shop.material
    ? `The material "${shop.material}" is not one CAM recognises: cutting data for steel (ISO P) is used. Write the grade (EN8, SS304, HE30 …) in the item's material.`
    : 'The item has no material: cutting data for steel (ISO P) is used. Enter the material on the item.')
  else assumptions.push(`Material ${shop.material}: machined as ISO group ${group}.`)
  const shopCutting = cuttingFor(group ?? 'P', shop.library)
  assumptions.push(...shopCutting.notes)
  // Cutting data the routing gives (the engineer's instructions, or the step's saved values) is what the program uses
  const given = applyCuttingOverride(shopCutting, { ...choices.cutting?.LATHE, ...choices.cutting?.VMC }, choices.cuttingSource ?? 'as the engineer asked')
  const cutting = { ...given.cutting, notes: shopCutting.notes }
  assumptions.push(...given.notes)
  const stock = stockFor(shop.stock, part)
  assumptions.push(...stock.notes)
  const threads = threadsFor(shop.threadDims, part, part.turned ? levelDiameters(part) : [])
  assumptions.push(...threads.notes)

  const base = defaultGenerateInput()
  const input = generateSchema.parse({
    ...base,
    lathe: {
      ...base.lathe,
      stockDia: stock.stockDia, faceStock: stock.faceStock,
      cuttingSpeed: cutting.turnVc, roughFeed: cutting.roughFeed, finishFeed: cutting.finishFeed, depthOfCut: cutting.depthOfCut,
      threadSpeed: cutting.threadVc, maxRpm: control.LATHE.maxRpm, controller: control.LATHE.lathe,
      threads: threads.lathe,
    },
    mill: {
      ...base.mill,
      dialect: control.VMC.mill, drillSpeed: cutting.drillVc, tapSpeed: cutting.tapVc, millSpeed: cutting.millVc, feedPerTooth: cutting.feedPerTooth,
      taps: threads.taps.map(({ holeDia, name, pitch, drillDia }) => ({ holeDia, name, pitch, drillDia })),
      face: stock.faceStock !== null && !part.turned ? { ...base.mill.face, on: true, stock: stock.faceStock } : base.mill.face,
    },
  })
  ctx.value = {
    types, control, cutting, assumptions,
    taps: threads.taps.map(t => ({ holeDia: t.holeDia, major: t.major })),
    lathe: threads.lathe.map(t => ({ major: t.major, internal: t.internal })),
  }
  return input
}

/** Recorded setups of a type, for the setup time */
const recorded = (history: Map<string, number[]>, type: string | null) => (type ? history.get(type) ?? [] : [])

export async function camPlanForItem(itemId: string, opts: CamChoices = {}): Promise<CamPlan | null> {
  const found = await itemModelRevision(itemId)
  if (!found) return null
  const shop = await loadRouteShop(itemId)
  const ctx: { value?: Context } = {}
  let made: Awaited<ReturnType<typeof generate>>
  const fallbackNote: string[] = []
  // The sides of the part as more 3-axis clampings: a block's side holes (never drilled from its two ends), and a turned
  // part's radial holes when the routing asks for side clampings, or (not said) when the shop's machining centres have
  // no 4th axis
  const sides = (part: PartFeatures) => {
    if (!part.turned) return part.holes.some(h => h.side === 'R')
    if (!part.holes.some(h => h.side === 'R' && !h.note)) return false
    return opts.radial ? opts.radial === 'SIDE_CLAMPINGS' : ctx.value?.control.VMC.rotary === false
  }
  try {
    made = await generate(found.revId, part => settingsFor(part, shop, opts, false, ctx), undefined, { sides })
  } catch (err) {
    // The control's own form could not be written (a construct its translation refuses): Fanuc / Siemens text instead
    const chosen = ctx.value?.control
    if (!chosen || (chosen.LATHE.lathe === 'FANUC' && ['FANUC', 'SIEMENS'].includes(chosen.VMC.mill))) throw err
    fallbackNote.push(`The code could not be written for the ${chosen.LATHE.lathe} lathe / ${chosen.VMC.mill} VMC control (${(err as Error).message}). Fanuc-style text is made instead.`)
    made = await generate(found.revId, part => settingsFor(part, shop, opts, true, ctx), undefined, { sides })
  }
  const c = ctx.value!
  const safeZ = defaultGenerateInput().mill.safeZ
  const steps: CamStep[] = []

  made.setups.forEach((s, i) => {
    const tools = latheTools(s.code).map(t => ({ ...t, cuttingSpeedMmin: t.toolType === 'THREADING' ? c.cutting.threadVc : t.toolType === 'DRILL' ? c.cutting.drillVc : c.cutting.turnVc, feedMmRev: t.toolType === 'TURNING_INSERT' || t.toolType === 'BORING_BAR' ? c.cutting.roughFeed : null }))
    const programMin = round3(programTime('LATHE', s.code, s.minutes, c.control.LATHE.limits, safeZ))
    const setupTime = setupMinutes('LATHE', tools.length, recorded(shop.setupHistory, c.types.LATHE))
    const cutThreads = c.lathe.filter(t => s.threads.some(e => Math.abs(2 * e[3] - t.major) < 0.05))
    steps.push({
      kind: 'LATHE', key: `T${i + 1}`, radial: false, name: `CNC turning – setup ${steps.length + 1} (end ${s.end})`, machineType: c.types.LATHE,
      program: { ref: `${found.drawingNo}-T${i + 1}`.slice(0, 100), code: s.code, controller: c.control.LATHE.controller, minutes: programMin },
      cycle: { programMin, handlingMin: HANDLING_MIN.LATHE, totalMin: round3(programMin + HANDLING_MIN.LATHE) },
      cutting: { vc: c.cutting.turnVc, feed: c.cutting.roughFeed },
      tools, notes: s.notes, setupTimeMin: setupTime.minutes,
      makes: { outside: straightDiameters(s.finishOd), bores: straightDiameters(s.finishBore), holes: [], threads: cutThreads },
      setup: latheSetup(s, tools),
    })
  })
  // A turned part's radial holes made in side clampings: the 4th-axis program is not used
  const radialBySides = made.part.turned && !!made.sides?.setups.some(x => x.program)
  for (const d of made.drill) {
    if (!d.holes && !d.tools.length) continue
    if (d.side === 'R' && radialBySides) continue
    const label = d.side === 'R' ? '4th axis (radial holes)' : `side ${d.side}`
    const kind = d.side === 'R' ? 'ROTARY' : 'VMC'
    const tools = millTools(d.tools).map(t => ({ ...t, cuttingSpeedMmin: t.toolType === 'TAP' ? c.cutting.tapVc : t.toolType === 'END_MILL' ? c.cutting.millVc : t.toolType === 'DRILL' || t.toolType === 'CENTER_DRILL' || /^Countersink/.test(t.name) ? c.cutting.drillVc : null }))
    const programMin = round3(programTime('VMC', d.code, d.minutes, c.control.VMC.limits, safeZ))
    const setupTime = setupMinutes(kind, tools.length, recorded(shop.setupHistory, c.types.VMC))
    const holes = [...new Set(made.part.holes.filter(h => h.side === d.side && !h.note).map(h => h.dia))]
    const notes = [...d.notes]
    if (d.side === 'R' && c.control.VMC.rotary === false) notes.unshift(`The shop's ${c.types.VMC ?? 'VMC'} machines have no 4th axis: these radial holes need a rotary table, or one clamping per hole direction.`)
    steps.push({
      kind: 'VMC', key: `V${d.side}`, radial: d.side === 'R', name: `VMC – setup ${steps.filter(x => x.kind === 'VMC').length + 1} (${label})`, machineType: c.types.VMC,
      program: { ref: `${found.drawingNo}-V${d.side}`.slice(0, 100), code: d.code, controller: c.control.VMC.controller, minutes: programMin },
      cycle: { programMin, handlingMin: HANDLING_MIN[kind], totalMin: round3(programMin + HANDLING_MIN[kind]) },
      cutting: { vc: c.cutting.millVc, feed: c.cutting.feedPerTooth },
      tools, notes, setupTimeMin: setupTime.minutes,
      makes: { outside: [], bores: [], holes, threads: c.taps.filter(t => holes.some(h => Math.abs(h - t.holeDia) < 0.01)).map(t => ({ major: t.major, internal: true })) },
      setup: millSetup(d.side, notes, tools, d.holes),
    })
  }

  for (const side of made.sides?.setups ?? []) {
    const d = side.program
    if (!d) continue
    const tools = millTools(d.tools).map(t => ({ ...t, cuttingSpeedMmin: t.toolType === 'TAP' ? c.cutting.tapVc : t.toolType === 'END_MILL' ? c.cutting.millVc : t.toolType === 'DRILL' || t.toolType === 'CENTER_DRILL' || /^Countersink/.test(t.name) ? c.cutting.drillVc : null }))
    const programMin = round3(programTime('VMC', d.code, d.minutes, c.control.VMC.limits, safeZ))
    const setupTime = setupMinutes('VMC', tools.length, recorded(shop.setupHistory, c.types.VMC))
    const holes = [...new Set(side.holes)]
    const notes = [...d.notes, ...side.refused]
    steps.push({
      kind: 'VMC', key: side.id, radial: made.part.turned, name: `VMC – setup ${steps.filter(x => x.kind === 'VMC').length + 1} (${side.label})`, machineType: c.types.VMC,
      program: { ref: `${found.drawingNo}-${side.id}`.slice(0, 100), code: d.code, controller: c.control.VMC.controller, minutes: programMin },
      cycle: { programMin, handlingMin: HANDLING_MIN.VMC, totalMin: round3(programMin + HANDLING_MIN.VMC) },
      cutting: { vc: c.cutting.millVc, feed: c.cutting.feedPerTooth },
      tools, notes, setupTimeMin: setupTime.minutes,
      makes: { outside: [], bores: [], holes, threads: c.taps.filter(t => holes.some(h => Math.abs(h - t.holeDia) < 0.01)).map(t => ({ major: t.major, internal: true })) },
      setup: millSetup('A', notes, tools, d.holes, { method: side.clamping, zero: side.zero }),
    })
  }

  const assumptions = [...fallbackNote, ...c.assumptions]
  if (made.sides?.setups.some(x => x.program)) {
    assumptions.push(`Holes and pockets in the sides of the part are made in ${made.sides.setups.filter(x => x.program).length} more clamping(s) on a 3-axis machine, each with its own program and zero (said at the top of the program). The holder is assumed Ø${SIDE_HOLDER.holderDia} with the tool ${SIDE_HOLDER.stickOut} mm out for the clearance check.`)
  }
  for (const k of ['LATHE', 'VMC'] as const) {
    if (!steps.some(s => s.kind === k)) continue
    assumptions.push(...c.control[k].notes)
    const rec = recorded(shop.setupHistory, c.types[k])
    assumptions.push(rec.filter(x => x > 0).length >= 5
      ? `${k === 'LATHE' ? 'Lathe' : 'VMC'} setup time: the median of the shop's ${rec.length} recorded setups on ${c.types[k]} machines.`
      : `${k === 'LATHE' ? 'Lathe' : 'VMC'} setup time: a standard allowance (clamping and zero, 3 min per tool, 10 min first-off check) — fewer than 5 setups are recorded on ${c.types[k] ?? 'these'} machines.`)
  }
  if (steps.length) assumptions.push('Cycle time per piece = the program\'s own time read from its code, plus loading and unloading (0.5 min in a chuck, 1 min in a vice or on the rotary).')
  const radialHoles = made.part.turned ? made.part.holes.filter(h => h.side === 'R' && !h.note).length : 0
  const radial = radialHoles ? { holes: radialHoles, method: (radialBySides ? 'SIDE_CLAMPINGS' : 'ROTARY') as RadialMethod } : null
  if (radial && opts.radial) {
    assumptions.push(radial.method === opts.radial
      ? `Radial holes: ${radial.method === 'ROTARY' ? 'on the 4th axis (rotary) in one setup' : 'one 3-axis side clamping per hole direction'}, as the routing asks.`
      : `Radial holes: ${opts.radial === 'ROTARY' ? 'the 4th axis' : 'side clampings'} were asked for, but CAM could not make them that way (see the warnings): ${radial.method === 'ROTARY' ? 'the 4th axis' : 'side clampings'} are used.`)
  }
  const fromModel = made.tolerance?.matched.filter(m => m.from === 'MODEL') ?? []
  if (fromModel.length) assumptions.push(`The lathe code aims at the middle of the tolerance the 3D model's PMI gives for ${fromModel.map(m => `Ø${m.dia}`).join(', ')} (the drawing gives none for ${fromModel.length > 1 ? 'them' : 'it'}).`)
  return {
    revId: found.revId, drawingNo: found.drawingNo, unitNote: made.part.unitNote, steps, warnings: [...made.part.warnings, ...(made.tolerance?.notes ?? []), ...(made.sides?.warnings ?? []), ...(made.sides?.setups ?? []).filter(x => !x.program).flatMap(x => x.refused.map(r => `${x.label}: ${r}`))],
    assumptions: [...new Set(assumptions)], types: c.types, radial,
  }
}

/**
 * The CAM step that belongs to a routing step, made for the step's own machine type (its control and spindle limit) and
 * with the step's own cutting data (a lathe step's speed and feed, a VMC step's drill, tap and mill speeds). The step's
 * program number says which setup it runs (the routing may leave setups out or run radial holes the other way, as the
 * engineer asked); a step without one gets CAM's n-th setup of its kind. `null` for a step CAM does not program (saw,
 * grinder, radial drill, a conventional machine) and for a step beyond the setups CAM made from the model (finish
 * turning after heat treatment): those are planned the usual way. A person is asked for a model when there is none.
 */
export async function camStepForOperation(operation: {
  id: string; machineType: string | null; machining: boolean; itemId: string
  siblings: { id: string; machineType: string | null }[]
  /** The step's NC program number (routing_operations.nc_program_ref): CAM's program numbers end with the setup's key */
  programRef?: string | null
  /** The step's cutting data and tools, as saved on the routing */
  cutting?: { cuttingSpeedMmin?: number | null; feedMmRev?: number | null; tools?: { toolType: string; cuttingSpeedMmin?: number | null }[] }
}): Promise<{ cam: CamPlan; step: CamStep } | null> {
  if (!operation.machining) return null
  const kinds = await loadMachineKinds()
  const mine = camKindFor(operation.machineType, kinds.types, kinds.machines)
  if (!mine) return null
  const override = operation.cutting ? cuttingOverrideFor(mine, operation.cutting) : {}
  const choices: CamChoices = {
    types: { [mine]: operation.machineType },
    ...(Object.keys(override).length ? { cutting: { [mine]: override }, cuttingSource: 'from the routing step' } : {}),
  }
  const cam = await camPlanForItem(operation.itemId, choices)
  if (!cam) {
    throw new AppError('This item has no 3D model yet. Upload its 3D model (STEP, Parasolid, or the NX / SolidWorks / Solid Edge part file) in CAM, or under Engineering → Drawings: the setup and program are made from the model, not guessed.', 422)
  }
  const ref = operation.programRef?.trim()
  const byRef = (plan: CamPlan) => (ref ? plan.steps.find(x => x.kind === mine && x.program.ref === ref) : undefined)
  const found = byRef(cam)
  if (found) return { cam, step: found }
  // The routing makes the radial holes the other way (the engineer asked for it when planning)
  if (ref && cam.radial && mine === 'VMC') {
    const other = await camPlanForItem(operation.itemId, { ...choices, radial: cam.radial.method === 'ROTARY' ? 'SIDE_CLAMPINGS' : 'ROTARY' })
    const hit = other && byRef(other)
    if (other && hit) return { cam: other, step: hit }
  }
  const same = operation.siblings.filter(o => camKindFor(o.machineType, kinds.types, kinds.machines) === mine)
  const step = cam.steps.filter(x => x.kind === mine)[same.findIndex(o => o.id === operation.id)]
  return step ? { cam, step } : null
}
