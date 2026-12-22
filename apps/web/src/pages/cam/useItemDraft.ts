/**
 * Keeps the by-hand work of a part on the server as the programmer goes (one draft per item), so it survives another
 * browser, another PC or the end of the shift. On open the saved draft is put back; after every change it is saved
 * again a moment later. An item with nothing done yet gets no draft just because someone looked at its model.
 * The browser's own copy (useHandState) stays as the fallback when the server cannot be reached.
 */
import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { camApi, type CamDraftState } from '@/lib/api'
import { draftFitsModel, draftIsEmpty } from '@/lib/camDraft'
import type { HandState } from './useHandState'

export type DraftSaveState = 'idle' | 'saving' | 'saved' | 'error'
const SAVE_AFTER_MS = 1500

interface Options {
  itemId: string | undefined
  revId: string
  /** The CAM step on screen: saved with the draft so "Continue" lands there */
  step: string
  hand: HandState
  canSave: boolean
  /** The draft was put back: go to the step it was left on */
  onRestore: (step: string | null) => void
}

export function useItemDraft({ itemId, revId, step, hand, canSave, onRestore }: Options): { state: DraftSaveState; savedAt: Date | null } {
  const qc = useQueryClient()
  const key = ['cam-draft', itemId]
  const { data: draft, isSuccess } = useQuery({ queryKey: key, queryFn: () => camApi.getDraft(itemId!), enabled: !!itemId })
  const restored = useRef(false)
  const lastSent = useRef<string | null>(null)
  const [state, setState] = useState<DraftSaveState>('idle')
  const [savedAt, setSavedAt] = useState<Date | null>(null)

  const signature = JSON.stringify([hand.ops, hand.zero, hand.offset, hand.conventional])

  // Put the saved draft back once (when it belongs to this model)
  useEffect(() => {
    if (!isSuccess || restored.current) return
    restored.current = true
    if (!draft || !draftFitsModel(draft, revId) || draftIsEmpty(draft.state)) return
    const s = draft.state
    hand.change(s.operations)
    if (s.zero) hand.changeZero(s.zero)
    if (s.offset != null) hand.changeOffset(s.offset)
    if (s.conventional != null) hand.changeConventional(s.conventional)
    // What was just put back is already on the server: do not save it again
    lastSent.current = JSON.stringify([s.operations, s.zero ?? {}, s.offset ?? hand.offset, s.conventional ?? hand.conventional])
    setSavedAt(new Date(draft.updatedAt))
    setState('saved')
    onRestore(draft.step)
  }, [isSuccess]) // eslint-disable-line react-hooks/exhaustive-deps

  // Save a moment after the last change
  useEffect(() => {
    if (!itemId || !canSave || !restored.current || signature === lastSent.current) return
    const body: CamDraftState = { operations: hand.ops, zero: hand.zero, offset: hand.offset, conventional: hand.conventional }
    if (draftIsEmpty(body) && !draft) return
    const timer = setTimeout(() => {
      setState('saving')
      camApi.saveDraft(itemId, { mode: 'OPEN', revisionId: revId, step, state: body, notes: draft?.notes ?? null })
        .then(saved => { lastSent.current = signature; qc.setQueryData(key, saved); setSavedAt(new Date(saved.updatedAt)); setState('saved') })
        .catch(() => setState('error'))
    }, SAVE_AFTER_MS)
    return () => clearTimeout(timer)
  }, [signature]) // eslint-disable-line react-hooks/exhaustive-deps

  return { state, savedAt }
}
