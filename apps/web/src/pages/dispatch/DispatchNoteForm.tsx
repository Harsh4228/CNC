// New dispatch note (/dispatch/notes/new) — starts from the customer, not the sales order:
// 1. Customer.
// 2. Everything of theirs in finished goods, item by item and batch by batch, with a big box to type how many go
//    ("All" fills a batch). Each item goes against one of their open order lines — picked for you — or, with no order
//    (job work as it comes), a job-work sales order is made on the spot at the rate you type.
// 3. Transport (printed on the dispatch challan and used for the e-way bill).
// "Goods leave now" dispatches at once; then the printed dispatch challan opens. One note per order.
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Truck } from 'lucide-react'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { dispatchApi, type OpenOrderLine, type ReadyGood } from '@/lib/api'
import { cn, formatDate } from '@/lib/utils'
import { todayISO } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

const today = () => todayISO()
const NO_ORDER = 'NONE'
const n = (v: unknown) => Number(v) || 0

export default function DispatchNoteForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [customerId, setCustomerId] = useState('')
  const [includeStock, setIncludeStock] = useState(false)
  /** finished goods row → pieces typed */
  const [qtys, setQtys] = useState<Record<string, string>>({})
  /** item → order line id, or NO_ORDER */
  const [against, setAgainst] = useState<Record<string, string>>({})
  /** item → job-work rate when there is no order */
  const [rates, setRates] = useState<Record<string, string>>({})
  const [poNo, setPoNo] = useState('')
  const [dispatchNow, setDispatchNow] = useState(true)
  const [head, setHead] = useState({ dispatchDate: today(), vehicleNo: '', transportName: '', transporter: '', transporterId: '', lrNo: '', distanceKm: '', loadingName: '', loadingTime: '', ewayBillNo: '', notes: '' })
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { setQtys({}); setAgainst({}); setRates({}); setError(null) }, [customerId])

  const { data: goods, isLoading: goodsLoading } = useQuery({
    queryKey: ['dispatch-ready', customerId, includeStock], enabled: !!customerId,
    queryFn: () => dispatchApi.getReadyGoods(customerId, includeStock),
  })
  const { data: orderLines } = useQuery({ queryKey: ['dispatch-order-lines', customerId], enabled: !!customerId, queryFn: () => dispatchApi.getOpenOrderLines(customerId) })

  // Items with their batches
  const byItem = useMemo(() => {
    const m = new Map<string, { item: ReadyGood; rows: ReadyGood[] }>()
    for (const g of goods ?? []) m.set(g.itemId, { item: m.get(g.itemId)?.item ?? g, rows: [...(m.get(g.itemId)?.rows ?? []), g] })
    return [...m.values()]
  }, [goods])
  const linesOf = (itemId: string): OpenOrderLine[] => (orderLines ?? []).filter((l) => l.itemId === itemId)
  // Default order line: the one the batch was made for, else the oldest open one, else no order
  const againstOf = (itemId: string, rows: ReadyGood[]) => {
    if (against[itemId]) return against[itemId]
    const lines = linesOf(itemId)
    const own = lines.find((l) => rows.some((r) => r.soItemId === l.soItemId))
    return own?.soItemId ?? lines[0]?.soItemId ?? NO_ORDER
  }
  const rateOf = (itemId: string, item: ReadyGood) => rates[itemId] ?? (item.lastRate ? String(item.lastRate) : '')
  const qtyOf = (fgId: string) => Math.max(0, Math.floor(n(qtys[fgId])))
  const itemTotal = (rows: ReadyGood[]) => rows.reduce((s, r) => s + qtyOf(r.finishedGoodsId), 0)
  const total = byItem.reduce((s, x) => s + itemTotal(x.rows), 0)

  const problems = byItem.flatMap(({ item, rows }) => {
    const t = itemTotal(rows)
    if (!t) return []
    const out: string[] = []
    for (const r of rows) if (qtyOf(r.finishedGoodsId) > r.qty) out.push(`${item.code} batch ${r.batchNo}: only ${r.qty} in finished goods`)
    const a = againstOf(item.itemId, rows)
    if (a === NO_ORDER) { if (!(n(rateOf(item.itemId, item)) > 0)) out.push(`${item.code}: no order — give the rate per piece`) }
    else {
      const line = linesOf(item.itemId).find((l) => l.soItemId === a)
      if (line && t > line.pending) out.push(`${item.code}: ${line.soNo} has only ${line.pending} pending`)
    }
    return out
  })

  const create = useMutation({
    mutationFn: () => dispatchApi.createQuickDispatch({
      customerId, dispatchNow, customerPoNo: poNo.trim() || undefined,
      lines: byItem.flatMap(({ rows }) => rows.map((r) => ({ finishedGoodsId: r.finishedGoodsId, qty: qtyOf(r.finishedGoodsId) }))).filter((l) => l.qty > 0),
      against: byItem.filter(({ rows }) => itemTotal(rows) > 0).map(({ item, rows }) => {
        const a = againstOf(item.itemId, rows)
        return { itemId: item.itemId, soItemId: a === NO_ORDER ? null : a, unitPrice: a === NO_ORDER ? n(rateOf(item.itemId, item)) : undefined }
      }),
      ...head, distanceKm: head.distanceKm === '' ? undefined : Number(head.distanceKm), transporterId: head.transporterId.trim().toUpperCase() || undefined,
    }),
    onSuccess: (r) => {
      for (const k of ['dispatch-notes', 'finished-goods', 'dispatch-ready', 'item-lots']) void qc.invalidateQueries({ queryKey: [k] })
      toast({
        title: r.notes.length > 1 ? `${r.notes.length} dispatch notes made (one per order)` : `Dispatch note ${r.notes[0].dnNo} ${dispatchNow ? 'dispatched' : 'made (draft)'}`,
        description: [r.orderMade ? 'A job-work sales order was made for the items with no order.' : '', 'Next: Dispatch → Invoices → New, from this note.'].filter(Boolean).join(' '),
      })
      navigate(`/dispatch/notes/${r.notes[0].id}/print`)
    },
    onError: (e: Error & { response?: { data?: { message?: string } } }) => setError(e?.response?.data?.message ?? e.message),
  })
  const set = (k: keyof typeof head) => (e: React.ChangeEvent<HTMLInputElement>) => setHead((h) => ({ ...h, [k]: e.target.value }))

  return (
    <FormPage
      title="New Dispatch Note"
      breadcrumbs={[{ label: 'Dispatch' }, { label: 'Dispatch Notes', href: '/dispatch/notes' }, { label: 'New' }]}
      backTo="/dispatch/notes"
      onSubmit={(e) => { e.preventDefault(); setError(null); create.mutate() }}
      saving={create.isPending}
      submitLabel={total ? `${dispatchNow ? 'Dispatch' : 'Save draft'} (${total} pcs)` : 'Dispatch'}
    >
      <div className="space-y-6">
        {/* 1. Customer */}
        <section className="space-y-2">
          <div><h2 className="text-sm font-semibold">1. Customer</h2><p className="text-xs text-muted-foreground">Their finished goods then show below.</p></div>
          <FormField label="Who it goes to" required><CustomerCombobox value={customerId} onChange={setCustomerId} /></FormField>
        </section>

        {/* 2. What goes */}
        {customerId && (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-sm font-semibold">2. What goes — their goods in finished goods</h2>
              <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
                <input type="checkbox" checked={includeStock} onChange={(e) => setIncludeStock(e.target.checked)} />Also our stock items (no customer)
              </label>
            </div>
            {goodsLoading ? <MachineLoader label="Loading finished goods…" size="sm" /> : !byItem.length ? (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
                Nothing of this customer is in finished goods. Pieces done at their last operation are moved in <Link to="/dispatch/finished-goods" className="font-semibold underline">Dispatch → Finished Goods → Ready to move</Link>.
              </div>
            ) : byItem.map(({ item, rows }) => {
              const lines = linesOf(item.itemId)
              const a = againstOf(item.itemId, rows)
              const t = itemTotal(rows)
              const inFg = rows.reduce((s, r) => s + r.qty, 0)
              const line = lines.find((l) => l.soItemId === a)
              return (
                <div key={item.itemId} className={cn('rounded-lg border', t > 0 && 'border-primary ring-1 ring-primary/30')}>
                  <header className="flex flex-wrap items-center gap-3 border-b bg-muted/40 px-4 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">{item.customerPartNo ? <span className="font-mono">{item.customerPartNo} · </span> : null}{item.name}</p>
                      <p className="text-xs text-muted-foreground"><span className="font-mono">{item.code}</span>{item.drawingNo ? ` · DRG ${item.drawingNo}` : ''} · <b className="text-foreground">{inFg}</b> in finished goods</p>
                    </div>
                    <Button type="button" size="sm" variant="outline" onClick={() => setQtys((q) => ({ ...q, ...Object.fromEntries(rows.map((r) => [r.finishedGoodsId, String(r.qty)])) }))}>All {inFg}</Button>
                    <span className={cn('rounded px-2 py-1 text-sm font-bold tabular-nums', t ? 'bg-primary text-primary-foreground' : 'bg-muted')}>{t} going</span>
                  </header>
                  {/* Batches: big boxes */}
                  <div className="divide-y">
                    {rows.map((r) => (
                      <div key={r.finishedGoodsId} className="flex flex-wrap items-center gap-3 px-4 py-2">
                        <div className="min-w-0 flex-1 text-sm">
                          <span className="text-xs text-muted-foreground">Batch </span><span className="font-mono font-semibold">{r.batchNo ?? '—'}</span>
                          <span className="ml-2 text-muted-foreground"><b className="text-foreground">{r.qty}</b> available{r.location ? ` · ${r.location}` : ''} · {r.woNo}</span>
                        </div>
                        <Button type="button" variant="ghost" size="sm" onClick={() => setQtys((q) => ({ ...q, [r.finishedGoodsId]: String(r.qty) }))}>All</Button>
                        <Input type="number" min={0} max={r.qty} step={1} placeholder="0" aria-label={`Pieces from batch ${r.batchNo ?? ''}`}
                          className={cn('h-11 w-28 text-lg font-semibold', qtyOf(r.finishedGoodsId) > r.qty && 'border-destructive')}
                          value={qtys[r.finishedGoodsId] ?? ''} onChange={(e) => setQtys((q) => ({ ...q, [r.finishedGoodsId]: e.target.value }))} />
                      </div>
                    ))}
                  </div>
                  {/* Against which order */}
                  <div className="flex flex-wrap items-center gap-3 border-t bg-muted/20 px-4 py-2 text-sm">
                    <span className="text-muted-foreground">Against order:</span>
                    <Select value={a} onValueChange={(v) => setAgainst((x) => ({ ...x, [item.itemId]: v }))}>
                      <SelectTrigger className="h-9 w-full sm:w-80" aria-label={`Order for ${item.code}`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {lines.map((l) => <SelectItem key={l.soItemId} value={l.soItemId}>{l.soNo}{l.customerPoNo ? ` (PO ${l.customerPoNo})` : ''} — {l.pending} pending @ ₹{l.unitPrice}</SelectItem>)}
                        <SelectItem value={NO_ORDER}>No order — job work, make the order now</SelectItem>
                      </SelectContent>
                    </Select>
                    {a === NO_ORDER ? (
                      <span className="flex items-center gap-2">Rate / pc ₹
                        <Input type="number" min={0} step="0.01" className="h-9 w-28" aria-label={`Rate of ${item.code}`} value={rateOf(item.itemId, item)}
                          onChange={(e) => setRates((x) => ({ ...x, [item.itemId]: e.target.value }))} placeholder="Rate" />
                      </span>
                    ) : line && (
                      <span className={cn('text-xs', t > line.pending ? 'font-semibold text-destructive' : 'text-muted-foreground')}>
                        Ordered {line.qty} · dispatched {line.dispatched} · <b>pending {line.pending}</b>{line.onDrafts ? ` · ${line.onDrafts} on draft notes` : ''}
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
            {byItem.some(({ item, rows }) => againstOf(item.itemId, rows) === NO_ORDER && itemTotal(rows) > 0) && (
              <FormField label="Customer PO / reference for the job-work order" hint="Blank = their inward challan numbers"><Input value={poNo} maxLength={100} onChange={(e) => setPoNo(e.target.value)} /></FormField>
            )}
          </section>
        )}

        {/* 3. Transport */}
        {customerId && byItem.length > 0 && (
          <section className="space-y-3">
            <div><h2 className="text-sm font-semibold">3. Transport</h2><p className="text-xs text-muted-foreground">Printed on the dispatch challan. Only date is needed; fill the rest if you have it.</p></div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <FormField label="Dispatch date" required><DateInput value={head.dispatchDate} onChange={set('dispatchDate')} /></FormField>
              <FormField label="Driver / person taking it"><Input value={head.transportName} maxLength={100} onChange={set('transportName')} /></FormField>
              <FormField label="Mode of transport" hint="e.g. Activa, tempo, courier"><Input value={head.transporter} maxLength={255} onChange={set('transporter')} /></FormField>
              <FormField label="Vehicle no."><Input value={head.vehicleNo} maxLength={50} onChange={set('vehicleNo')} placeholder="GJ-03-AB-1234" /></FormField>
              <FormField label="Loading name"><Input value={head.loadingName} maxLength={100} onChange={set('loadingName')} /></FormField>
              <FormField label="Time"><Input type="time" value={head.loadingTime} onChange={set('loadingTime')} /></FormField>
              <FormField label="LR no."><Input value={head.lrNo} maxLength={100} onChange={set('lrNo')} /></FormField>
              <FormField label="Transporter ID" hint="GSTIN / TRANSIN, for the e-way bill"><Input value={head.transporterId} maxLength={15} onChange={set('transporterId')} className="font-mono uppercase" /></FormField>
              <FormField label="Distance (km)" hint="For the e-way bill"><Input type="number" min={0} max={4000} value={head.distanceKm} onChange={set('distanceKm')} /></FormField>
              <FormField label="Note" className="sm:col-span-2 lg:col-span-3"><Input value={head.notes} maxLength={5000} onChange={set('notes')} placeholder="e.g. 4 NOS FINISHED GOODS VMC SET UP" /></FormField>
            </div>
            <label className="flex items-center gap-2 rounded-md border bg-muted/30 px-3 py-2 text-sm">
              <input type="checkbox" checked={dispatchNow} onChange={(e) => setDispatchNow(e.target.checked)} />
              <Truck className="h-4 w-4" /><b>Goods leave now</b> — dispatch at once (untick to keep it as a draft and press Dispatch later)
            </label>
          </section>
        )}

        {total > 0 && (
          <p className="rounded-md bg-primary/10 px-3 py-2 text-sm font-semibold">
            {total} pcs of {byItem.filter((x) => itemTotal(x.rows) > 0).length} item(s) · {formatDate(head.dispatchDate)}
          </p>
        )}
        {problems.length > 0 && <ul className="space-y-0.5 text-sm text-destructive">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
    </FormPage>
  )
}
