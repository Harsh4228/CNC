/**
 * The programmer's draft of the part, at the top of the item's Manufacturing workspace: what is done so far, a place for
 * notes ("side B still to do"), Continue and Discard. The by-hand work itself is saved by the CAM workspace as the person
 * works (pages/cam/useItemDraft.ts); this bar only shows it, starts one, and throws it away. Nothing here changes the
 * item, its routing or its programs.
 */
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { NotebookPen } from 'lucide-react'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { camApi } from '@/lib/api'
import { describeDraft } from '@/lib/camDraft'
import { apiMessage } from '@/lib/errors'
import { formatDateTime } from '@/lib/utils'
import type { MakeStep } from '@/lib/itemWorkspace'

interface Props {
  itemId: string
  itemCode: string
  revisionId: string | null
  hasModel: boolean
  /** May save and discard drafts (cam.use) */
  canEdit: boolean
  onContinue: (step: MakeStep) => void
}

export function ItemDraftBar({ itemId, itemCode, revisionId, hasModel, canEdit, onContinue }: Props) {
  const qc = useQueryClient()
  const key = ['cam-draft', itemId]
  const { data: draft, isLoading, isError, refetch } = useQuery({ queryKey: key, queryFn: () => camApi.getDraft(itemId) })
  const [notes, setNotes] = useState('')
  const [discarding, setDiscarding] = useState(false)
  useEffect(() => { setNotes(draft?.notes ?? '') }, [draft?.id, draft?.notes])

  const save = useMutation({
    mutationFn: (body: Parameters<typeof camApi.saveDraft>[1]) => camApi.saveDraft(itemId, body),
    onSuccess: saved => { qc.setQueryData(key, saved) },
    onError: e => toast({ title: 'Could not save the draft', description: apiMessage(e), variant: 'destructive' }),
  })
  const discard = useMutation({
    mutationFn: () => camApi.clearDraft(itemId),
    onSuccess: () => { qc.setQueryData(key, null); setDiscarding(false); toast({ title: 'Draft discarded' }) },
    onError: e => toast({ title: 'Could not discard the draft', description: apiMessage(e), variant: 'destructive' }),
  })

  if (isLoading) return null
  if (isError) {
    return <p className="text-sm text-muted-foreground">Could not load the draft. <button type="button" className="underline" onClick={() => { void refetch() }}>Try again</button></p>
  }
  // Nobody without the CAM permission needs the strip when there is nothing to carry on
  if (!draft && !canEdit) return null

  const start = () => save.mutate({ mode: hasModel ? 'OPEN' : 'BLANK', revisionId, step: null, state: { operations: [] }, notes: null })
  const saveNotes = () => {
    if (!draft || (draft.notes ?? '') === notes.trim()) return
    save.mutate({ mode: draft.mode, revisionId: draft.revisionId, step: draft.step, state: draft.state, notes: notes.trim() || null })
  }

  return (
    <section aria-label="Draft" className="rounded-lg border bg-card p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <NotebookPen className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0">
            <p className="text-sm font-medium">{draft ? 'Draft of this part' : 'No draft yet'}</p>
            <p className="text-xs text-muted-foreground">
              {draft
                ? `${describeDraft(draft)} · saved ${formatDateTime(draft.updatedAt)}`
                : hasModel
                  ? 'Press Start a draft: the work you do on the model is then kept on this part, so you or a colleague can carry on later.'
                  : 'Press Start a draft to keep notes on this part now. Add its 3D model when you have it and the draft carries on from there.'}
            </p>
          </div>
        </div>
        {canEdit && (
          <div className="flex shrink-0 gap-2">
            {draft ? (
              <>
                <Button size="sm" onClick={() => onContinue(draft.mode === 'BLANK' || !hasModel ? 'model' : 'programs')}>Continue</Button>
                <Button size="sm" variant="outline" onClick={() => setDiscarding(true)}>Discard</Button>
              </>
            ) : (
              <Button size="sm" onClick={start} disabled={save.isPending}>{save.isPending ? 'Starting…' : 'Start a draft'}</Button>
            )}
          </div>
        )}
      </div>
      {draft && (
        <div className="mt-3">
          <label htmlFor="draft-notes" className="mb-1 block text-xs font-medium text-muted-foreground">Notes</label>
          <Textarea id="draft-notes" rows={2} maxLength={2000} value={notes} disabled={!canEdit} placeholder="Where you stopped, what is still to do…"
            onChange={e => setNotes(e.target.value)} onBlur={saveNotes} />
        </div>
      )}
      <ConfirmDialog open={discarding} onOpenChange={setDiscarding} title="Discard this draft?" confirmLabel="Discard draft" isLoading={discard.isPending}
        description={`The saved work and the notes of ${itemCode} are deleted${draft?.state.operations.length ? `, including ${draft.state.operations.length} operation${draft.state.operations.length === 1 ? '' : 's'} not yet sent to the routing` : ''}.\nRouting steps and programs already made are not touched.`}
        onConfirm={() => discard.mutate()} />
    </section>
  )
}
