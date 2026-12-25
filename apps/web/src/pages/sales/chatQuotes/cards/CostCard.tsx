// Step 7: what this quote costs the company — the AI used on it (by step) + the quotation fee, charged once per
// request when its first quotation is sent (revisions free). Billed to the company with the monthly bill.
import { useQuery } from '@tanstack/react-query'
import { IndianRupee } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { StatTile } from '@/components/shared/StatTile'
import { chatQuotesBillingApi, type ChatQuoteCost } from '@/lib/api'
import { errorText } from '@/lib/errors'
import { formatDateTime } from '@/lib/utils'
import type { ChatQuoteCardProps } from './cardProps'

const money = (v: number) => `₹${(Number(v) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const plural = (n: number, one: string) => `${n.toLocaleString('en-IN')} ${one}${n === 1 ? '' : 's'}`

/** What the fee tile says under the amount */
const feeHint = (c: ChatQuoteCost, quoteRevision: number) => {
  if (c.feeCharged) return `Charged when the first quotation was sent${c.feeChargedAt ? `, ${formatDateTime(c.feeChargedAt)}` : ''}. Revisions are free.`
  if (c.feePendingInr > 0) return `${money(c.feePendingInr)} is charged when the quotation is sent. Revisions are free.`
  if (quoteRevision >= 0) return 'No fee: the first quotation went out while quotations were free. Revisions are free.'
  return 'No fee: no quotation was sent.'
}

export function CostCard({ request }: ChatQuoteCardProps) {
  // The request's updatedAt is in the key: after a send, a reading or a routing the cost is read again
  const { data: c, isLoading, error, refetch, isFetching } = useQuery<ChatQuoteCost>({
    queryKey: ['chat-quote', request.id, 'cost', request.updatedAt, request.quoteRevision],
    queryFn: () => chatQuotesBillingApi.cost(request.id),
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><IndianRupee className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />Cost of this quote</CardTitle>
        <CardDescription>Pay as you use: billed to your company with the monthly bill, not to the requester</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {isLoading && (
          <div className="space-y-3" aria-label="Loading the cost">
            <div className="grid gap-3 sm:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-20 w-full" />)}</div>
            <Skeleton className="h-4 w-2/3" />
          </div>
        )}

        {!isLoading && (error || !c) && (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-destructive">The cost could not be loaded: {errorText(error) ?? 'no answer'}.</p>
            <Button variant="outline" size="sm" disabled={isFetching} onClick={() => void refetch()}>Try again</Button>
          </div>
        )}

        {c && (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <StatTile label="AI used" value={money(c.aiInr)} hint={c.aiCalls ? plural(c.aiCalls, 'AI call') : 'No AI used yet'} />
              <StatTile label="Quotation fee" value={money(c.feeInr)} hint={c.feeCharged ? 'Charged' : c.feePendingInr > 0 ? `${money(c.feePendingInr)} when sent` : 'Not charged'} />
              <StatTile label="Total so far" value={money(c.totalInr)} hint="AI + fee charged" className="border-primary" />
            </div>
            <p className="text-xs text-muted-foreground">{feeHint(c, request.quoteRevision)}</p>

            {c.lines.length > 0 ? (
              <div className="min-w-0">
                <p className="mb-1 text-xs font-medium text-muted-foreground">AI used, by step</p>
                <ul className="divide-y rounded-md border">
                  {c.lines.map((l) => (
                    <li key={`${l.kind ?? ''}|${l.task}`} className="flex min-w-0 items-center justify-between gap-3 px-3 py-2">
                      <span className="min-w-0 truncate" title={l.task}>{l.task}</span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">{plural(l.calls, 'call')}</span>
                      <span className="w-24 shrink-0 text-right font-medium tabular-nums">{money(l.inr)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="text-muted-foreground">No AI was used on this quote yet: reading the drawing or planning the routing with AI is billed here as it is used.</p>
            )}

            <p className="text-xs text-muted-foreground">
              AI is billed as used (the same calls are in Admin → AI usage, counted once); the quotation fee once per request.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  )
}
