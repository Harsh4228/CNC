// Ask in chat (docs/chat-quotes.md, step 3): the shop's questions to the requester and their answers. A question goes
// to the requester's Quotations screen in CellMate and the request waits (NEED_INFO) until they answer.
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { HelpCircle, Loader2, MessageCircle, MessagesSquare, Send } from 'lucide-react'
import { EmptyState } from '@/components/shared/EmptyState'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { CHAT_QUOTE_MESSAGE_MAX, chatQuotesMessagesApi, type ChatQuoteMessage } from '@/lib/api'
import { errorText } from '@/lib/errors'
import { formatDateTime } from '@/lib/utils'
import type { ChatQuoteCardProps } from './cardProps'

const OPEN = ['RECEIVED', 'IN_PROGRESS', 'NEED_INFO', 'QUOTED']
const CLOSED_WORD: Record<string, string> = { WON: 'won', LOST: 'lost', CANCELLED: 'withdrawn' }

function Message({ m, requester }: { m: ChatQuoteMessage; requester: string }) {
  const shop = m.direction === 'SHOP'
  const Icon = shop ? HelpCircle : MessageCircle
  return (
    <li className={shop ? 'ml-6 min-w-0 rounded-md border border-primary/30 bg-primary/5 p-3 sm:ml-10' : 'mr-6 min-w-0 rounded-md border bg-muted p-3 sm:mr-10'}>
      <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <Icon className={shop ? 'h-3.5 w-3.5 shrink-0 text-primary' : 'h-3.5 w-3.5 shrink-0'} aria-hidden="true" />
        <span className="min-w-0 break-words font-medium text-foreground">
          {shop ? `Shop question · ${m.author ?? 'the shop'}` : `${m.author ?? requester} · CellMate`}
        </span>
        <time dateTime={m.createdAt}>{formatDateTime(m.createdAt)}</time>
      </p>
      <p className="mt-1 whitespace-pre-wrap break-words text-sm">{m.body}</p>
    </li>
  )
}

export function MessagesCard({ request: r, canEdit, onChanged }: ChatQuoteCardProps) {
  const qc = useQueryClient()
  const [text, setText] = useState('')
  const listRef = useRef<HTMLOListElement>(null)
  const requester = r.requestedByName ?? r.requestedBy
  const waiting = r.status === 'NEED_INFO'

  const { data: messages, isLoading, error, refetch } = useQuery<ChatQuoteMessage[]>({
    queryKey: ['chat-quote-messages', r.id],
    queryFn: () => chatQuotesMessagesApi.list(r.id),
    // While a question waits, look for the answer now and then (it comes in from CellMate, not from this screen)
    refetchInterval: waiting ? 30_000 : false,
  })

  // A new answer from the requester changes the request's status too: reload the request
  const answers = messages?.filter((m) => m.direction === 'CHAT').length
  const seenAnswers = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (answers === undefined) return
    if (seenAnswers.current !== undefined && answers > seenAnswers.current) onChanged()
    seenAnswers.current = answers
  }, [answers, onChanged])

  // Newest at the bottom, in view
  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages?.length])

  const ask = useMutation({
    mutationFn: (body: string) => chatQuotesMessagesApi.ask(r.id, body),
    onSuccess: (res) => {
      setText('')
      void qc.invalidateQueries({ queryKey: ['chat-quote-messages', r.id] })
      onChanged()
      toast({ title: 'Question sent', description: `It is on its way to ${res.requestedByName ?? res.requestedBy}'s Quotations screen in CellMate.` })
    },
    onError: (e) => toast({ title: 'Question not sent', description: errorText(e), variant: 'destructive' }),
  })

  const open = OPEN.includes(r.status)
  const body = text.trim()
  const blocked = !open
    ? `This request is ${CLOSED_WORD[r.status] ?? r.status.toLowerCase()} — no more questions can be asked.`
    : !r.from?.connected
      ? 'CellMate is not connected, so a question cannot reach the chat. Connect it in Admin → CellMate.'
      : null
  const send = () => {
    if (!blocked && body && !ask.isPending) ask.mutate(body)
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <CardTitle>Questions in chat</CardTitle>
          {waiting && <Badge variant="warning">Waiting for the answer</Badge>}
        </div>
        <CardDescription>Ask {requester} in CellMate when something is missing. The request waits until they answer.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <div className="space-y-3" aria-label="Loading the messages">
            <Skeleton className="ml-10 h-16" />
            <Skeleton className="mr-10 h-12" />
          </div>
        ) : error ? (
          <p className="text-sm text-destructive">
            {errorText(error) ?? 'The messages could not be loaded.'}{' '}
            <Button variant="outline" size="sm" onClick={() => void refetch()}>Try again</Button>
          </p>
        ) : !messages?.length ? (
          <EmptyState
            icon={MessagesSquare}
            title="No questions yet"
            description={canEdit && !blocked ? 'Write a question below and press Ask in chat.' : 'Questions to the requester and their answers show here.'}
            className="py-6"
          />
        ) : (
          <ol ref={listRef} className="max-h-96 space-y-3 overflow-y-auto pr-1" aria-label="Messages">
            {messages.map((m) => <Message key={m.id} m={m} requester={requester} />)}
          </ol>
        )}

        {canEdit && (
          <div className="space-y-2">
            <Label htmlFor={`ask-${r.id}`}>Question for {requester}</Label>
            <Textarea
              id={`ask-${r.id}`}
              value={text}
              maxLength={CHAT_QUOTE_MESSAGE_MAX}
              rows={3}
              disabled={!!blocked || ask.isPending}
              placeholder="e.g. Which surface finish is needed on the Ø25 bore?"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault()
                  send()
                }
              }}
            />
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 break-words text-xs text-muted-foreground">
                {blocked ?? `${text.length.toLocaleString('en-IN')} / ${CHAT_QUOTE_MESSAGE_MAX.toLocaleString('en-IN')} · Ctrl + Enter sends`}
              </p>
              {/* Outline: the page's one filled button is Make quote / Send to chat in the header */}
              <Button variant="outline" onClick={send} disabled={!!blocked || !body || ask.isPending} title={blocked ?? undefined} className="whitespace-nowrap">
                {ask.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}Ask in chat
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
