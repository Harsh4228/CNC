/**
 * "Not happy with the reading? Tell the AI what to do": the engineer types instructions (and optionally which
 * balloons to read again) and the drawing is read again following them. Every request stays listed with who asked,
 * when and what it found — like a chat — so the next person sees what was tried. A partial re-read replaces only
 * the balloons asked for; manual and Excel rows are never touched.
 */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronUp, MessageSquareText, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { FormField } from '@/components/shared/FormField'
import { AiProgress } from '@/components/shared/AiProgress'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi, runAiJob, type ReadRequest } from '@/lib/api'
import { errorMessage } from '@/lib/platformApi'
import { formatDateTime } from '@/lib/utils'

/** "34, 35, 36, 40" → "34-36, 40" */
const compact = (list: string[]) => {
  const n = list.map(Number).filter(Number.isFinite).sort((a, b) => a - b)
  const out: string[] = []
  for (let i = 0; i < n.length; i++) {
    let j = i
    while (j + 1 < n.length && n[j + 1] === n[j] + 1) j++
    out.push(j > i ? `${n[i]}-${n[j]}` : String(n[i]))
    i = j
  }
  return out.join(', ')
}

export function ReadChatPanel({ revId, missingBalloons, canAsk, onRead }: {
  revId: string
  /** Balloons the drawing has that are not in the table yet */
  missingBalloons: string[]
  canAsk: boolean
  /** After a reading: refresh the table */
  onRead: () => void
}) {
  const qc = useQueryClient()
  const key = ['drawing-read-requests', revId]
  const { data: history = [] } = useQuery({ queryKey: key, queryFn: () => engineeringApi.getReadRequests(revId) })
  const [instructions, setInstructions] = useState('')
  const [balloons, setBalloons] = useState('')
  const [elapsed, setElapsed] = useState(0)
  // Folded to one line until opened: most readings need no second try
  const [open, setOpen] = useState(false)

  const ask = useMutation({
    mutationFn: () => {
      setElapsed(0)
      return runAiJob(() => engineeringApi.extractDrawingDimensions(revId, { instructions: instructions.trim() || null, balloons: balloons.trim() || null }), setElapsed)
    },
    onSuccess: () => {
      setInstructions(''); setBalloons(''); setOpen(false)
      qc.invalidateQueries({ queryKey: key })
      onRead()
      toast({ title: 'Read again', description: 'Check the new rows against the drawing and tick them.' })
    },
    onError: (e) => {
      qc.invalidateQueries({ queryKey: key })
      toast({ title: 'Reading failed', description: errorMessage(e), variant: 'destructive' })
    },
  })

  const missing = compact(missingBalloons)
  const canSend = !!(instructions.trim() || balloons.trim())
  const expanded = open || ask.isPending
  return (
    <section aria-label="Ask the AI to read again" className="rounded-md border bg-card">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
        <MessageSquareText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1">
          <h4 className="text-sm font-semibold">Not happy with the reading?</h4>
          <p className="text-xs text-muted-foreground">
            Tell the AI what it got wrong and it reads the drawing again
            {history.length > 0 && <> · {history.length} earlier request{history.length === 1 ? '' : 's'}</>}
          </p>
        </div>
        <Button type="button" size="sm" variant={expanded ? 'ghost' : 'outline'} aria-expanded={expanded} disabled={ask.isPending}
          onClick={() => setOpen(v => !v)}>
          {expanded ? <><ChevronUp className="mr-1 h-4 w-4" />Close</> : <><ChevronDown className="mr-1 h-4 w-4" />Tell the AI</>}
        </Button>
      </div>

      {missing && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <span>The drawing has balloons that are not in the table yet: <b>{missing}</b></span>
          {canAsk && (
            <button type="button" className="font-medium underline underline-offset-2"
              onClick={() => { setBalloons(missing); setOpen(true) }}>
              Read only these
            </button>
          )}
        </div>
      )}

      {expanded && (
        <div className="space-y-3 border-t px-3 py-3">
          {history.length > 0 && (
            <ol className="max-h-64 space-y-2 overflow-y-auto" aria-label="Earlier requests">
              {history.map((h: ReadRequest) => (
                <li key={h.id} className="space-y-1 text-sm">
                  <div className="ml-auto max-w-[90%] rounded-lg bg-primary/10 px-3 py-2">
                    <p className="text-xs text-muted-foreground">{h.by ?? 'Someone'} · {formatDateTime(h.createdAt)}{h.balloons ? ` · balloons ${h.balloons}` : ' · whole drawing'}</p>
                    {h.instructions && <p className="whitespace-pre-wrap">{h.instructions}</p>}
                  </div>
                  <div className={`max-w-[90%] rounded-lg px-3 py-2 text-xs ${h.status === 'FAILED' ? 'bg-destructive/10 text-destructive' : 'bg-muted/60'}`}>
                    {h.status === 'FAILED'
                      ? <>Reading failed: {h.error}</>
                      : <>Read {h.found ?? 0} balloon{h.found === 1 ? '' : 's'}.{h.stillMissing ? ` Still missing: ${h.stillMissing}.` : ' Nothing missing now.'}</>}
                  </div>
                </li>
              ))}
            </ol>
          )}

          {ask.isPending ? (
            <AiProgress label="Reading the drawing again with your instructions…" elapsedSec={elapsed} />
          ) : canAsk ? (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (canSend) ask.mutate() }}>
              <FormField label="What should the AI do differently?">
                <Textarea rows={3} value={instructions} onChange={e => setInstructions(e.target.value)} maxLength={2000}
                  placeholder="e.g. Balloons 34-53 are in section A-A on the right. All dimensions are in inches." />
              </FormField>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <FormField label="Only these balloons" labelAside={<span className="text-xs text-muted-foreground">Optional</span>} className="sm:w-64">
                  <Input value={balloons} onChange={e => setBalloons(e.target.value)} placeholder="e.g. 34-53, 7" maxLength={300} />
                </FormField>
                <Button type="submit" disabled={!canSend} title={canSend ? undefined : 'Type what to change, or which balloons to read'}>
                  <Send className="mr-1.5 h-4 w-4" />Read again
                </Button>
              </div>
              <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                <li>Leave the balloons empty to read the whole drawing again.</li>
                <li>Rows you added by hand or from Excel are kept. Ticks stay on rows whose values did not change.</li>
              </ul>
            </form>
          ) : (
            <p className="text-xs text-muted-foreground">Someone with engineering rights can ask for a new reading.</p>
          )}
        </div>
      )}
    </section>
  )
}
