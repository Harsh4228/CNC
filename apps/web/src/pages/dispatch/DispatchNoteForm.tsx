import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/shared/Modal'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { dispatchApi, salesApi, storesApi } from '@/lib/api'
import { formatQty } from '@/lib/utils'
import type { FinishedGood } from '@/types'

type OrderRow = { id: string; soNo: string; status: string; customer?: { name?: string } | null; customerName?: string | null; itemCount?: number; totalQty?: number; dispatchedQty?: number }
type OrderLine = { id: string; itemId: string; qty: string | number; qtyDispatched?: string | number; item?: { code?: string; name?: string; unit?: string } | null }
type DraftNote = { id: string; dnNo: string; status: string; totalQty: string | number | null; createdAt: string }
/** A batch of the item from the Batches page data: how many are done but not in finished goods, still in process */
type BatchInfo = { woId: string; woNo: string; status: string; batchLots: { lotNo: string }[]; pieces: { ok: number; open: number } | null; fg: { moved: number } | null }

const pendingOf = (l: OrderLine) => Math.max(Number(l.qty) - Number(l.qtyDispatched ?? 0), 0)
const orderPending = (o: OrderRow) => Math.max(Number(o.totalQty ?? 0) - Number(o.dispatchedQty ?? 0), 0)
const today = () => new Date().toISOString().slice(0, 10)

const TONE = {
  plain: 'border-border bg-muted/40',
  blue: 'border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-100',
  amber: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100',
  green: 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100',
  red: 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-100',
}
function Tile({ label, value, unit, tone }: { label: string; value: number; unit: string; tone: keyof typeof TONE }) {
  return (
    <div className={`rounded-md border px-3 py-2 ${TONE[tone]}`}>
      <p className="text-[11px] font-medium uppercase tracking-wide opacity-80">{label}</p>
      <p className="text-2xl font-bold tabular-nums leading-tight">{value.toLocaleString('en-IN')} <span className="text-xs font-medium">{unit}</span></p>
    </div>
  )
}

/**
 * New dispatch note (/dispatch/notes/new): pick the order (each shows how many are still pending), see every line of
 * it — ordered, dispatched, pending, in finished goods — and how many go from which finished goods batch. A line
 * that cannot go says why: fully dispatched, finished pieces not moved to finished goods yet (which batch), or still
 * in production. A draft note already holding pieces of the order is pointed out.
 */
export default function DispatchNoteForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [soId, setSoId] = useState('')
  const [header, setHeader] = useState({ dispatchDate: today(), vehicleNo: '', transporter: '', transporterId: '', distanceKm: '', lrNo: '', ewayBillNo: '', notes: '' })
  /** order line id : finished goods row id → quantity typed */
  const [qtys, setQtys] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [jwOpen, setJwOpen] = useState(false)

  const { data: orders } = useQuery({
    queryKey: ['dispatch-orders'],
    queryFn: () => salesApi.getOrders({ pageSize: 200 }),
    // Open orders, the ones with pieces still to send first
    select: (d: { items?: OrderRow[] }) => (d?.items ?? []).filter((o) => ['OPEN', 'IN_PROGRESS'].includes(o.status))
      .sort((a, b) => Number(orderPending(b) > 0) - Number(orderPending(a) > 0)),
  })
  const { data: order, isLoading: orderLoading } = useQuery({
    queryKey: ['dispatch-order', soId],
    enabled: !!soId,
    queryFn: () => salesApi.getOrder(soId) as Promise<{ id: string; items?: OrderLine[] }>,
  })
  const allLines = order?.items ?? []
  const lines = allLines.filter((l) => pendingOf(l) > 0)
  const itemIds = [...new Set(allLines.map((l) => l.itemId))]
  const { data: goods, isLoading: goodsLoading } = useQuery({
    queryKey: ['dispatch-goods', soId],
    enabled: itemIds.length > 0,
    queryFn: () => Promise.all(itemIds.map((itemId) => dispatchApi.getFinishedGoods({ itemId }))),
    select: (pages: unknown[]) => pages.flatMap((p) => (Array.isArray(p) ? p : (p as { items?: FinishedGood[] })?.items ?? []) as FinishedGood[]),
  })
  // Notes of this order: drafts not dispatched yet, and what already went
  const { data: notes } = useQuery({
    queryKey: ['dispatch-notes', 'of-order', soId],
    enabled: !!soId,
    queryFn: () => dispatchApi.getDispatchNotes({ soId, pageSize: 50 }),
    select: (d: { items?: DraftNote[] }) => d?.items ?? [],
  })
  const drafts = (notes ?? []).filter((n) => n.status === 'DRAFT')
  // Where the pieces are when nothing is in finished goods: the item's batches (done, not moved / in production)
  const { data: batches } = useQuery({
    queryKey: ['dispatch-batches', soId],
    enabled: lines.length > 0,
    queryFn: () => Promise.all([...new Set(lines.map((l) => l.itemId))].map(async (itemId) => ({ itemId, list: ((await storesApi.getItemBatches(itemId)) as { batches: BatchInfo[] }).batches }))),
  })

  const rowsFor = (line: OrderLine) => (goods ?? []).filter((g) => g.itemId === line.itemId)
  const lineTotal = (line: OrderLine) => rowsFor(line).reduce((sum, g) => sum + (Number(qtys[`${line.id}:${g.id}`]) || 0), 0)
  const noteTotal = lines.reduce((s, l) => s + lineTotal(l), 0)

  const create = useMutation({
    mutationFn: () => {
      const items = lines.flatMap((line) => rowsFor(line).flatMap((g) => {
        const qty = Number(qtys[`${line.id}:${g.id}`]) || 0
        return qty > 0 ? [{ soItemId: line.id, finishedGoodsId: g.id, qty }] : []
      }))
      if (!items.length) throw new Error('Enter how many pieces to dispatch')
      const over = lines.find((l) => lineTotal(l) > pendingOf(l))
      if (over) throw new Error(`${over.item?.code ?? 'A line'}: only ${pendingOf(over)} are still pending on this order`)
      return dispatchApi.createDispatchNote({ soId, ...header, items })
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['dispatch-notes'] }); toast({ title: 'Dispatch note created', description: 'Press Dispatch on it when the goods leave.' }); navigate('/dispatch/notes') },
    onError: (e: Error & { response?: { data?: { message?: string } } }) => setError(e?.response?.data?.message ?? e.message),
  })

  const set = (key: keyof typeof header) => (e: React.ChangeEvent<HTMLInputElement>) => setHeader((h) => ({ ...h, [key]: e.target.value }))
  const fill = (line: OrderLine) => {
    // Fill the pending quantity from the batches in order
    let left = pendingOf(line)
    const next: Record<string, string> = {}
    for (const g of rowsFor(line)) {
      const take = Math.min(left, Number(g.qty))
      next[`${line.id}:${g.id}`] = take > 0 ? String(take) : ''
      left -= take
    }
    setQtys((q) => ({ ...q, ...next }))
  }

  return (
    <FormPage
      title="New Dispatch Note"
      breadcrumbs={[{ label: 'Dispatch' }, { label: 'Dispatch Notes', href: '/dispatch/notes' }, { label: 'New' }]}
      backTo="/dispatch/notes"
      onSubmit={(e) => { e.preventDefault(); setError(null); create.mutate() }}
      saving={create.isPending}
      submitLabel={noteTotal ? `Create (${noteTotal} pcs)` : 'Create'}
    >
      <div className="space-y-5">
        <div className="space-y-2">
          <FormField label="Sales Order" required hint="Open orders; the number after the name is how many pieces are still to send">
            <Select value={soId || undefined} onValueChange={(v) => { setSoId(v); setQtys({}); setError(null) }}>
              <SelectTrigger aria-label="Sales Order"><SelectValue placeholder="Pick the order" /></SelectTrigger>
              <SelectContent>
                {(orders ?? []).map((o) => {
                  const pend = orderPending(o)
                  return (
                    <SelectItem key={o.id} value={o.id}>
                      {o.soNo} · {o.customer?.name ?? o.customerName ?? ''} — {!o.itemCount ? 'no items' : pend ? `${pend} pending` : 'all dispatched'}
                    </SelectItem>
                  )
                })}
              </SelectContent>
            </Select>
          </FormField>
          <p className="text-sm text-muted-foreground">
            Job work with no order in the software?{' '}
            <button type="button" className="font-medium text-primary underline" onClick={() => setJwOpen(true)}>Make the order from the customer's finished goods</button>
          </p>
        </div>

        {/* What goes: every line of the order */}
        {soId && (orderLoading || goodsLoading) && <MachineLoader label="Loading the order..." size="sm" />}
        {soId && !orderLoading && (<>
          {drafts.length > 0 && (
            <p className={`rounded-md border px-3 py-2 text-sm ${TONE.amber}`}>
              <b>{drafts.map((d) => `${d.dnNo} (${Number(d.totalQty ?? 0)} pcs)`).join(', ')}</b> {drafts.length === 1 ? 'is a draft' : 'are drafts'} of this order, not dispatched yet.
              {' '}If those goods are the ones leaving, open it in <Link to="/dispatch/notes" className="font-semibold underline">Dispatch Notes</Link> and press <b>Dispatch</b> instead of making another note.
            </p>
          )}
          {allLines.length === 0 ? (
            <div className={`rounded-lg border p-4 text-sm ${TONE.amber}`}>
              This order has no items. <Link to={`/sales/orders/${soId}`} className="font-semibold underline">Open the sales order</Link> and add the items and quantities first.
            </div>
          ) : lines.length === 0 ? (
            <div className={`rounded-lg border p-4 text-sm ${TONE.green}`}>
              <p className="font-semibold">Everything on this order has already been dispatched — nothing is left to send.</p>
              {(notes ?? []).filter((n) => n.status !== 'DRAFT').length > 0 && (
                <p className="mt-1">Sent on: {(notes ?? []).filter((n) => n.status !== 'DRAFT').map((n) => `${n.dnNo} (${Number(n.totalQty ?? 0)} pcs)`).join(', ')}.</p>
              )}
              <p className="mt-1">Sending more? Raise the quantity on the <Link to={`/sales/orders/${soId}`} className="font-semibold underline">sales order</Link> (or make a new order). If the order is finished, close it there so it leaves this list.</p>
            </div>
          ) : null}

          {allLines.map((line) => {
            const rows = rowsFor(line)
            const unit = line.item?.unit ?? 'pcs'
            const pending = pendingOf(line)
            const inFg = rows.reduce((s, g) => s + Number(g.qty), 0)
            const total = lineTotal(line)
            const over = total > pending
            const itemBatches = batches?.find((b) => b.itemId === line.itemId)?.list ?? []
            const readyBatches = itemBatches.map((b) => ({ ...b, ready: Math.max(0, Number(b.pieces?.ok ?? 0) - Number(b.fg?.moved ?? 0)), open: Number(b.pieces?.open ?? 0) }))
            const notMoved = readyBatches.filter((b) => b.ready > 0)
            const inProcess = readyBatches.filter((b) => b.open > 0)
            return (
              <section key={line.id} className="rounded-lg border">
                <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
                  <p className="text-sm font-semibold"><span className="font-mono">{line.item?.code}</span> {line.item?.name}</p>
                  {pending > 0 && rows.length > 0 && <Button type="button" size="sm" variant="outline" onClick={() => fill(line)}>Fill pending ({Math.min(pending, inFg)})</Button>}
                </header>
                <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-5">
                  <Tile label="Ordered" value={Number(line.qty)} unit={unit} tone="plain" />
                  <Tile label="Dispatched" value={Number(line.qtyDispatched ?? 0)} unit={unit} tone="blue" />
                  <Tile label="Pending" value={pending} unit={unit} tone={pending ? 'amber' : 'green'} />
                  <Tile label="In finished goods" value={inFg} unit={unit} tone={inFg ? 'green' : 'plain'} />
                  <Tile label="This note" value={total} unit={unit} tone={over ? 'red' : total ? 'green' : 'plain'} />
                </div>
                {over && <p className="px-4 pb-2 text-sm font-semibold text-destructive">More than the {pending} pending on this order.</p>}
                {pending === 0 ? (
                  <p className="border-t px-4 py-2 text-sm text-emerald-700">Fully dispatched.</p>
                ) : rows.length > 0 ? (
                  <ul className="divide-y border-t">
                    {rows.map((g) => (
                      <li key={g.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2 text-sm">
                        <span>
                          <span className="text-xs text-muted-foreground">Batch </span><span className="font-mono font-semibold">{g.lotNo ?? '—'}</span>
                          <span className="ml-2 text-muted-foreground"><b className="text-foreground">{formatQty(g.qty, unit)}</b> in finished goods{g.storageLocation ? ` · ${g.storageLocation}` : ''}</span>
                        </span>
                        <Input type="number" min="0" max={Number(g.qty)} step="1" placeholder="0"
                          aria-label={`Quantity from ${g.lotNo ?? 'lot'} for ${line.item?.code ?? 'line'}`} className="h-9 w-28"
                          value={qtys[`${line.id}:${g.id}`] ?? ''} onChange={(e) => setQtys((q) => ({ ...q, [`${line.id}:${g.id}`]: e.target.value }))} />
                      </li>
                    ))}
                  </ul>
                ) : !goodsLoading && (
                  <div className={`m-3 mt-0 rounded-md border p-3 text-sm ${TONE.amber}`}>
                    <p className="font-semibold">Nothing of this item is in finished goods, so nothing can go yet.</p>
                    {notMoved.length > 0 && (
                      <ul className="mt-1 space-y-0.5">
                        {notMoved.map((b) => (
                          <li key={b.woId}>Batch <b className="font-mono">{b.batchLots.map((l) => l.lotNo).join(', ') || b.woNo}</b>: <b>{b.ready}</b> done, not moved —{' '}
                            <Link to={`/stores/stock/item/${line.itemId}/batches?batch=${b.woId}`} className="font-semibold underline">open the batch</Link> or the <Link to={`/production/work-orders/${b.woId}`} className="font-semibold underline">work order</Link> and press <b>Move to finished goods</b>.</li>
                        ))}
                      </ul>
                    )}
                    {!notMoved.length && inProcess.length > 0 && (
                      <p className="mt-1">Still in production: {inProcess.map((b) => `${b.batchLots[0]?.lotNo ?? b.woNo} (${b.open} pcs)`).join(', ')}. They can go once they pass the last operation and are moved to finished goods.</p>
                    )}
                    {!notMoved.length && !inProcess.length && (
                      <p className="mt-1">No batch of this item is running. Make a work order (Production → Work Orders, or Stores → Stock → lot → Make work order).</p>
                    )}
                  </div>
                )}
              </section>
            )
          })}
        </>)}

        {/* How it travels */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label="Dispatch Date" required><Input type="date" value={header.dispatchDate} onChange={set('dispatchDate')} /></FormField>
          <FormField label="Vehicle Number"><Input value={header.vehicleNo} onChange={set('vehicleNo')} placeholder="e.g. GJ-01-AA-1234" /></FormField>
          <FormField label="Transporter"><Input value={header.transporter} onChange={set('transporter')} placeholder="Transporter / courier" /></FormField>
          <FormField label="LR Number"><Input value={header.lrNo} onChange={set('lrNo')} placeholder="Lorry receipt number" /></FormField>
          <FormField label="E-way Bill No." hint="Or make it later from the invoice (E-invoice / e-way bill)"><Input value={header.ewayBillNo} onChange={set('ewayBillNo')} /></FormField>
          <FormField label="Transporter ID" hint="Transporter's GSTIN / TRANSIN (15 characters)"><Input value={header.transporterId} maxLength={15} onChange={set('transporterId')} className="font-mono uppercase" /></FormField>
          <FormField label="Distance (km)" hint="Road distance to the customer, for the e-way bill"><Input type="number" min={0} max={4000} value={header.distanceKm} onChange={set('distanceKm')} /></FormField>
          <FormField label="Notes"><Input value={header.notes} onChange={set('notes')} /></FormField>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
      <JobWorkOrderDialog open={jwOpen} onClose={() => setJwOpen(false)}
        onMade={(id) => { void qc.invalidateQueries({ queryKey: ['dispatch-orders'] }); setSoId(id); setQtys({}); setError(null); setJwOpen(false) }} />
    </FormPage>
  )
}

/**
 * Job work with no order: the customer's finished goods whose work orders have no sales order, per item. Quantity
 * and rate (default: the last invoiced rate) make a job-work order, which this dispatch note then goes against.
 */
function JobWorkOrderDialog({ open, onClose, onMade }: { open: boolean; onClose: () => void; onMade: (soId: string) => void }) {
  const [customerId, setCustomerId] = useState('')
  const [poNo, setPoNo] = useState('')
  const [lines, setLines] = useState<Record<string, { qty: string; rate: string }>>({})
  const { data: ready, isLoading } = useQuery({
    queryKey: ['job-work-ready', customerId],
    enabled: open && !!customerId,
    queryFn: () => dispatchApi.getJobWorkReady(customerId),
  })
  const rows = ready ?? []
  const valueOf = (itemId: string, key: 'qty' | 'rate', fallback: number | null) => lines[itemId]?.[key] ?? (fallback === null ? '' : String(fallback))
  const make = useMutation({
    mutationFn: () => dispatchApi.createJobWorkOrder({
      customerId, customerPoNo: poNo.trim() || undefined,
      lines: rows.map((r) => ({ itemId: r.itemId, qty: Number(valueOf(r.itemId, 'qty', r.qty)) || 0, unitPrice: Number(valueOf(r.itemId, 'rate', r.lastRate)) || 0 })).filter((l) => l.qty > 0),
    }),
    onSuccess: (so) => { toast({ title: `Order ${so.soNo} made`, description: 'Now enter how many go on this dispatch note.' }); onMade(so.id) },
    onError: (e: Error & { response?: { data?: { message?: string } } }) => toast({ title: 'Could not make the order', description: e?.response?.data?.message ?? e.message, variant: 'destructive' }),
  })
  const missingRate = rows.some((r) => (Number(valueOf(r.itemId, 'qty', r.qty)) || 0) > 0 && !(Number(valueOf(r.itemId, 'rate', r.lastRate)) > 0))
  return (
    <Modal open={open} onOpenChange={(o) => { if (!o) onClose() }} size="lg" title="Job work with no order"
      description="The customer's finished goods whose work orders have no sales order. Give the quantity and the job-work rate per piece: a job-work order is made and the dispatch note goes against it."
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={() => make.mutate()} disabled={make.isPending || !rows.length || missingRate}>{make.isPending ? 'Making…' : 'Make the order'}</Button>
      </>}>
      <div className="space-y-4">
        <FormField label="Customer" required><CustomerCombobox value={customerId} onChange={(v) => { setCustomerId(v); setLines({}) }} /></FormField>
        {customerId && (isLoading ? <MachineLoader label="Loading finished goods…" size="sm" /> : !rows.length ? (
          <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">No finished goods of this customer are waiting without an order.</p>
        ) : (<>
          <div className="divide-y rounded-md border">
            {rows.map((r) => (
              <div key={r.itemId} className="flex flex-wrap items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium"><span className="font-mono">{r.code}</span> {r.name}</p>
                  <p className="text-xs text-muted-foreground"><b className="text-foreground">{formatQty(r.qty, r.unit ?? 'pcs')}</b> in finished goods{r.inwardChallans ? ` · their challan ${r.inwardChallans}` : ''}</p>
                </div>
                <Input type="number" min={0} max={r.qty} aria-label={`Quantity of ${r.code}`} className="h-9 w-24" value={valueOf(r.itemId, 'qty', r.qty)}
                  onChange={(e) => setLines((l) => ({ ...l, [r.itemId]: { qty: e.target.value, rate: valueOf(r.itemId, 'rate', r.lastRate) } }))} />
                <span className="text-sm text-muted-foreground">₹</span>
                <Input type="number" min={0} step="0.01" placeholder="Rate / pc" aria-label={`Rate of ${r.code}`} className="h-9 w-28" value={valueOf(r.itemId, 'rate', r.lastRate)}
                  onChange={(e) => setLines((l) => ({ ...l, [r.itemId]: { qty: valueOf(r.itemId, 'qty', r.qty), rate: e.target.value } }))} />
              </div>
            ))}
          </div>
          {missingRate && <p className="text-sm text-destructive">Give the job-work rate for every item going out.</p>}
          <FormField label="Customer PO / reference" hint="Blank = their inward challan numbers"><Input value={poNo} maxLength={100} onChange={(e) => setPoNo(e.target.value)} /></FormField>
        </>))}
      </div>
    </Modal>
  )
}
