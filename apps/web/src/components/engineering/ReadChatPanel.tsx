/**
 * "Not happy with the reading? Tell the AI what to do": the engineer types instructions (and optionally which
 * balloons to read again) and the drawing is read again following them. Every request stays listed with who asked,
 * when and what it found — like a chat — so the next person sees what was tried. A partial re-read replaces only
 * the balloons asked for; manual and Excel rows are never touched.
 */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MessageSquareText, Send } from 'lucide-react'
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

  const ask = useMutation({
    mutationFn: () => {
      setElapsed(0)
      return runAiJob(() => engineeringApi.extractDrawingDimensions(revId, { instructions: instructions.trim() || null, balloons: balloons.trim() || null }), setElapsed)
    },
    onSuccess: () => {
      setInstructions(''); setBalloons('')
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
  return (
    <section aria-label="Ask the AI to read again" className="space-y-3 rounded-md border bg-muted/20 p-3">
      <div className="flex items-center gap-2">
        <MessageSquareText className="h-4 w-4 text-muted-foreground" />
        <h4 className="text-sm font-semibold">Not happy with the reading? Tell the AI what to do</h4>
      </div>
      {missing && (
        <p className="rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
          The drawing has balloons that are not in the table yet: <b>{missing}</b>.
          {canAsk && <> <button type="button" className="font-medium underline" onClick={() => setBalloons(missing)}>Read only these</button></>}
        </p>
      )}

      {history.length > 0 && (
        <ol className="max-h-64 space-y-2 overflow-y-auto">
          {history.map((h: ReadRequest) => (
            <li key={h.id} className="space-y-1 text-sm">
              <div className="ml-auto max-w-[90%] rounded-lg bg-primary/10 px-3 py-2">
                <p className="text-xs text-muted-foreground">{h.by ?? 'Someone'} · {formatDateTime(h.createdAt)}{h.balloons ? ` · balloons ${h.balloons}` : ' · whole drawing'}</p>
                {h.instructions && <p className="whitespace-pre-wrap">{h.instructions}</p>}
              </div>
              <div className={`max-w-[90%] rounded-lg px-3 py-2 text-xs ${h.status === 'FAILED' ? 'bg-destructive/10 text-destructive' : 'bg-background'}`}>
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
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (instructions.trim() || balloons.trim()) ask.mutate() }}>
          <FormField label="Your instructions">
            <Textarea rows={2} value={instructions} onChange={e => setInstructions(e.target.value)} maxLength={2000}
              placeholder="e.g. Balloons 34-53 are in SECTION A-A on the right. All dimensions are in inches. Balloon 1 is the runout .003 to datum A." />
          </FormField>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <FormField label="Only these balloons (optional)" hint="Empty = read the whole drawing again" className="sm:w-64">
              <Input value={balloons} onChange={e => setBalloons(e.target.value)} placeholder="34-53, 7" maxLength={300} />
            </FormField>
            <Button type="submit" disabled={!instructions.trim() && !balloons.trim()}>
              <Send className="mr-1.5 h-4 w-4" />Read again
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Rows you added by hand or from Excel are kept. Ticks stay on rows whose values did not change.</p>
        </form>
      ) : (
        <p className="text-xs text-muted-foreground">Someone with engineering rights can ask for a new reading.</p>
      )}
    </section>
  )
}
