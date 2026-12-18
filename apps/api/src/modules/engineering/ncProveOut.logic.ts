// Prove-out record of an NC program version — the pure rules (no database).
// The shop proves a program in five steps. Each step can be recorded many times; the newest entry of a step is its
// result. The proof state shown on screens is read from those results:
//   NOT_YET          nothing passed yet
//   DRY_RUN_DONE     the dry run on the control passed
//   FIRST_PART       the first part measured against the drawing passed
//   FAILED           the newest entry of some step is a FAIL (fix it, then record the step again)
// Proof is only information: releasing a version works as before.

export const PROVE_STEPS = [
  { key: 'READ_THROUGH', label: 'Read-through of the code', what: 'Someone who knows the control reads every block: tools, offsets, speeds, feeds, depths, safe moves.' },
  { key: 'DRY_RUN', label: 'Graphics / dry run on the control', what: 'Run on the machine without the part or with the Z offset raised: look at the control\'s graphics and the real moves.' },
  { key: 'SINGLE_BLOCK', label: 'Single-block first run', what: 'First cut with the part in: single block, rapid and feed override low, hand on feed hold.' },
  { key: 'FIRST_PART', label: 'First part measured against the drawing', what: 'Measure the first part. Write each feature, its drawing size and what you measured.' },
  { key: 'FIRST_OFF', label: 'First-off sign-off', what: 'The person who approves the first-off signs that the part and the process are good.' },
] as const

export type ProveStepKey = (typeof PROVE_STEPS)[number]['key']
export const PROVE_STEP_KEYS = PROVE_STEPS.map(s => s.key) as [ProveStepKey, ...ProveStepKey[]]
export const PROVE_RESULTS = ['PASS', 'FAIL', 'NOTE'] as const
export type ProveResult = (typeof PROVE_RESULTS)[number]

export interface Measurement { feature: string; nominal: string; measured: string; unit?: string | null }

export interface ProveEntryLike {
  id: string; step: string; result: string; note: string | null; measurements: unknown
  doneByName: string | null; doneAt: Date | string; createdAt: Date | string
}

export type ProofCode = 'NOT_YET' | 'DRY_RUN_DONE' | 'FIRST_PART' | 'FAILED'
export interface ProofState { code: ProofCode; label: string; detail: string }

const time = (d: Date | string) => new Date(d).getTime()

/** The newest entry of each step (a NOTE does not replace a PASS / FAIL: it is only a comment). */
export function latestByStep<T extends ProveEntryLike>(entries: T[]): Map<string, T> {
  const sorted = [...entries].sort((a, b) => time(a.doneAt) - time(b.doneAt) || time(a.createdAt) - time(b.createdAt))
  const out = new Map<string, T>()
  for (const e of sorted) if (e.result !== 'NOTE') out.set(e.step, e)
  return out
}

export function proofState(entries: ProveEntryLike[]): ProofState {
  const latest = latestByStep(entries)
  const failed = PROVE_STEPS.find(s => latest.get(s.key)?.result === 'FAIL')
  if (failed) return { code: 'FAILED', label: 'Failed', detail: `${failed.label} failed — fix it and record the step again.` }
  if (latest.get('FIRST_PART')?.result === 'PASS') return { code: 'FIRST_PART', label: 'First part passed', detail: 'The first part was measured against the drawing and passed.' }
  if (latest.get('DRY_RUN')?.result === 'PASS') return { code: 'DRY_RUN_DONE', label: 'Dry run done', detail: 'The dry run on the control passed. The first part is not measured yet.' }
  return { code: 'NOT_YET', label: 'Not yet', detail: 'No prove-out step has passed yet.' }
}

/** Every step with its newest result (null = not done) — for the checklist and the Stepper. */
export function stepRows<T extends ProveEntryLike>(entries: T[]) {
  const latest = latestByStep(entries)
  return PROVE_STEPS.map(s => ({ key: s.key, label: s.label, what: s.what, latest: latest.get(s.key) ?? null }))
}

/** Plain-words check of one measured row: number in tolerance is not judged (no tolerance is stored here), only the gap is shown. */
export function measuredGap(m: Measurement): number | null {
  const n = Number(String(m.nominal).replace(',', '.')), v = Number(String(m.measured).replace(',', '.'))
  if (!Number.isFinite(n) || !Number.isFinite(v)) return null
  return Math.round((v - n) * 10000) / 10000
}
