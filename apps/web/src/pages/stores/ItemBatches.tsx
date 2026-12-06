// Stores → Stock → an item → Batches (/stores/stock/item/:itemId/batches?batch=<batch id>): every batch of the
// item on the left (running first), the chosen one in full on the right — which incoming lot it was made from
// (owner, their challan, heat no.), its pieces, each operation, outside work, finished goods, dispatches and returns.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/shared/Modal'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { apiMessage } from '@/lib/errors'
import { ExternalLink, Printer, Search, XCircle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { itemRefParts } from '@/components/shared/ItemRefs'
import { Input } from '@/components/ui/input'
import { WoStatusBadge, QtyBar } from '@/components/production/board/boardUi'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { storesApi } from '@/lib/api'
import { cn, formatDate } from '@/lib/utils'

interface Batch {
  woId: string; woNo: string; status: string; qty: number; qtyOk: number; qtyRejected: number; priority: string
  createdAt: string; startDate: string | null; dueDate: string | null; startedAt: string | null; finishedAt: string | null
  soNo: string | null; soId: string | null; customerPoNo: string | null; customerName: string | null
  batchLots: { lotNo: string; qty: number; status: string }[]
  sourceLots: { lotId: string; lotNo: string; ownerType: string; ownerName: string | null; heatNo: string | null; receiptNo: string; challanNo: string; challanDate: string; qty: number; issuedAt: string }[]
  pieces: { total: number; ok: number; open: number; rejectedMaterial: number; rejectedOther: number; returned: number; atVendor: number } | null
  operations: { id: string; seq: number; jcNo: string; name: string; status: string; workType: string; isExternal: boolean; skipped: boolean; ok: number; rejected: number; machines: string | null; vendors: string | null; operators: string | null }[]
  jobWork: { id: string; challanNo: string; date: string; vendor: string; process: string | null; sent: number; received: number; rejected: number; status: string }[]
  fg: { available: number; onHold: number; dispatched: number; returned: number; moved: number } | null
  dispatches: { id: string; dnNo: string; date: string; status: string; vehicleNo: string | null; qty: number; invoiceNo: string | null }[]
  returns: { id: string; returnNo: string; date: string; qty: number; reason: string; lines: { stage: string; qty: number }[] | null; invoiceNo: string | null }[]
}

const RUNNING = ['RELEASED', 'IN_PROGRESS', 'ON_HOLD']
const n = (v: unknown) => Number(v) || 0
const batchNoOf = (b: Batch) => b.batchLots.map((l) => l.lotNo).join(', ') || b.woNo

const TONES = {
  plain: 'border-border bg-muted/40',
  blue: 'border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-100',
  amber: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100',
  green: 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100',
  red: 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-100',
  violet: 'border-violet-300 bg-violet-50 text-violet-900 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-100',
}
function Tile({ label, value, tone, note }: { label: string; value: number; tone: keyof typeof TONES; note?: string }) {
  return (
    <div className={cn('rounded-md border px-3 py-2', TONES[tone])}>
      <p className="text-[11px] font-medium uppercase tracking-wide opacity-80">{label}</p>
      <p className="text-2xl font-bold tabular-nums leading-tight">{value.toLocaleString('en-IN')}</p>
      {note && <p className="text-[11px] opacity-80">{note}</p>}
    </div>
  )
}
function Section({ title, children, empty }: { title: string; children: React.ReactNode; empty?: string | false }) {
  return (
    <section className="rounded-lg border bg-card">
      <h3 className="border-b px-4 py-2 text-sm font-semibold">{title}</h3>
      {empty ? <p className="px-4 py-3 text-sm text-muted-foreground">{empty}</p> : <div className="overflow-x-auto">{children}</div>}
    </section>
  )
}
const th = 'px-3 py-2 text-left text-xs font-medium text-muted-foreground'
const td = 'px-3 py-2 align-top'

const all0 = (d: { batches: Batch[] } | undefined) => d?.batches ?? []

export default function ItemBatches() {
  const { itemId = '' } = useParams<{ itemId: string }>()
  const [params, setParams] = useSearchParams()
  const [text, setText] = useState('')
  const [show, setShow] = useState<'ALL' | 'RUNNING' | 'DONE'>('ALL')
  const { data, isLoading, error } = useQuery({
    queryKey: ['item-lots', 'batches', itemId],
    queryFn: () => storesApi.getItemBatches(itemId) as Promise<{ item: { id: string; code: string; name: string; unit: string | null; customerPartNo: string | null; drawingNo: string | null }; batches: Batch[] }>,
    enabled: !!itemId,
  })
  // Opened from a lot's Batches button: only the batches made from that lot
  const lotId = params.get('lot')
  const lotNo = all0(data).flatMap((b) => b.sourceLots).find((l) => l.lotId === lotId)?.lotNo
  const all = (data?.batches ?? []).filter((b) => !lotId || b.sourceLots.some((l) => l.lotId === lotId))
  const list = useMemo(() => all.filter((b) => {
    if (show === 'RUNNING' && !RUNNING.includes(b.status)) return false
    if (show === 'DONE' && RUNNING.includes(b.status)) return false
    const q = text.trim().toLowerCase()
    if (!q) return true
    return [b.woNo, batchNoOf(b), b.soNo, b.customerName, ...b.sourceLots.flatMap((l) => [l.lotNo, l.challanNo, l.heatNo])].some((v) => v?.toLowerCase().includes(q))
  }), [all, show, text])
  const selectedId = params.get('batch') ?? list[0]?.woId ?? null
  const selected = all.find((b) => b.woId === selectedId) ?? null
  const pick = (id: string) => setParams((p) => { p.set('batch', id); return p }, { replace: true })
  // The batch opened from the stock page is scrolled into view in the list
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => { listRef.current?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [selectedId, data])
  const unit = data?.item.unit ?? 'pcs'

  return (
    <div className="space-y-4">
      <PageHeader
        title={data ? `${data.item.name} — batches` : 'Batches'}
        description={data ? [itemRefParts(data.item).map(([l, v]) => `${l} ${v}`).join(' · '), `${all.length} batch${all.length === 1 ? '' : 'es'}`].filter(Boolean).join(' — ') : undefined}
        breadcrumbs={[{ label: 'Stores' }, { label: 'Stock', href: '/stores/stock' }, { label: data?.item.code ?? 'Item', href: `/stores/stock/item/${itemId}` }, { label: 'Batches' }]}
        backHref={`/stores/stock/item/${itemId}`}
      />
      {isLoading ? <MachineLoader label="Loading batches…" /> : error ? (
        <p className="rounded-lg border border-destructive/40 p-6 text-center text-sm text-destructive">Could not load the batches.</p>
      ) : !all.length ? (
        <p className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">No batch of this item yet. Make a batch from a lot (Make batch) to start one.</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
          {/* All batches */}
          <div className="space-y-2">
            {lotId && (
              <div className="flex items-center justify-between rounded-md border border-primary/40 bg-primary/5 px-2 py-1 text-sm">
                <span>From lot <b className="font-mono">{lotNo ?? '…'}</b> only</span>
                <button type="button" className="text-xs text-primary hover:underline" onClick={() => { const p = new URLSearchParams(params); p.delete('lot'); setParams(p) }}>Show all batches</button>
              </div>
            )}
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Batch, batch, lot, challan, heat no…" className="pl-9" aria-label="Search batches" />
            </div>
            <div className="flex gap-1">
              {(['ALL', 'RUNNING', 'DONE'] as const).map((k) => (
                <button key={k} type="button" onClick={() => setShow(k)}
                  className={cn('rounded-full border px-3 py-1 text-xs font-medium', show === k ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}>
                  {k === 'ALL' ? `All (${all.length})` : k === 'RUNNING' ? `Running (${all.filter((b) => RUNNING.includes(b.status)).length})` : 'Finished / other'}
                </button>
              ))}
            </div>
            <div ref={listRef} className="max-h-[70vh] divide-y overflow-y-auto rounded-lg border bg-card">
              {list.map((b) => (
                <button key={b.woId} type="button" data-selected={b.woId === selectedId} onClick={() => pick(b.woId)}
                  className={cn('w-full px-3 py-2 text-left hover:bg-muted/50', b.woId === selectedId && 'bg-primary/10 ring-1 ring-inset ring-primary')}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-sm font-semibold">{batchNoOf(b)}</span>
                    <WoStatusBadge status={b.status} />
                  </div>
                  <p className="text-xs text-muted-foreground">{b.woNo} · {formatDate(b.createdAt)}{b.sourceLots[0] ? ` · from ${b.sourceLots.map((l) => l.lotNo).join(', ')}` : ''}</p>
                  <div className="mt-1 flex items-center gap-2 text-xs">
                    <span className="font-semibold text-emerald-700">{n(b.qtyOk)} OK</span>
                    {n(b.qtyRejected) > 0 && <span className="font-semibold text-red-600">{n(b.qtyRejected)} rej</span>}
                    <span className="ml-auto text-muted-foreground">of {n(b.qty)}</span>
                  </div>
                  <QtyBar ok={n(b.qtyOk)} rejected={n(b.qtyRejected)} total={n(b.qty)} className="mt-1 h-1.5" />
                </button>
              ))}
              {!list.length && <p className="p-4 text-center text-sm text-muted-foreground">No batch matches.</p>}
            </div>
          </div>

          {/* The chosen batch in full */}
          {selected ? <BatchDetail b={selected} unit={unit} /> : <p className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">Pick a batch.</p>}
        </div>
      )}
    </div>
  )
}

function BatchDetail({ b, unit }: { b: Batch; unit: string }) {
  const p = b.pieces ?? { total: 0, ok: 0, open: 0, rejectedMaterial: 0, rejectedOther: 0, returned: 0, atVendor: 0 }
  const fg = b.fg ?? { available: 0, onHold: 0, dispatched: 0, returned: 0, moved: 0 }
  const ready = Math.max(0, n(p.ok) - n(fg.moved))
  const issued = b.sourceLots.reduce((s, l) => s + n(l.qty), 0)
  return (
    <div className="space-y-4">
      <div className="rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-mono text-xl font-bold">{batchNoOf(b)}</h2>
          <WoStatusBadge status={b.status} className="px-3 py-1 text-sm" />
          <CancelBatchButton b={b} blocked={n(fg.moved) > 0 ? 'Pieces are already in finished goods / dispatched' : undefined} />
          <Link to={`/production/work-orders/${b.woId}`} className="ml-auto inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
            Batch {b.woNo}<ExternalLink className="h-3.5 w-3.5" />
          </Link>
        </div>
        <div className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <p><span className="text-muted-foreground">Customer: </span>{b.customerName ?? '—'}</p>
          <p><span className="text-muted-foreground">Order: </span>{b.soId ? <Link to={`/sales/orders/${b.soId}`} className="text-primary hover:underline">{b.soNo}</Link> : 'No sales order'}{b.customerPoNo ? ` · PO ${b.customerPoNo}` : ''}</p>
          <p><span className="text-muted-foreground">Made: </span>{formatDate(b.createdAt)}{b.startedAt ? ` · started ${formatDate(b.startedAt)}` : ''}{b.finishedAt ? ` · finished ${formatDate(b.finishedAt)}` : ''}</p>
          <p><span className="text-muted-foreground">Due: </span>{b.dueDate ? formatDate(b.dueDate) : '—'}</p>
          {b.batchLots.length > 1 && <p className="sm:col-span-2"><span className="text-muted-foreground">Lots in this batch: </span>{b.batchLots.map((l) => `${l.lotNo} (${l.qty} pcs)`).join(' · ')}</p>}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
        <Tile label="Batch qty" value={n(b.qty)} tone="plain" note={issued ? `${issued} ${unit} issued` : undefined} />
        <Tile label="Made OK" value={n(p.ok)} tone="green" />
        <Tile label="In process" value={n(p.open)} tone="blue" note={p.atVendor ? `${p.atVendor} at vendor` : undefined} />
        <Tile label="Rejected" value={n(p.rejectedMaterial) + n(p.rejectedOther)} tone={n(p.rejectedMaterial) + n(p.rejectedOther) ? 'red' : 'plain'} note={p.rejectedMaterial ? `${p.rejectedMaterial} material · ${p.rejectedOther} machining` : undefined} />
        <Tile label="Ready to move" value={ready} tone={ready ? 'amber' : 'plain'} note="done, not in FG" />
        <Tile label="In finished goods" value={n(fg.available) + n(fg.onHold)} tone={n(fg.available) ? 'green' : 'plain'} note={fg.onHold ? `${fg.onHold} on hold` : undefined} />
        <Tile label="Dispatched" value={n(fg.dispatched)} tone="blue" />
        <Tile label="Returned" value={n(p.returned) + n(fg.returned)} tone={n(p.returned) + n(fg.returned) ? 'violet' : 'plain'} note="to customer" />
      </div>

      <Section title="Made from — incoming lots" empty={!b.sourceLots.length && 'No stock was issued to this batch.'}>
        <table className="w-full text-sm">
          <thead className="bg-muted/40"><tr><th className={th}>Lot</th><th className={th}>Owner</th><th className={th}>Their challan</th><th className={th}>Heat / supplier lot</th><th className={th}>Issued</th><th className={`${th} text-right`}>Qty</th></tr></thead>
          <tbody className="divide-y">
            {b.sourceLots.map((l) => (
              <tr key={l.lotId}>
                <td className={`${td} font-mono font-semibold`}>{l.lotNo}<p className="font-sans text-xs font-normal text-muted-foreground">{l.receiptNo}</p></td>
                <td className={td}>{l.ownerType === 'CUSTOMER' ? l.ownerName ?? 'Customer' : 'Own stock'}</td>
                <td className={td}><span className="font-mono">{l.challanNo}</span><p className="text-xs text-muted-foreground">{formatDate(l.challanDate)}</p></td>
                <td className={`${td} font-mono`}>{l.heatNo ?? '—'}</td>
                <td className={td}>{formatDate(l.issuedAt)}</td>
                <td className={`${td} text-right font-semibold tabular-nums`}>{n(l.qty)} {unit}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="Operations" empty={!b.operations.length && 'Not released yet — operations are made on release.'}>
        <table className="w-full text-sm">
          <thead className="bg-muted/40"><tr><th className={th}>Op</th><th className={th}>Where</th><th className={th}>Who</th><th className={`${th} text-right`}>OK</th><th className={`${th} text-right`}>Rejected</th><th className={th}>Status</th></tr></thead>
          <tbody className="divide-y">
            {b.operations.map((o) => (
              <tr key={o.id} className={cn(o.skipped && 'text-muted-foreground line-through')}>
                <td className={td}><span className="font-semibold">{o.seq}</span> · {o.name}<p className="font-mono text-xs text-muted-foreground no-underline">{o.jcNo}</p></td>
                <td className={td}>{o.vendors ? <span className="text-purple-700">Outside: {o.vendors}</span> : o.machines ?? (o.workType === 'MANUAL' ? 'In-house' : '—')}</td>
                <td className={td}>{o.operators ?? '—'}</td>
                <td className={`${td} text-right font-semibold tabular-nums text-emerald-700`}>{n(o.ok)}</td>
                <td className={`${td} text-right tabular-nums ${n(o.rejected) ? 'font-semibold text-red-600' : ''}`}>{n(o.rejected)}</td>
                <td className={td}>{o.skipped ? 'Skipped' : <StatusBadge status={o.status} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      {b.jobWork.length > 0 && (
        <Section title="Outside work — job-work challans">
          <table className="w-full text-sm">
            <thead className="bg-muted/40"><tr><th className={th}>Challan</th><th className={th}>Vendor · process</th><th className={`${th} text-right`}>Sent</th><th className={`${th} text-right`}>Back OK</th><th className={`${th} text-right`}>Rejected</th><th className={th}>Status</th></tr></thead>
            <tbody className="divide-y">
              {b.jobWork.map((j) => (
                <tr key={j.id}>
                  <td className={td}><Link to={`/production/job-work/${j.id}/print`} className="font-mono text-primary hover:underline">{j.challanNo}</Link><p className="text-xs text-muted-foreground">{formatDate(j.date)}</p></td>
                  <td className={td}>{j.vendor}{j.process ? ` · ${j.process}` : ''}</td>
                  <td className={`${td} text-right tabular-nums`}>{n(j.sent)}</td>
                  <td className={`${td} text-right tabular-nums text-emerald-700`}>{n(j.received)}</td>
                  <td className={`${td} text-right tabular-nums`}>{n(j.rejected)}</td>
                  <td className={td}><StatusBadge status={j.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}

      <Section title="Dispatched" empty={!b.dispatches.length && (n(fg.available) ? `${n(fg.available)} ${unit} are in finished goods, not dispatched yet.` : 'Nothing dispatched yet.')}>
        <table className="w-full text-sm">
          <thead className="bg-muted/40"><tr><th className={th}>Dispatch note</th><th className={th}>Date</th><th className={th}>Vehicle</th><th className={th}>Invoice</th><th className={`${th} text-right`}>Qty</th><th className={th}>Status</th></tr></thead>
          <tbody className="divide-y">
            {b.dispatches.map((d) => (
              <tr key={d.id}>
                <td className={`${td} font-mono font-semibold`}>{d.dnNo}</td>
                <td className={td}>{formatDate(d.date)}</td>
                <td className={td}>{d.vehicleNo ?? '—'}</td>
                <td className={`${td} font-mono`}>{d.invoiceNo ?? <span className="font-sans text-amber-700">Not billed</span>}</td>
                <td className={`${td} text-right font-semibold tabular-nums`}>{n(d.qty)}</td>
                <td className={td}><StatusBadge status={d.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      {b.returns.length > 0 && (
        <Section title="Returned to the customer">
          <ul className="divide-y text-sm">
            {b.returns.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
                <span className="font-mono font-semibold">{r.returnNo}</span>
                <span className="text-muted-foreground">{formatDate(r.date)}</span>
                <span><b>{n(r.qty)}</b> pcs — {(r.lines ?? []).map((l) => `${l.qty} ${l.stage.toLowerCase()}`).join(', ')}</span>
                <span className="text-xs text-muted-foreground">{r.reason}</span>
                <span className="ml-auto flex items-center gap-3">
                  {r.invoiceNo && <span className="text-xs text-emerald-700">Billed on {r.invoiceNo}</span>}
                  <Link to={`/dispatch/return-challans/${r.id}/print`} className="inline-flex items-center gap-1 text-primary hover:underline"><Printer className="h-3.5 w-3.5" />Print</Link>
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  )
}

/** Cancel a batch: cancelled, and what it took goes back to its lots */
function CancelBatchButton({ b, blocked }: { b: Batch; blocked?: string }) {
  const can = usePermissions().can('stores.edit')
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const del = useMutation({
    mutationFn: () => storesApi.deleteBatch(b.woId, reason.trim()),
    onSuccess: (r: { returned?: { lotNo: string; qty: number }[] }) => {
      toast({ title: `Batch ${batchNoOf(b)} cancelled`, description: (r?.returned ?? []).map((l) => `${l.qty} back to ${l.lotNo}`).join(' · ') || 'Nothing was issued to it' })
      setOpen(false); setReason('')
      void qc.invalidateQueries({ queryKey: ['item-lots'] })
    },
    onError: (e: unknown) => toast({ title: 'Could not cancel the batch', description: apiMessage(e), variant: 'destructive' }),
  })
  // Already cancelled with nothing left to give back: no button
  if (!can || (b.status === 'CANCELLED' && !b.sourceLots.length)) return null
  return (
    <>
      <Button type="button" variant="outline" size="sm" className="h-8 text-destructive" disabled={!!blocked} title={blocked} onClick={() => setOpen(true)}>
        <XCircle className="mr-1 h-3.5 w-3.5" />Cancel batch
      </Button>
      <Modal open={open} onOpenChange={setOpen} title={`Cancel batch ${batchNoOf(b)}?`}
        description="The batch is cancelled (tasks stop, machines freed) and every piece it took goes back to the lot it came from."
        footer={<>
          <Button variant="outline" onClick={() => setOpen(false)}>Keep it</Button>
          <Button variant="destructive" disabled={reason.trim().length < 2 || del.isPending} onClick={() => del.mutate()}>{del.isPending ? 'Cancelling…' : 'Cancel batch'}</Button>
        </>}>
        <div className="space-y-3 text-sm">
          <ul className="list-disc pl-5">
            {b.sourceLots.map((l) => <li key={l.lotId}><b>{n(l.qty)}</b> back to lot <span className="font-mono">{l.lotNo}</span></li>)}
            {!b.sourceLots.length && <li>Nothing was issued to it.</li>}
          </ul>
          {n(b.pieces?.ok) > 0 && <p className="rounded border border-amber-300 bg-amber-50 p-2 text-amber-900">{n(b.pieces?.ok)} pieces were already machined OK — they go back to the lot as they are.</p>}
          <label className="block">Reason<Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. customer cancelled, wrong batch" className="mt-1" /></label>
        </div>
      </Modal>
    </>
  )
}
