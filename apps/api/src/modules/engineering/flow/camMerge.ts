// Joins the AI's process plan with the machining setups CAM made from the 3D model (cam.plan.ts). Pure: no database.
//
// Rules (each one fixes a way the joined routing used to come out wrong):
//  - Only the steps CAM programs are replaced: in-house steps on a lathe-type or machining-centre-type machine. Sawing,
//    grinding, radial drilling, EDM, outside work, deburring and inspection stay as the plan has them.
//  - The engineer's instructions decide the setups. The AI names the CAM setup each step runs (camSetup). A CAM setup
//    whose work the engineer sends elsewhere (a vendor, a radial drill, a conventional machine, another step) stays out
//    of the plan when the AI says why (camSetupsLeftOut, or that setup named on the other step); one left out without a
//    reason is put back, so no work is lost by a slip.
//  - A machining step the AI did not tie to a setup gets CAM's next unused setup of its kind, in order: a plan made
//    without numbers comes out as before (the n-th lathe step runs the n-th lathe setup). Steps keep the plan's order,
//    so a step planned after heat treatment stays after it. A plan step beyond CAM's setups is kept and said.
//  - A replaced step keeps what the plan knew: its name and operation-master entry (when it named its setup), fixture,
//    coolant, finish, checks, the operator's instructions (CAM's program notes are added), the tool-master tools it
//    chose for the same tools, and the times the engineer gave (fromInstructions). Cutting data the engineer gave is
//    already in the program: CAM is run with it (planning.ts).
//  - Dimensions follow the step they were given to; a diameter, bore, hole or thread the model shows is then moved to
//    the CAM setup that really makes it, unless the plan gave it to a non-CAM step (a ground diameter's final size is
//    the grinder's) or the engineer placed it.
import type { CamKind, CuttingOverride } from '@/modules/cam/routeShop'
import { cuttingOverrideFor, readThread } from '@/modules/cam/routeShop'
import type { CamChoices, CamPlan, CamStep, RadialMethod } from '@/modules/cam/cam.plan'

/** Values of a step the engineer's instructions gave: kept instead of what the program says */
export type FromInstruction = 'SETUP_TIME' | 'CYCLE_TIME' | 'CUTTING_DATA'

/** A cutting tool of the AI plan (only what is carried onto CAM's tools) */
export interface PlannedTool {
  name: string; toolType: string
  position?: string | null; existingToolCode?: string | null; existingInsertCode?: string | null
  specification?: string | null; insertGrade?: string | null; expectedLifePieces?: number | null; cuttingSpeedMmin?: number | null
}

/** The fields of a planned step this needs (the AI plan's operation, with its dimensions resolved to ids) */
export interface PlannedStep {
  sequence: number
  operationName: string
  operationType: string
  machineType: string
  isExternal: boolean
  dimensionIds: string[]
  fixtureNote: string | null
  qualityCheckType: 'FIRST_PIECE' | 'SAMPLING' | '100%'
  inspectionFrequency: number | null
  /** The CAM setup this step runs (1-based, as listed to the AI); null / left out: not one of them, or not said */
  camSetup?: number | null
  fromInstructions?: readonly FromInstruction[]
  existingOperationCode?: string | null
  vendorCode?: string | null
  setupTimeMin?: number
  cycleTimeMin?: number
  cuttingSpeedMmin?: number | null
  feedMmRev?: number | null
  coolantType?: string | null
  surfaceFinishRa?: number | null
  workInstructions?: string
  tools?: readonly PlannedTool[]
}

/** A drawing dimension with what is needed to find the setup that makes it */
export interface MergeDimension {
  id: string
  dimensionType: string
  dimensionName: string
  nominalValue: string | null
  upperLimit: string | null
  lowerLimit: string | null
  featureKind: string | null
}

export interface CamOperation {
  sequence: number; operationName: string; existingOperationCode: string | null; operationType: 'MACHINING'
  machineType: string; isExternal: false; vendorCode: null
  setupTimeMin: number; cycleTimeMin: number
  dimensionRefs: string[]; dimensionIds: string[]
  fixtureNote: string | null; cuttingSpeedMmin: number | null; feedMmRev: number | null; depthOfCutMm: null; spindleRpm: null
  coolantType: string | null; surfaceFinishRa: number | null; qualityCheckType: 'FIRST_PIECE' | 'SAMPLING' | '100%'; inspectionFrequency: number | null
  tools: CamStep['tools']; workInstructions: string; reasoning: string
  /** Kept with the plan, so "Plan again" knows which values are the engineer's */
  fromInstructions: FromInstruction[]
  camProgram: CamStep['program']
}

/** A CAM setup the plan leaves out, and why (the AI's camSetupsLeftOut) */
export interface LeftOut { setup: number; reason: string }

const KINDS: CamKind[] = ['LATHE', 'VMC']
const kindName = (k: CamKind) => (k === 'LATHE' ? 'lathe' : 'VMC')
const bySequence = <S extends { sequence: number }>(a: S, b: S) => a.sequence - b.sequence
const num = (v: string | null | undefined) => { const n = v == null ? NaN : Number.parseFloat(v); return Number.isFinite(n) ? n : null }

/**
 * The sizes a setup may show for a dimension (mm): its limits and its nominal (a program aims at the middle of the
 * tolerance when the drawing gives one, else at the model's size, which is the nominal), else the nominal ± 0.05
 */
function band(d: MergeDimension): [number, number] | null {
  const nominal = num(d.nominalValue), up = num(d.upperLimit), low = num(d.lowerLimit)
  const factor = d.dimensionType === 'RADIUS' ? 2 : 1
  if (up !== null && low !== null) {
    const sizes = [up, low, ...(nominal !== null ? [nominal] : [])].map(x => x * factor)
    return [Math.min(...sizes) - 0.02, Math.max(...sizes) + 0.02]
  }
  if (nominal !== null) return [nominal * factor - 0.05, nominal * factor + 0.05]
  return null
}

/** Indexes (into `steps`) of the CAM setups that make this dimension; [] when the model does not tell */
export function makersOf(d: MergeDimension, steps: CamStep[]): number[] {
  const inside = d.featureKind === 'INTERNAL', outside = d.featureKind === 'EXTERNAL'
  if (d.dimensionType === 'THREAD') {
    const spec = readThread([d.dimensionName, d.nominalValue].filter(Boolean).join(' '))
    if (!spec) return []
    const internal = inside ? true : outside ? false : spec.internal
    return steps.flatMap((s, i) => s.makes.threads.some(t => Math.abs(t.major - spec.major) < 0.01 && (internal === null || t.internal === internal)) ? [i] : [])
  }
  if (d.dimensionType !== 'DIAMETER' && d.dimensionType !== 'RADIUS') return []
  const b = band(d)
  if (!b) return []
  const hit = (list: number[]) => list.some(x => x >= b[0] && x <= b[1])
  return steps.flatMap((s, i) => (
    (!inside && hit(s.makes.outside)) || (!outside && (hit(s.makes.bores) || hit(s.makes.holes))) ? [i] : []
  ))
}

/* ── Tools ──────────────────────────────────────────────────────────────────────────────────────── */

/** Tools told apart by size: a drill, tap, reamer or end mill of the plan is the same tool as CAM's only at the same size */
const SIZED = new Set(['DRILL', 'TAP', 'REAMER', 'END_MILL'])

/** The size a tool's name or specification gives (mm): a tap's thread (M8 → 8), else the number after Ø / DIA / D, else the first number */
export function toolSize(toolType: string, text: string): number | null {
  const t = text.toUpperCase().replace(/(\d),(\d)/g, '$1.$2')
  const m = toolType === 'TAP'
    ? /\bM\s?(\d+(?:\.\d+)?)/.exec(t)
    : /(?:Ø|\bDIA\.?|\bD)\s*(\d+(?:\.\d+)?)/.exec(t) ?? /(?:^|[^\w.])(\d+(?:\.\d+)?)(?![\w.])/.exec(t)
  return m ? Number(m[1]) : null
}

/**
 * CAM's tools with the shop's tool-master choices the plan made for the same tool: same type, and for drills, taps,
 * reamers and end mills the same size. Lathe tools of one type pair up in turret order. CAM's name and position stay
 * (they are what the program calls); the master code, insert, specification, grade and life come from the plan.
 */
export function withMasterTools(camTools: CamStep['tools'], planned: readonly PlannedTool[] | undefined): CamStep['tools'] {
  const left = (planned ?? []).filter(p => p.existingToolCode || p.existingInsertCode)
  if (!left.length) return camTools
  return camTools.map(t => {
    const size = SIZED.has(t.toolType) ? toolSize(t.toolType, t.name) : null
    const i = left.findIndex(p => {
      if (p.toolType !== t.toolType) return false
      if (size === null) return true
      const theirs = toolSize(p.toolType, [p.name, p.specification].filter(Boolean).join(' '))
      return theirs !== null && Math.abs(theirs - size) < 0.01
    })
    if (i < 0) return t
    const [p] = left.splice(i, 1)
    return {
      ...t, existingToolCode: p.existingToolCode ?? null, existingInsertCode: p.existingInsertCode ?? null,
      specification: p.specification ?? null, insertGrade: p.insertGrade ?? null, expectedLifePieces: p.expectedLifePieces ?? null,
    }
  })
}

/* ── One replaced step ─────────────────────────────────────────────────────────────────────────── */

/**
 * The plan's step as CAM's setup. `named`: the plan said this step runs this setup, so its name and operation-master
 * entry describe it; a step matched by order takes CAM's name (the plan's may describe other cuts).
 */
function camOperation(step: CamStep, replaces: PlannedStep | undefined, machineType: string, named: boolean, notes: string[]): CamOperation {
  const keep = new Set(replaces?.fromInstructions ?? [])
  const usable = (v: number | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
  const setupTimeMin = keep.has('SETUP_TIME') && usable(replaces?.setupTimeMin) ? replaces.setupTimeMin : step.setupTimeMin
  const cycleTimeMin = keep.has('CYCLE_TIME') && usable(replaces?.cycleTimeMin) ? replaces.cycleTimeMin : step.cycle.totalMin
  const name = (named && replaces?.operationName.trim()) || step.name
  const kept: string[] = []
  if (setupTimeMin !== step.setupTimeMin) kept.push(`setup time ${setupTimeMin} min as the engineer gave it (the estimate for this program: ${step.setupTimeMin} min)`)
  if (cycleTimeMin !== step.cycle.totalMin) kept.push(`cycle time ${cycleTimeMin} min as the engineer gave it (the program's own time with loading: ${step.cycle.totalMin} min)`)
  if (kept.length) notes.push(`"${name}": ${kept.join('; ')}.`)
  const operator = replaces?.workInstructions?.trim()
  const programNotes = step.notes.join('\n')
  return {
    sequence: 0, operationName: name, existingOperationCode: named ? replaces?.existingOperationCode ?? null : null, operationType: 'MACHINING',
    machineType, isExternal: false, vendorCode: null,
    setupTimeMin, cycleTimeMin,
    dimensionRefs: [], dimensionIds: replaces ? [...replaces.dimensionIds] : [],
    // The plan knew the shop's fixtures, coolant, the finish asked for and how critical the step is; the program knows the cut
    fixtureNote: replaces?.fixtureNote ?? null,
    cuttingSpeedMmin: step.cutting.vc, feedMmRev: step.kind === 'LATHE' ? step.cutting.feed : null, depthOfCutMm: null, spindleRpm: null,
    coolantType: replaces?.coolantType ?? null, surfaceFinishRa: replaces?.surfaceFinishRa ?? null,
    qualityCheckType: replaces?.qualityCheckType ?? 'FIRST_PIECE', inspectionFrequency: replaces?.inspectionFrequency ?? null,
    tools: withMasterTools(step.tools, replaces?.tools),
    workInstructions: operator ? (programNotes ? `${operator}\n\nFrom the program (CAM, 3D model):\n${programNotes}` : operator) : programNotes,
    reasoning: [
      `Program ${step.program.ref} — ${step.name}, made from the 3D model by CAM.`,
      `Cycle time ${step.cycle.totalMin} min = program ${step.cycle.programMin} min (read from its code) + loading ${step.cycle.handlingMin} min; setup time ${step.setupTimeMin} min.`,
      ...(kept.length ? [`Kept from the engineer: ${kept.join('; ')}.`] : []),
    ].join(' '),
    fromInstructions: [...keep],
    camProgram: step.program,
  }
}

/* ── The merge ─────────────────────────────────────────────────────────────────────────────────── */

export interface MergeOptions {
  /** CAM setups the plan leaves out, with why */
  leftOut?: readonly LeftOut[]
  /** Dimensions the engineer placed on a step (ids): never moved */
  fixed?: ReadonlySet<string>
}

export interface MergeResult<T> { operations: (T | CamOperation)[]; notes: string[] }

const makesText = (s: CamStep) => {
  const list = (label: string, xs: number[]) => (xs.length ? `${label} Ø${xs.join(', Ø')}` : '')
  return [list('turns', s.makes.outside), list('bores', s.makes.bores), list('drills', s.makes.holes),
    s.makes.threads.length ? `threads ${s.makes.threads.map(t => `${t.internal ? 'inside' : 'outside'} M${t.major}`).join(', ')}` : ''].filter(Boolean).join('; ')
}

/**
 * The plan with CAM's setups in it. `kindOf` tells which machine types CAM programs (camKindFor with the shop's types
 * and machines); `dims` are the revision's dimensions.
 */
export function mergeCamSteps<T extends PlannedStep>(ops: T[], cam: CamPlan, kindOf: (machineType: string) => CamKind | null, dims: MergeDimension[], opts: MergeOptions = {}): MergeResult<T> {
  const notes: string[] = []
  const sorted = [...ops].sort(bySequence)
  const kindOfOp = (op: PlannedStep): CamKind | null => (op.operationType === 'MACHINING' && !op.isExternal ? kindOf(op.machineType) : null)
  const label = (i: number) => `CAM setup ${i + 1} "${cam.steps[i].name}"`
  const exists = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= cam.steps.length

  // Left out on purpose: listed with a reason
  const leftOut = new Map<number, string>()
  for (const l of opts.leftOut ?? []) if (exists(l.setup) && l.reason.trim()) leftOut.set(l.setup - 1, l.reason.trim().replace(/\.$/, ''))

  // 1. The setup each step names: one CAM made, of the step's kind, not named by an earlier step. Named on a step CAM
  //    does not program (outside, a radial drill, a conventional machine): that setup's work is done there.
  const runs = new Map<T, number>()
  const named = new Set<T>()
  const taken = new Set<number>()
  for (const o of sorted) {
    if (o.camSetup == null) continue
    if (!exists(o.camSetup)) { notes.push(`"${o.operationName}" names CAM setup ${o.camSetup}, but CAM made ${cam.steps.length}: it was matched by order.`); continue }
    const i = o.camSetup - 1
    const kind = kindOfOp(o)
    if (!kind) {
      if (!leftOut.has(i)) leftOut.set(i, `its work is done in step "${o.operationName}"${o.isExternal ? ` (outside${o.vendorCode ? `, ${o.vendorCode}` : ''})` : ''}`)
      continue
    }
    if (cam.steps[i].kind !== kind) { notes.push(`"${o.operationName}" is a ${kindName(kind)} step, but ${label(i)} is a ${kindName(cam.steps[i].kind)} setup: it was matched by order.`); continue }
    if (taken.has(i)) { notes.push(`${label(i)} was named for two steps: "${o.operationName}" was matched by order.`); continue }
    runs.set(o, i); named.add(o); taken.add(i)
  }
  for (const i of taken) leftOut.delete(i)

  // 2. Machining steps not tied to a setup: CAM's next unused setup of their kind, in order
  for (const o of sorted) {
    const kind = kindOfOp(o)
    if (!kind || runs.has(o)) continue
    const i = cam.steps.findIndex((s, j) => s.kind === kind && !taken.has(j) && !leftOut.has(j))
    if (i < 0) continue
    runs.set(o, i); taken.add(i)
  }

  // Each output row remembers the CAM setup it is (for the dimension pass) and its kind
  type Row = { op: T | CamOperation; step: CamStep | null; kind: CamKind | null }
  const rows: Row[] = []
  for (const o of sorted) {
    const kind = kindOfOp(o)
    // A copy: dimensions are moved between rows below, the caller's plan is left as it was
    const own = { ...o, dimensionIds: [...o.dimensionIds] }
    const i = runs.get(o)
    if (!kind || i === undefined) {
      rows.push({ op: own, step: null, kind })
      if (kind) notes.push(`Step "${o.operationName}" has no program from the 3D model: CAM made ${cam.steps.filter(s => s.kind === kind).length} ${kindName(kind)} setup(s). Keep it only if it is real work the model does not show (for example finishing after heat treatment); its time and tools are the plan's estimate.`)
      continue
    }
    rows.push({ op: camOperation(cam.steps[i], own, o.machineType, named.has(o), notes), step: cam.steps[i], kind })
  }

  // CAM setups not in the plan: left out with a reason stay out; the others are put back
  for (const kind of KINDS) {
    const unused = cam.steps.flatMap((s, j) => (s.kind === kind && !taken.has(j) ? [j] : []))
    for (const i of unused.filter(j => leftOut.has(j))) {
      const makes = makesText(cam.steps[i])
      notes.push(`${label(i)} is not in the plan: ${leftOut.get(i)}. Its program is not used${makes ? `; the step that does this work must make what it would have (${makes})` : ''}.`)
    }
    const extra = unused.filter(j => !leftOut.has(j))
    if (!extra.length) continue
    const type = cam.types[kind]
    if (!type) {
      notes.push(`CAM made ${extra.length} ${kindName(kind)} setup(s) from the model, but the shop has no ${kind === 'LATHE' ? 'lathe' : 'machining-centre'} machine type: they are not in the plan. The plan's own steps must make those features.`)
      continue
    }
    // A radial-hole clamping goes next to the plan's other radial-hole clampings (one clamping per hole direction)
    const lastRadial = rows.map(r => !!r.step?.radial).lastIndexOf(true)
    const nextToRadial = extra.filter(j => cam.steps[j].radial && lastRadial >= 0)
    const rest = extra.filter(j => !nextToRadial.includes(j))
    if (nextToRadial.length) {
      rows.splice(lastRadial + 1, 0, ...nextToRadial.map(j => ({ op: camOperation(cam.steps[j], undefined, type, false, notes) as T | CamOperation, step: cam.steps[j], kind })))
      notes.push(`${nextToRadial.map(label).join(', ')} added next to the plan's other radial-hole clamping: each hole direction needs its own clamping.`)
    }
    if (!rest.length) continue
    // After the plan's last step of that kind, else lathe before mill, before inspection
    const lastOfKind = rows.map(r => r.kind).lastIndexOf(kind)
    const firstCheck = rows.findIndex(r => ['INSPECTION', 'QUALITY_CHECK'].includes(String(r.op.operationType)))
    let at: number
    if (lastOfKind >= 0) at = lastOfKind + 1
    else if (kind === 'LATHE') {
      const firstMill = rows.findIndex(r => r.kind === 'VMC')
      at = firstMill >= 0 ? firstMill : firstCheck >= 0 ? firstCheck : rows.length
    } else {
      const lastLathe = rows.map(r => r.kind).lastIndexOf('LATHE')
      at = lastLathe >= 0 ? lastLathe + 1 : firstCheck >= 0 ? firstCheck : rows.length
    }
    rows.splice(at, 0, ...rest.map(j => ({ op: camOperation(cam.steps[j], undefined, type, false, notes) as T | CamOperation, step: cam.steps[j], kind })))
    notes.push(`${rest.map(label).join(', ')} ${rest.length > 1 ? 'were' : 'was'} not in the plan and no reason was given, so ${rest.length > 1 ? 'they were' : 'it was'} added. If that work is done elsewhere (a vendor, a radial drill, another machine), say where and plan again.`)
  }

  // Dimensions: to the CAM setup that makes them, when the plan put them on a CAM setup or on no step. A dimension on any
  // other step (grinding, a turning step after heat treatment) has its final size made there, and stays; so does one the
  // engineer placed.
  const camRows = rows.filter(r => r.step)
  const steps = camRows.map(r => r.step!)
  const holder = new Map<string, Row>()
  for (const r of rows) for (const id of r.op.dimensionIds) holder.set(id, r)
  let moved = 0
  for (const d of dims) {
    if (opts.fixed?.has(d.id)) continue
    const now = holder.get(d.id)
    if (now && !now.step) continue
    const makers = makersOf(d, steps)
    if (!makers.length) continue
    const target = camRows[makers[0]]
    if (now && makers.some(i => camRows[i] === now)) continue
    if (now) now.op.dimensionIds = now.op.dimensionIds.filter(x => x !== d.id)
    target.op.dimensionIds = [...target.op.dimensionIds, d.id]
    holder.set(d.id, target)
    moved++
  }
  if (moved) notes.push(`${moved} dimension(s) were given to the CAM setup whose program makes that diameter, bore, hole or thread.`)

  return { operations: rows.map((r, i) => ({ ...r.op, sequence: (i + 1) * 10 })), notes }
}

/* ── What the routing asks of CAM ──────────────────────────────────────────────────────────────── */

/** A step of a plan being improved (planning.ts PreviousStep), as far as CAM is concerned */
export interface PlanStepLike {
  sequence: number; machineType?: string | null; isExternal?: boolean
  camProgramRef?: string | null; fromInstructions?: readonly FromInstruction[]
  setupTimeMin?: number | null; cycleTimeMin?: number | null; cuttingSpeedMmin?: number | null; feedMmRev?: number | null
}

const sameCutting = (a: Partial<Record<CamKind, CuttingOverride>> = {}, b: Partial<Record<CamKind, CuttingOverride>> = {}) =>
  KINDS.every(k => {
    const x = a[k] ?? {}, y = b[k] ?? {}
    const keys = new Set([...Object.keys(x), ...Object.keys(y)]) as Set<keyof CuttingOverride>
    return [...keys].every(f => x[f] === y[f])
  })

/**
 * What a plan being improved (the one under review, or the saved routing) has CAM make: the machine type of each kind
 * (its step that runs a CAM program first), how the radial holes are made (the program numbers end in VR for the
 * 4th axis, C1 … for side clampings) and the cutting data the engineer gave. So the AI sees the setups that plan runs.
 */
export function choicesFromPlan(steps: readonly PlanStepLike[], kindOf: (machineType: string) => CamKind | null): CamChoices {
  const types: Partial<Record<CamKind, string>> = {}
  const cutting: Partial<Record<CamKind, CuttingOverride>> = {}
  const inHouse = [...steps].sort(bySequence).filter(s => !s.isExternal && s.machineType)
  for (const k of KINDS) {
    const mine = inHouse.filter(s => kindOf(s.machineType!) === k)
    const lead = mine.find(s => s.camProgramRef) ?? mine[0]
    if (lead) types[k] = lead.machineType!
    const given = mine.find(s => s.fromInstructions?.includes('CUTTING_DATA'))
    const c = given ? cuttingOverrideFor(k, given) : {}
    if (Object.keys(c).length) cutting[k] = c
  }
  const refs = steps.map(s => s.camProgramRef ?? '')
  const radial: RadialMethod | null = refs.some(r => /-VR$/.test(r)) ? 'ROTARY' : refs.some(r => /-C\d+$/.test(r)) ? 'SIDE_CLAMPINGS' : null
  return { types, radial, ...(Object.keys(cutting).length ? { cutting } : {}) }
}

/**
 * What the AI's plan asks of CAM: the machine type of each kind (its first step that names a CAM setup of that kind,
 * else its first step of that kind), the radial holes' method, and the cutting data the engineer gave (a step marked
 * CUTTING_DATA: a lathe step's speed and feed, a VMC step's drill / tap / mill speeds).
 */
export function choicesFromOps(ops: readonly PlannedStep[], cam: CamPlan, kindOf: (machineType: string) => CamKind | null, radial: RadialMethod | null): CamChoices {
  const types: Partial<Record<CamKind, string>> = {}
  const cutting: Partial<Record<CamKind, CuttingOverride>> = {}
  const machining = [...ops].sort(bySequence).filter(o => o.operationType === 'MACHINING' && !o.isExternal)
  for (const k of KINDS) {
    const mine = machining.filter(o => kindOf(o.machineType) === k)
    const lead = mine.find(o => o.camSetup != null && cam.steps[o.camSetup - 1]?.kind === k) ?? mine[0]
    if (lead) types[k] = lead.machineType
    const given = mine.find(o => o.fromInstructions?.includes('CUTTING_DATA'))
    const c = given ? cuttingOverrideFor(k, { cuttingSpeedMmin: given.cuttingSpeedMmin, feedMmRev: given.feedMmRev, tools: given.tools }) : {}
    if (Object.keys(c).length) cutting[k] = c
  }
  return { types, radial, ...(Object.keys(cutting).length ? { cutting } : {}) }
}

/** Whether CAM must be made again for `want` (`cam` was made with its own types and radial method, and `before`'s cutting data) */
export function choicesDiffer(cam: CamPlan, want: CamChoices, before: CamChoices): boolean {
  if (KINDS.some(k => want.types?.[k] && want.types[k] !== cam.types[k])) return true
  if (want.radial && cam.radial && want.radial !== cam.radial.method) return true
  return !sameCutting(want.cutting, before.cutting)
}

/**
 * The AI's setup numbers (and the left-out ones) moved onto CAM's new run: the same setup by its key; a radial-hole
 * setup that the new run makes the other way becomes the new run's next radial-hole setup. A number with no
 * counterpart is dropped (the merge then matches that step by order).
 */
export function remapCamSetups<T extends PlannedStep>(ops: readonly T[], leftOut: readonly LeftOut[], from: CamPlan, to: CamPlan): { ops: T[]; leftOut: LeftOut[] } {
  const at = new Map(to.steps.map((s, i) => [s.key, i + 1]))
  const radialPool = to.steps.flatMap((s, i) => (s.radial ? [i + 1] : []))
  const claimed = new Set<number>()
  const move = (n: number): number | null => {
    const old = from.steps[n - 1]
    if (!old) return null
    const same = at.get(old.key)
    if (same !== undefined) { claimed.add(same); return same }
    if (!old.radial) return null
    const next = radialPool.find(x => !claimed.has(x))
    if (next === undefined) return null
    claimed.add(next)
    return next
  }
  const moved = new Map<T, number | null>()
  for (const o of [...ops].sort(bySequence)) if (o.camSetup != null) moved.set(o, move(o.camSetup))
  return {
    ops: ops.map(o => (moved.has(o) ? { ...o, camSetup: moved.get(o) ?? null } : o)),
    leftOut: leftOut.flatMap(l => {
      const old = from.steps[l.setup - 1]
      if (!old) return []
      const same = at.get(old.key)
      if (same !== undefined) return [{ ...l, setup: same }]
      return old.radial ? radialPool.filter(x => !claimed.has(x)).map(setup => ({ ...l, setup })) : []
    }),
  }
}

/**
 * A plan being improved, with the values a person changed marked as theirs: a step that runs a CAM program whose setup
 * or cycle time (or, on a lathe, cutting speed or feed) differs from what CAM makes now was changed by the engineer —
 * in the review or on the saved routing — and keeps it when planned again.
 */
export function markEngineerValues<S extends PlanStepLike>(steps: readonly S[], cam: CamPlan): S[] {
  const off = (a: number | null | undefined, b: number, tol: number) => typeof a === 'number' && Number.isFinite(a) && Math.abs(a - b) > tol
  return steps.map(s => {
    const step = s.camProgramRef ? cam.steps.find(c => c.program.ref === s.camProgramRef) : undefined
    if (!step) return s
    const marks = new Set(s.fromInstructions ?? [])
    if (off(s.setupTimeMin, step.setupTimeMin, 0.05)) marks.add('SETUP_TIME')
    if (off(s.cycleTimeMin, step.cycle.totalMin, 0.05)) marks.add('CYCLE_TIME')
    if (step.kind === 'LATHE' && (off(s.cuttingSpeedMmin, step.cutting.vc, 0.5) || off(s.feedMmRev, step.cutting.feed, 0.004))) marks.add('CUTTING_DATA')
    return marks.size === (s.fromInstructions?.length ?? 0) ? s : { ...s, fromInstructions: [...marks] }
  })
}

/* ── What the AI reads ─────────────────────────────────────────────────────────────────────────── */

/** The lines the AI reads about CAM's setups: numbered, with program, machine type, time, tools and what each makes */
export function camSummaryText(cam: CamPlan): string {
  const lines = [
    `MACHINING FROM THE 3D MODEL (${cam.drawingNo}): CAM has made these machining setups and their code from the model, for the shop's usual machine types — its default. Set camSetup on each in-house machining step to the number of the CAM setup it runs. Without engineer instructions about the machining, plan one step per CAM setup, in this order, on the machine type given. The engineer's instructions about setups, machines and outside work come first (the rules on camSetup and camSetupsLeftOut). Give each dimension to the step that makes it; a dimension whose final size is made by grinding or another later step goes to that step.`,
    ...cam.steps.map((s, i) => {
      const makes = makesText(s)
      return `- CAM setup ${i + 1} (program ${s.program.ref}): ${s.name} on ${s.machineType ?? (s.kind === 'LATHE' ? 'a lathe' : 'a machining centre')} — about ${Math.round(s.cycle.totalMin * 10) / 10} min a piece, setup ${s.setupTimeMin} min; tools ${s.tools.map(t => t.name).join(', ') || 'none'}${makes ? `; ${makes}` : ''}`
    }),
  ]
  if (cam.radial) {
    lines.push(cam.radial.method === 'ROTARY'
      ? `RADIAL HOLES: ${cam.radial.holes} radial hole(s), made on the 4th axis (rotary) in one setup. The other way is one 3-axis side clamping per hole direction: set radialHoles to SIDE_CLAMPINGS only when the engineer asks for that, else null.`
      : `RADIAL HOLES: ${cam.radial.holes} radial hole(s), made in 3-axis side clampings, one per hole direction. The other way is the 4th axis (rotary) in one setup: set radialHoles to ROTARY only when the engineer asks for that, else null.`)
  }
  return lines.join('\n')
}
