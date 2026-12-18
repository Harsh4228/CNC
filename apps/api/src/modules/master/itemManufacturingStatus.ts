// "Make it" strip of an item: where the part stands on the way from 3D model to release. Pure rules (no database)
// so they are unit-tested; master/itemManufacturing.ts reads the data and calls this. Nothing is stored.
// Order follows how a part is really prepared: part review → process plan → setups & tools → NC programs →
// simulation → prove-out (first piece) → release.

export type StepStatus = 'done' | 'active' | 'missing' | 'blocked'
export type ProgramState = 'NONE' | 'DRAFT' | 'PROVEN' | 'RELEASED'
export type StepKey = 'model' | 'drawing' | 'routing' | 'setups' | 'programs' | 'simulation' | 'proveout' | 'release'

/** One machining step of the routing with the facts about its best program version */
export interface OpFacts {
  id: string
  sequence: number
  name: string
  machine: string | null
  setupTimeMin: number | null
  cycleTimeMin: number | null
  programId: string | null
  versionId: string | null
  version: number | null
  state: ProgramState
  /** Setups in the version's setup plan (0 = none yet) */
  setupCount: number
  setupApproved: boolean
  simulation: 'PASS' | 'FAIL' | null
  /** A released work instruction replaces the program (conventional machine) */
  instructionReleased: boolean
}

export interface ItemFacts {
  hasDrawing: boolean
  hasModel: boolean
  drawingApproved: boolean
  dimensions: number
  unverifiedDimensions: number
  hasRouting: boolean
  routingApproved: boolean
  routingNeedsReview: boolean
  /** Machining steps only (not outside work or hand work) */
  ops: OpFacts[]
  itemReleased: boolean
  materialOk: boolean
}

export interface ManufacturingStep { key: StepKey; label: string; status: StepStatus; detail: string }
export interface ManufacturingStatus {
  steps: ManufacturingStep[]
  warnings: string[]
  /** Short next-step word for lists: 'Ready to make' / 'Needs model' / 'Needs program' / ... */
  chip: 'READY' | 'NEEDS_MODEL' | 'NEEDS_ROUTING' | 'NEEDS_PROGRAM' | 'IN_PREPARATION'
}

const covered = (o: OpFacts) => o.instructionReleased
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

/** Status of "all of these steps have X": none → missing, all → done, some → active */
function share(ops: OpFacts[], has: (o: OpFacts) => boolean): { status: StepStatus; n: number } {
  const n = ops.filter(o => has(o) || covered(o)).length
  return { n, status: !ops.length || n === ops.length ? 'done' : n === 0 ? 'missing' : 'active' }
}

export function deriveManufacturing(f: ItemFacts): ManufacturingStatus {
  const ops = f.ops
  const noCnc = f.hasRouting && ops.length === 0
  const rank = { NONE: 0, DRAFT: 1, PROVEN: 2, RELEASED: 3 }
  const steps: ManufacturingStep[] = []

  steps.push({
    key: 'model', label: '3D model',
    status: f.hasModel ? 'done' : f.hasDrawing ? 'missing' : 'blocked',
    detail: f.hasModel ? 'Attached' : f.hasDrawing ? 'Upload the STEP file' : 'Add the drawing first',
  })

  const dimsDone = f.dimensions > 0 && f.unverifiedDimensions === 0
  steps.push({
    key: 'drawing', label: 'Drawing & dimensions',
    status: !f.hasDrawing ? 'missing' : dimsDone && f.drawingApproved ? 'done' : 'active',
    detail: !f.hasDrawing ? 'No drawing yet'
      : !f.dimensions ? 'No dimensions yet'
        : f.unverifiedDimensions ? `${f.unverifiedDimensions} of ${f.dimensions} to verify`
          : f.drawingApproved ? 'Verified and approved' : 'Approve the drawing',
  })

  steps.push({
    key: 'routing', label: 'Process plan',
    status: !f.hasRouting ? 'missing' : f.routingApproved && !f.routingNeedsReview ? 'done' : 'active',
    detail: !f.hasRouting ? 'No operations yet'
      : f.routingNeedsReview ? 'Drawing changed, review the steps'
        : f.routingApproved ? plural(ops.length, 'machining step') : 'Waiting for approval',
  })

  const noPlan = !f.hasRouting
  const setups = share(ops, o => o.setupCount > 0 && o.setupApproved)
  steps.push({
    key: 'setups', label: 'Setups & tools',
    status: noPlan ? 'blocked' : noCnc ? 'done' : setups.status,
    detail: noPlan ? 'Plan the operations first' : noCnc ? 'No CNC steps' : `${setups.n} of ${ops.length} steps planned`,
  })

  const programs = share(ops, o => o.state !== 'NONE')
  steps.push({
    key: 'programs', label: 'NC programs',
    status: noPlan ? 'blocked' : noCnc ? 'done' : programs.status,
    detail: noPlan ? 'Plan the operations first' : noCnc ? 'No CNC steps' : `${programs.n} of ${ops.length} steps have a program`,
  })

  const withProgram = ops.filter(o => o.state !== 'NONE')
  const sim = share(ops, o => o.simulation === 'PASS')
  const simFailed = ops.some(o => o.simulation === 'FAIL')
  steps.push({
    key: 'simulation', label: 'Simulation',
    status: noPlan || (!noCnc && !withProgram.length) ? 'blocked' : noCnc ? 'done' : simFailed && sim.status !== 'done' ? 'active' : sim.status,
    detail: noCnc ? 'No CNC steps' : !withProgram.length ? 'Needs a program first'
      : simFailed ? 'A simulation failed, fix and run again' : `${sim.n} of ${ops.length} steps simulated`,
  })

  const prove = share(ops, o => rank[o.state] >= rank.PROVEN)
  steps.push({
    key: 'proveout', label: 'Prove-out',
    status: noPlan || (!noCnc && !withProgram.length) ? 'blocked' : noCnc ? 'done' : prove.status,
    detail: noCnc ? 'No CNC steps' : !withProgram.length ? 'Needs a program first' : `${prove.n} of ${ops.length} steps proven on the machine`,
  })

  const ready = f.hasRouting && f.routingApproved && !f.routingNeedsReview && f.drawingApproved
  steps.push({
    key: 'release', label: 'Release',
    status: f.itemReleased ? 'done' : ready ? 'active' : 'blocked',
    detail: f.itemReleased ? 'Can be quoted and made' : ready ? 'Ready to release' : 'Approve the drawing and the routing first',
  })

  const warnings: string[] = []
  if (!f.hasModel) warnings.push('No 3D model: setups, programs and times cannot be worked out from it')
  if (f.hasDrawing && f.unverifiedDimensions) warnings.push(`${plural(f.unverifiedDimensions, 'dimension')} not verified`)
  if (f.hasRouting && !f.routingApproved) warnings.push('Routing not approved')
  if (f.routingNeedsReview) warnings.push('Drawing changed since the routing was made')
  if (!f.materialOk) warnings.push('Material or weights missing on the item')
  if (ops.some(o => o.simulation === 'FAIL')) warnings.push('A program failed simulation')

  const programsReady = noCnc || (ops.length > 0 && ops.every(o => rank[o.state] >= rank.RELEASED || covered(o)))
  const chip: ManufacturingStatus['chip'] = !f.hasModel && !noCnc ? 'NEEDS_MODEL'
    : !f.hasRouting ? 'NEEDS_ROUTING'
      : !programsReady ? 'NEEDS_PROGRAM'
        : f.itemReleased ? 'READY' : 'IN_PREPARATION'
  return { steps, warnings, chip }
}
