// Joins the AI's process plan with the machining setups CAM made from the 3D model (cam.plan.ts). Pure: no database.
//
// Rules (each one fixes a way the joined routing used to come out wrong):
//  - Only the steps CAM programs are replaced: in-house steps on a lathe-type or machining-centre-type machine. Sawing,
//    grinding, radial drilling, EDM, outside work, deburring and inspection stay as the plan has them.
//  - In place: the n-th lathe (or mill) step of the plan becomes CAM's n-th lathe (or mill) setup at the same position,
//    so a step planned after heat treatment stays after it. CAM setups beyond the plan's go right after the plan's last
//    step of that kind; a plan step beyond CAM's setups is kept (it has no program from the model) and said.
//  - Dimensions follow the step they were given to; a diameter, bore, hole or thread the model shows is then moved to
//    the CAM setup that really makes it, unless the plan gave it to a non-CAM step (a ground diameter's final size is
//    the grinder's).
import type { CamKind } from '@/modules/cam/routeShop'
import { readThread } from '@/modules/cam/routeShop'
import type { CamPlan, CamStep } from '@/modules/cam/cam.plan'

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
  sequence: number; operationName: string; existingOperationCode: null; operationType: 'MACHINING'
  machineType: string; isExternal: false; vendorCode: null
  setupTimeMin: number; cycleTimeMin: number
  dimensionRefs: string[]; dimensionIds: string[]
  fixtureNote: string | null; cuttingSpeedMmin: number | null; feedMmRev: number | null; depthOfCutMm: null; spindleRpm: null
  coolantType: null; surfaceFinishRa: null; qualityCheckType: 'FIRST_PIECE' | 'SAMPLING' | '100%'; inspectionFrequency: number | null
  tools: CamStep['tools']; workInstructions: string; reasoning: string
  camProgram: CamStep['program']
}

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

function camOperation(step: CamStep, replaces: PlannedStep | undefined, machineType: string): CamOperation {
  return {
    sequence: 0, operationName: step.name, existingOperationCode: null, operationType: 'MACHINING',
    machineType, isExternal: false, vendorCode: null,
    setupTimeMin: step.setupTimeMin, cycleTimeMin: step.cycle.totalMin,
    dimensionRefs: [], dimensionIds: replaces ? [...replaces.dimensionIds] : [],
    // The plan knew the shop's fixtures and how critical the step is; the program knows the cut
    fixtureNote: replaces?.fixtureNote ?? null,
    cuttingSpeedMmin: step.cutting.vc, feedMmRev: step.kind === 'LATHE' ? step.cutting.feed : null, depthOfCutMm: null, spindleRpm: null,
    coolantType: null, surfaceFinishRa: null,
    qualityCheckType: replaces?.qualityCheckType ?? 'FIRST_PIECE', inspectionFrequency: replaces?.inspectionFrequency ?? null,
    tools: step.tools, workInstructions: step.notes.join('\n'),
    reasoning: `Made from the 3D model by CAM. Cycle time ${step.cycle.totalMin} min = program ${step.cycle.programMin} min (read from its code) + loading ${step.cycle.handlingMin} min; setup time ${step.setupTimeMin} min.`,
    camProgram: step.program,
  }
}

export interface MergeResult<T> { operations: (T | CamOperation)[]; notes: string[] }

/**
 * The plan with CAM's setups in it. `kindOf` tells which machine types CAM programs (camKindFor with the shop's types
 * and machines); `dims` are the revision's dimensions.
 */
export function mergeCamSteps<T extends PlannedStep>(ops: T[], cam: CamPlan, kindOf: (machineType: string) => CamKind | null, dims: MergeDimension[]): MergeResult<T> {
  const notes: string[] = []
  const sorted = [...ops].sort((a, b) => a.sequence - b.sequence)
  const kindOfOp = (op: PlannedStep): CamKind | null => (op.operationType === 'MACHINING' && !op.isExternal ? kindOf(op.machineType) : null)
  const kinds: CamKind[] = ['LATHE', 'VMC']
  const camOf = { LATHE: cam.steps.filter(s => s.kind === 'LATHE'), VMC: cam.steps.filter(s => s.kind === 'VMC') }
  const planned = { LATHE: sorted.filter(o => kindOfOp(o) === 'LATHE'), VMC: sorted.filter(o => kindOfOp(o) === 'VMC') }

  // Each output row remembers the CAM setup it is (for the dimension pass) and its kind
  type Row = { op: T | CamOperation; step: CamStep | null; kind: CamKind | null }
  const rows: Row[] = []
  const used = { LATHE: 0, VMC: 0 }
  for (const op of sorted) {
    const kind = kindOfOp(op)
    // A copy: dimensions are moved between rows below, the caller's plan is left as it was
    const own = { ...op, dimensionIds: [...op.dimensionIds] }
    if (!kind) { rows.push({ op: own, step: null, kind: null }); continue }
    const step = camOf[kind][used[kind]]
    if (!step) {
      rows.push({ op: own, step: null, kind })
      notes.push(`Step "${op.operationName}" has no program from the 3D model: CAM made ${camOf[kind].length} ${kind === 'LATHE' ? 'lathe' : 'VMC'} setup(s). Keep it only if it is real work the model does not show (for example finishing after heat treatment); its time and tools are the plan's estimate.`)
      continue
    }
    used[kind]++
    rows.push({ op: camOperation(step, op, op.machineType), step, kind })
  }

  // CAM setups the plan did not have: after the plan's last step of that kind, else lathe before mill, before inspection
  for (const kind of kinds) {
    const extra = camOf[kind].slice(used[kind])
    if (!extra.length) continue
    const type = cam.types[kind]
    if (!type) {
      notes.push(`CAM made ${extra.length} ${kind === 'LATHE' ? 'lathe' : 'VMC'} setup(s) from the model, but the shop has no ${kind === 'LATHE' ? 'lathe' : 'machining-centre'} machine type: they are not in the plan. The plan's own steps must make those features.`)
      continue
    }
    const lastOfKind = rows.map(r => r.kind).lastIndexOf(kind)
    let at: number
    if (lastOfKind >= 0) at = lastOfKind + 1
    else if (kind === 'LATHE') {
      const firstMill = rows.findIndex(r => r.kind === 'VMC')
      const firstCheck = rows.findIndex(r => ['INSPECTION', 'QUALITY_CHECK'].includes(String(r.op.operationType)))
      at = firstMill >= 0 ? firstMill : firstCheck >= 0 ? firstCheck : rows.length
    } else {
      const lastLathe = rows.map(r => r.kind).lastIndexOf('LATHE')
      const firstCheck = rows.findIndex(r => ['INSPECTION', 'QUALITY_CHECK'].includes(String(r.op.operationType)))
      at = lastLathe >= 0 ? lastLathe + 1 : firstCheck >= 0 ? firstCheck : rows.length
    }
    rows.splice(at, 0, ...extra.map(step => ({ op: camOperation(step, undefined, type) as T | CamOperation, step, kind })))
  }

  // Dimensions: to the CAM setup that makes them, when the plan put them on a CAM setup or on no step. A dimension on any
  // other step (grinding, a turning step after heat treatment) has its final size made there, and stays.
  const camRows = rows.filter(r => r.step)
  const steps = camRows.map(r => r.step!)
  const holder = new Map<string, Row>()
  for (const r of rows) for (const id of r.op.dimensionIds) holder.set(id, r)
  let moved = 0
  for (const d of dims) {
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

/** The lines the AI reads about CAM's setups: one step per setup, on its machine type, with what each one makes */
export function camSummaryText(cam: CamPlan): string {
  const list = (label: string, xs: number[]) => (xs.length ? `${label} Ø${xs.join(', Ø')}` : '')
  return [
    `MACHINING FROM THE 3D MODEL (${cam.drawingNo}): CAM has made these machining setups and their code from the model. Plan exactly one step for each, in this order, on the machine type given, and give each dimension to the setup that makes it. Plan the other work around them as usual (cutting the blank, grinding, heat treatment, outside work, deburring, inspection); a dimension whose final size is made by grinding or another later step goes to that step.`,
    ...cam.steps.map((s, i) => {
      const makes = [list('turns', s.makes.outside), list('bores', s.makes.bores), list('drills', s.makes.holes),
        s.makes.threads.length ? `threads ${s.makes.threads.map(t => `${t.internal ? 'inside' : 'outside'} M${t.major}`).join(', ')}` : ''].filter(Boolean).join('; ')
      return `- Setup ${i + 1}: ${s.name} on ${s.machineType ?? (s.kind === 'LATHE' ? 'a lathe' : 'a machining centre')} — about ${Math.round(s.cycle.totalMin * 10) / 10} min; tools ${s.tools.map(t => t.name).join(', ') || 'none'}${makes ? `; ${makes}` : ''}`
    }),
  ].join('\n')
}
