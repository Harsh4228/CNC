/**
 * Customer queries on one drawing revision: questions sent to the customer (a missing tolerance, 2D vs 3D mismatch)
 * and their answers. While a query is open the routing built for this revision cannot be approved.
 */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MessageSquareText } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { FormField } from '@/components/shared/FormField'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi, type DrawingQuery } from '@/lib/api'
import { errorMessage } from '@/lib/platformApi'
import { usePermissions } from '@/hooks/usePermissions'
import { formatDate } from '@/lib/utils'

export function DrawingQueriesPanel({ revisionId, revision }: { revisionId: string; revision: string }) {
  const qc = useQueryClient()
  const canEdit = usePermissions().can('engineering.edit')
  const key = ['drawing-queries', revisionId]
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: key, queryFn: () => engineeringApi.getDrawingQueries(revisionId) })
  const [question, setQuestion] = useState('')
  const [balloonNo, setBalloonNo] = useState('')
  const [answers, setAnswers] = useState<Record<string, string>>({})

  const done = (list: DrawingQuery[], title: string) => {
    qc.setQueryData(key, list)
    qc.invalidateQueries({ queryKey: ['item-flow-status'] })
    toast({ title })
  }
  const fail = (title: string) => (e: unknown) => toast({ title, description: errorMessage(e), variant: 'destructive' })

  const raise = useMutation({
    mutationFn: () => engineeringApi.raiseDrawingQuery(revisionId, { question: question.trim(), balloonNo: balloonNo.trim() || null }),
    onSuccess: (l) => { setQuestion(''); setBalloonNo(''); done(l, 'Query raised — the routing waits for the answer') },
    onError: fail('Could not raise the query'),
  })
  const answer = useMutation({
    mutationFn: (id: string) => engineeringApi.answerDrawingQuery(id, (answers[id] ?? '').trim()),
    onSuccess: (l, id) => { setAnswers(a => ({ ...a, [id]: '' })); done(l, 'Answer saved, query closed') },
    onError: fail('Could not save the answer'),
  })
  const reopen = useMutation({
    mutationFn: (id: string) => engineeringApi.reopenDrawingQuery(id),
    onSuccess: (l) => done(l, 'Query reopened'),
    onError: fail('Could not reopen the query'),
  })

  const open = (data ?? []).filter(q => q.status === 'OPEN').length
  return (
    <section aria-label={`Customer queries, Rev ${revision}`} className="space-y-3 rounded-md border p-3">
      <div className="flex items-center gap-2">
        <MessageSquareText className="h-4 w-4 text-muted-foreground" />
        <h4 className="text-sm font-semibold">Customer queries · Rev {revision}</h4>
        {open > 0 && <Badge variant="warning" className="text-xs">{open} open — routing approval waits</Badge>}
      </div>

      {isLoading && <p className="text-sm text-muted-foreground">Loading queries…</p>}
      {isError && <p className="text-sm text-destructive">Could not load the queries. <Button variant="link" className="h-auto p-0" onClick={() => refetch()}>Try again</Button></p>}
      {data && !data.length && <p className="text-sm text-muted-foreground">No questions to the customer on this revision. Raise one below when something on the drawing is unclear.</p>}

      {!!data?.length && (
        <ul className="space-y-2">
          {data.map(q => (
            <li key={q.id} className="rounded-md bg-muted/30 p-3 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="min-w-0 flex-1">
                  {q.balloonNo && <span className="mr-1.5 font-mono font-semibold">#{q.balloonNo}</span>}
                  {q.question}
                </p>
                <Badge variant={q.status === 'OPEN' ? 'warning' : 'success'} className="text-xs">{q.status === 'OPEN' ? 'Open' : 'Answered'}</Badge>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">Asked {formatDate(q.raisedAt)}{q.raisedByName ? ` by ${q.raisedByName}` : ''}</p>
              {q.status === 'CLOSED' ? (
                <div className="mt-2 flex flex-wrap items-start justify-between gap-2 border-l-2 border-emerald-300 pl-2">
                  <p className="min-w-0 flex-1"><span className="font-medium">Answer{q.answeredAt ? ` (${formatDate(q.answeredAt)})` : ''}:</span> {q.answer}</p>
                  {canEdit && <Button size="sm" variant="ghost" className="h-7" disabled={reopen.isPending} onClick={() => reopen.mutate(q.id)}>Reopen</Button>}
                </div>
              ) : canEdit && (
                <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end">
                  <FormField label="Customer's answer" className="flex-1">
                    <Input value={answers[q.id] ?? ''} onChange={e => setAnswers(a => ({ ...a, [q.id]: e.target.value }))} />
                  </FormField>
                  <Button size="sm" disabled={!(answers[q.id] ?? '').trim() || answer.isPending} onClick={() => answer.mutate(q.id)}>Save answer</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {canEdit && (
        <div className="grid gap-2 sm:grid-cols-[6rem_1fr_auto] sm:items-end">
          <FormField label="Balloon">
            <Input value={balloonNo} onChange={e => setBalloonNo(e.target.value)} placeholder="12" maxLength={20} />
          </FormField>
          <FormField label="Question to the customer">
            <Textarea rows={1} value={question} onChange={e => setQuestion(e.target.value)} placeholder="Tolerance of Ø42 is missing — is it h7?" maxLength={2000} />
          </FormField>
          <Button variant="outline" disabled={!question.trim() || raise.isPending} onClick={() => raise.mutate()}>{raise.isPending ? 'Raising…' : 'Raise query'}</Button>
        </div>
      )}
    </section>
  )
}
