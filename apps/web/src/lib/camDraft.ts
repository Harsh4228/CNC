// The pure rules of the item's saved draft: what counts as "something worth keeping", whether a saved draft belongs to
// the model on screen, and the one line that describes it. No React, so it is unit-tested.
import type { CamDraft, CamDraftState } from './api'

/** A draft with no operations and no zero has nothing to keep (an empty one is never created just by looking at a model) */
export const draftIsEmpty = (s: CamDraftState): boolean => s.operations.length === 0 && !s.zero?.A && !s.zero?.B

/** A saved draft applies to the model on screen when it was made on it, or before any model was chosen */
export const draftFitsModel = (draft: Pick<CamDraft, 'revisionId'>, revisionId: string): boolean =>
  draft.revisionId == null || draft.revisionId === revisionId

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

/** "3 operations · work zero set · sent to the routing (2)" */
export function describeDraft(d: Pick<CamDraft, 'state' | 'mode' | 'sentToRoutingAt' | 'sentOperationCount'>): string {
  const parts: string[] = []
  parts.push(d.state.operations.length ? plural(d.state.operations.length, 'operation') : d.mode === 'BLANK' ? 'No model yet' : 'No operations yet')
  if (d.state.zero?.A || d.state.zero?.B) parts.push('work zero set')
  if (d.sentToRoutingAt) parts.push(`sent to the routing${d.sentOperationCount ? ` (${plural(d.sentOperationCount, 'step')})` : ''}`)
  return parts.join(' · ')
}
