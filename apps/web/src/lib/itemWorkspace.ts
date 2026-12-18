// The pure rules behind the item's Manufacturing workspace: the eight steps, which one is open (kept in the URL as
// ?step=), which operation the machining steps work on (?op=), which panel a step shows, and which stage of the NC
// workflow each machining step shows. No React here, so it is easy to test.

export const MAKE_STEPS = ['model', 'drawing', 'routing', 'setups', 'programs', 'simulation', 'proveout', 'release'] as const
export type MakeStep = (typeof MAKE_STEPS)[number]

/** Short names for the navigator: every one fits its cell (the full label is the tooltip) */
export const SHORT_LABEL: Record<MakeStep, string> = {
  model: '3D model', drawing: 'Drawing', routing: 'Process', setups: 'Setups', programs: 'Programs',
  simulation: 'Simulate', proveout: 'Prove-out', release: 'Release',
}

/** Which panel renders in the workspace for each step */
export type MakePanel = 'model' | 'drawing' | 'routing' | 'ncStage' | 'programs' | 'release'
export const PANEL_OF: Record<MakeStep, MakePanel> = {
  model: 'model', drawing: 'drawing', routing: 'routing',
  setups: 'ncStage', simulation: 'ncStage', proveout: 'ncStage',
  programs: 'programs', release: 'release',
}

/** Steps 4 to 7 work on one operation: the operation list is their navigator */
export const OP_STEPS: readonly MakeStep[] = ['setups', 'programs', 'simulation', 'proveout']
export const needsOperation = (step: MakeStep) => OP_STEPS.includes(step)

/** The stage of the NC version workflow (tabs of NcVersionWorkflow) each machining step shows */
export const NC_TABS: Partial<Record<MakeStep, readonly string[]>> = {
  setups: ['plan'],
  programs: ['gcode'],
  simulation: ['simulate', 'simulation'],
  proveout: ['sheets'],
}

export const isMakeStep = (v: string | null | undefined): v is MakeStep => !!v && (MAKE_STEPS as readonly string[]).includes(v)

interface StepLike { key: string; status: string }

/** The open step: the one in the URL, else the first step still to do, else the first step */
export function pickStep(raw: string | null, steps: readonly StepLike[]): MakeStep {
  if (isMakeStep(raw)) return raw
  const todo = steps.find(s => s.status === 'active' || s.status === 'missing')?.key
  return isMakeStep(todo) ? todo : 'model'
}

/** The chosen operation: the one in the URL when it exists, else the first one that still needs work, else the first */
export function pickOp<T extends { id: string; instructionReleased?: boolean; state?: string }>(raw: string | null, ops: readonly T[]): T | null {
  if (!ops.length) return null
  return ops.find(o => o.id === raw)
    ?? ops.find(o => !o.instructionReleased && o.state !== 'RELEASED')
    ?? ops[0]
}

/** New query string with the step (and operation) set; other parameters (tab=make) stay */
export function withStep(params: URLSearchParams, step: MakeStep, opId?: string | null): URLSearchParams {
  const next = new URLSearchParams(params)
  next.set('step', step)
  if (needsOperation(step) && opId) next.set('op', opId); else if (!needsOperation(step)) next.delete('op')
  return next
}
export function withOp(params: URLSearchParams, opId: string): URLSearchParams {
  const next = new URLSearchParams(params)
  next.set('op', opId)
  return next
}

/**
 * Does the Manufacturing workspace hold (or may be about to hold) the editor of this step inline? The item page then
 * leaves out its own hidden copy of the same editor, so one editor is never mounted twice. No ?step= yet counts as
 * "maybe" because the workspace is still choosing its first step.
 */
export const showsInline = (tab: string, rawStep: string | null, step: MakeStep) => tab === 'make' && (rawStep === null || rawStep === step)
