// One quote request from CellMate (docs/chat-quotes.md): what was asked, the files, the quote part (a Quick Quote —
// not an item) and the quotations sent. Make quote → price it on the Quick Quote screen → Preview → Send to chat.
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Box, Calculator, Download, Eye, FileText, Loader2, Send } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { toast } from '@/components/ui/use-toast'
import { chatQuotesApi, type ChatQuoteDetail as Detail } from '@/lib/api'
import { errorText } from '@/lib/errors'
import { confirmAction } from '@/lib/confirmAction'
import { saveBlob } from '@/lib/shiftReportFormat'
import { usePermissions } from '@/hooks/usePermissions'
import { formatDate, formatDateTime } from '@/lib/utils'
import { qtyText } from './chatQuoteFormat'
import { ReadingCard } from './cards/ReadingCard'
import { RoutingCard } from './cards/RoutingCard'
import { MessagesCard } from './cards/MessagesCard'
import { CostCard } from './cards/CostCard'
import { ConvertCard } from './cards/ConvertCard'

const money = (v: number) => `₹${(Number(v) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`)
const KIND: Record<string, string> = { DRAWING: '2D drawing', MODEL: '3D model', OTHER: 'Other file' }
const OPEN = ['RECEIVED', 'IN_PROGRESS', 'NEED_INFO', 'QUOTED']

/** A failed file download answers JSON inside the blob: read its message */
const blobError = async (e: unknown) => {
  const data = (e as { response?: { data?: unknown } })?.response?.data
  if (data instanceof Blob) {
    try { return (JSON.parse(await data.text()) as { message?: string }).message } catch { /* not JSON */ }
  }
  return errorText(e)
}

/** Opens a PDF in a new tab (the tab is opened on the click, so it is not blocked), else downloads it */
const openPdf = async (load: () => Promise<Blob>, name: string) => {
  const tab = window.open('', '_blank')
  try {
    const blob = await load()
    if (!tab) { saveBlob(blob, name); return }
    const url = URL.createObjectURL(blob)
    tab.location.href = url
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  } catch (e) {
    tab?.close()
    toast({ title: 'Cannot open the PDF', description: await blobError(e), variant: 'destructive' })
  }
}

export default function ChatQuoteDetail() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { can } = usePermissions()
  const canEdit = can('chatquotes.edit')

  const { data: r, isLoading, error, refetch } = useQuery<Detail>({ queryKey: ['chat-quote', id], queryFn: () => chatQuotesApi.getRequest(id), enabled: !!id })

  const make = useMutation({
    mutationFn: () => chatQuotesApi.makeQuote(id),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['chat-quote', id] })
      void qc.invalidateQueries({ queryKey: ['chat-quotes'] })
      navigate(`/sales/quick-quotes/${res.quickQuoteId}`)
    },
    onError: (e) => toast({ title: 'Quote part not made', description: errorText(e), variant: 'destructive' }),
  })
  const send = useMutation({
    mutationFn: () => chatQuotesApi.sendQuote(id),
    onSuccess: (d) => {
      qc.setQueryData(['chat-quote', id], d)
      void qc.invalidateQueries({ queryKey: ['chat-quotes'] })
      toast({ title: `Quotation Rev ${d.quoteRevision} sent`, description: `It is on its way to ${d.requestedByName ?? d.requestedBy}'s chat in CellMate.` })
    },
    onError: (e) => toast({ title: 'Not sent', description: errorText(e), variant: 'destructive' }),
  })

  if (isLoading) return <MachineLoader label="Loading the request…" />
  if (error || !r) {
    return (
      <div className="space-y-4">
        <PageHeader title="Quote request" breadcrumbs={[{ label: 'Sales' }, { label: 'Chat quotes', href: '/sales/chat-quotes' }]} />
        <p className="text-sm text-destructive">{errorText(error) ?? 'Request not found'} <Button variant="outline" size="sm" onClick={() => void refetch()}>Try again</Button></p>
      </div>
    )
  }

  const open = OPEN.includes(r.status)
  const nextRev = r.quoteRevision + 1
  /** After a card's action: this request and the list */
  const reload = () => {
    void qc.invalidateQueries({ queryKey: ['chat-quote', id] })
    void qc.invalidateQueries({ queryKey: ['chat-quotes'] })
  }
  const askSend = async () => {
    const who = r.requestedByName ?? r.requestedBy
    const text = r.quoteRevision >= 0
      ? `Send Rev ${nextRev} to ${who}'s chat? It replaces Rev ${r.quoteRevision} as the current quotation.`
      : `Send the quotation to ${who}'s chat in CellMate?`
    if (await confirmAction(text)) send.mutate()
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={r.requestNo}
        description={`${r.partName} for ${r.customerName}`}
        breadcrumbs={[{ label: 'Sales' }, { label: 'Chat quotes', href: '/sales/chat-quotes' }, { label: r.requestNo }]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={r.status} />
            {canEdit && open && !r.quote && (
              <Button onClick={() => make.mutate()} disabled={make.isPending}>
                {make.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Calculator className="mr-2 h-4 w-4" />}Make quote
              </Button>
            )}
            {r.quote && open && (
              <Button variant="outline" onClick={() => void openPdf(() => chatQuotesApi.previewPdf(id), `Preview-${r.requestNo}.pdf`)}>
                <Eye className="mr-2 h-4 w-4" />Preview PDF
              </Button>
            )}
            {canEdit && r.quote && open && (
              <Button onClick={() => void askSend()} disabled={send.isPending || !r.from?.connected}>
                {send.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                {r.quoteRevision >= 0 ? `Send Rev ${nextRev} to chat` : 'Send to chat'}
              </Button>
            )}
          </div>
        }
      />

      {r.from && !r.from.connected && open && (
        <p className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          <AlertTriangle className="h-4 w-4 shrink-0" />CellMate is not connected any more, so nothing can be sent to the chat. Connect again in Admin → CellMate.
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>What was asked</CardTitle>
            <CardDescription>
              From {r.requestedByName ?? r.requestedBy}{r.from?.companyName ? ` (${r.from.companyName})` : ''} on {formatDateTime(r.createdAt)}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid gap-4 text-sm sm:grid-cols-3">
              <div><dt className="text-muted-foreground">Customer</dt><dd className="font-medium">{r.customerName}</dd></div>
              <div><dt className="text-muted-foreground">Part</dt><dd className="font-medium">{r.partName}{r.partNo ? <span className="ml-1 font-mono text-xs text-muted-foreground">{r.partNo}</span> : null}</dd></div>
              <div><dt className="text-muted-foreground">Material</dt><dd className="font-medium">{r.material || '-'}</dd></div>
              <div>
                <dt className="text-muted-foreground">Quote type</dt>
                <dd className="font-medium">{r.supply === 'JOB_WORK' ? 'Job work — customer sends the material' : 'With material — we supply it'}</dd>
              </div>
              <div><dt className="text-muted-foreground">Quantities</dt><dd className="text-lg font-semibold tabular-nums">{qtyText(r.quantities)}</dd></div>
              <div><dt className="text-muted-foreground">Needed by</dt><dd className="font-medium">{r.neededBy ? formatDate(r.neededBy) : '-'}</dd></div>
            </dl>
            {r.notes && <div className="rounded-md bg-muted p-3 text-sm"><p className="mb-1 text-xs font-medium text-muted-foreground">Notes from the requester</p><p className="whitespace-pre-wrap">{r.notes}</p></div>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Files</CardTitle>
            <CardDescription>Sent straight from the requester's device</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {!r.files.length && !r.waitingFiles.length && <p className="text-sm text-muted-foreground">No file was attached.</p>}
            {r.files.map((f) => (
              <div key={f.id} className="flex items-center justify-between gap-2 rounded-md border p-2 text-sm">
                <div className="flex min-w-0 items-center gap-2">
                  {f.kind === 'MODEL' ? <Box className="h-4 w-4 shrink-0 text-primary" /> : <FileText className="h-4 w-4 shrink-0 text-primary" />}
                  <div className="min-w-0"><p className="truncate font-medium">{f.fileName}</p><p className="text-xs text-muted-foreground">{KIND[f.kind] ?? f.kind} · {size(f.sizeBytes)}</p></div>
                </div>
                <Button variant="ghost" size="icon" aria-label={`Download ${f.fileName}`}
                  onClick={() => void chatQuotesApi.file(id, f.id).then((b) => saveBlob(b, f.fileName)).catch(async (e) => toast({ title: 'Cannot download', description: await blobError(e), variant: 'destructive' }))}>
                  <Download className="h-4 w-4" />
                </Button>
              </div>
            ))}
            {r.waitingFiles.map((f) => (
              <div key={f.id} className="flex items-center gap-2 rounded-md border border-dashed p-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 shrink-0" /><span className="truncate">{f.fileName}</span><span className="ml-auto shrink-0 text-xs">not arrived yet</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* Steps 3–8, one card each (cards/) */}
      <ReadingCard request={r} canEdit={canEdit} onChanged={reload} />
      <RoutingCard request={r} canEdit={canEdit} onChanged={reload} />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Quote part</CardTitle>
            <CardDescription>A Quick Quote kept apart from the item master. Price it there: steps, machines, material, charges.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {!r.quote ? (
              <p className="text-muted-foreground">{open ? 'Not made yet. Press Make quote: it is filled from this request and opens for pricing.' : 'No quote part was made.'}</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link to={`/sales/quick-quotes/${r.quote.id}`} className="font-mono font-semibold text-primary hover:underline">{r.quote.quoteNo}</Link>
                  <span className="text-muted-foreground">{r.quote.steps} step{r.quote.steps === 1 ? '' : 's'}</span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-md bg-muted p-3"><p className="text-xs text-muted-foreground">Price / piece</p><p className="text-xl font-semibold tabular-nums">{money(r.quote.price)}</p></div>
                  <div className="rounded-md bg-muted p-3"><p className="text-xs text-muted-foreground">Total for {r.quote.qty} pcs (with GST)</p><p className="text-xl font-semibold tabular-nums">{money(r.quote.grandTotal)}</p></div>
                </div>
                {r.quote.price <= 0 && <p className="text-destructive">No price yet: open the quote part and add its steps or costs.</p>}
                {r.quote.warnings.map((w) => <p key={w} className="flex items-start gap-1 text-xs text-destructive"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{w}</p>)}
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Quotations sent</CardTitle>
            <CardDescription>Each one went to the requester's chat as a PDF</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {!r.revisions.length && <p className="text-muted-foreground">None yet.</p>}
            {[...r.revisions].reverse().map((v) => (
              <div key={v.revision} className="flex items-center justify-between gap-2 rounded-md border p-2">
                <div>
                  <p className="font-medium">Rev {v.revision}{v.revision === r.quoteRevision ? <span className="ml-2 text-xs text-primary">current</span> : null}</p>
                  <p className="text-xs text-muted-foreground">{formatDateTime(v.sentAt)} · {v.breaks.map((b) => `${b.qty.toLocaleString('en-IN')} pcs ${money(b.price)}`).join(', ')}</p>
                </div>
                <Button variant="ghost" size="icon" aria-label={`Open Rev ${v.revision}`} onClick={() => void openPdf(() => chatQuotesApi.quotePdf(id, v.revision), `Quotation-${r.requestNo}-R${v.revision}.pdf`)}>
                  <FileText className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <MessagesCard request={r} canEdit={canEdit} onChanged={reload} />
        <CostCard request={r} canEdit={canEdit} onChanged={reload} />
      </div>
      <ConvertCard request={r} canEdit={canEdit} onChanged={reload} />
    </div>
  )
}
