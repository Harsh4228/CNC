import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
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
import { dispatchApi, salesApi } from '@/lib/api'
import { formatQty } from '@/lib/utils'
import type { FinishedGood } from '@/types'

type OrderRow = { id: string; soNo: string; status: string; customer?: { name?: string } | null; customerName?: string | null }
type OrderLine = { id: string; itemId: string; qty: string | number; qtyDispatched?: string | number; item?: { code?: string; name?: string; unit?: string } | null }

const pendingOf = (l: OrderLine) => Math.max(Number(l.qty) - Number(l.qtyDispatched ?? 0), 0)
const today = () => new Date().toISOString().slice(0, 10)

/** New dispatch note (/dispatch/notes/new): pick the order, then how many of each line go from which finished goods lot. */
export default function DispatchNoteForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [soId, setSoId] = useState('')
  const [header, setHeader] = useState({ dispatchDate: today(), vehicleNo: '', transporter: '', transporterId: '', distanceKm: '', lrNo: '', ewayBillNo: '', notes: '' })
  /** finished goods row id → quantity typed */
  const [qtys, setQtys] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [jwOpen, setJwOpen] = useState(false)

  const { data: orders } = useQuery({
    queryKey: ['dispatch-orders'],
    queryFn: () => salesApi.getOrders({ pageSize: 200 }),
    select: (d: { items?: OrderRow[] }) => (d?.items ?? []).filter((o) => ['OPEN', 'IN_PROGRESS'].includes(o.status)),
  })
  const { data: order, isLoading: orderLoading } = useQuery({
    queryKey: ['dispatch-order', soId],
    enabled: !!soId,
    queryFn: () => salesApi.getOrder(soId) as Promise<{ items?: OrderLine[] }>,
  })
  const lines = (order?.items ?? []).filter((l) => pendingOf(l) > 0)
  const { data: goods, isLoading: goodsLoading } = useQuery({
    queryKey: ['dispatch-goods', soId],
    enabled: lines.length > 0,
    queryFn: () => Promise.all([...new Set(lines.map((l) => l.itemId))].map((itemId) => dispatchApi.getFinishedGoods({ itemId }))),
    select: (pages: unknown[]) => pages.flatMap((p) => (Array.isArray(p) ? p : (p as { items?: FinishedGood[] })?.items ?? []) as FinishedGood[]),
  })

  const rowsFor = (line: OrderLine) => (goods ?? []).filter((g) => g.itemId === line.itemId)
  const lineTotal = (line: OrderLine) => rowsFor(line).reduce((sum, g) => sum + (Number(qtys[`${line.id}:${g.id}`]) || 0), 0)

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

  return (
    <FormPage
      title="New Dispatch Note"
      breadcrumbs={[{ label: 'Dispatch' }, { label: 'Dispatch Notes', href: '/dispatch/notes' }, { label: 'New' }]}
      backTo="/dispatch/notes"
      onSubmit={(e) => { e.preventDefault(); setError(null); create.mutate() }}
      saving={create.isPending}
      submitLabel="Create"
    >
      <div className="space-y-5">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label="Sales Order" required className="md:col-span-2" hint="Open orders only">
            <Select value={soId || undefined} onValueChange={(v) => { setSoId(v); setQtys({}); setError(null) }}>
              <SelectTrigger aria-label="Sales Order"><SelectValue placeholder="Pick the order" /></SelectTrigger>
              <SelectContent>
                {(orders ?? []).map((o) => <SelectItem key={o.id} value={o.id}>{o.soNo} · {o.customer?.name ?? o.customerName ?? ''}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
          <p className="-mt-2 text-sm text-muted-foreground md:col-span-2">
            Job work with no order in the software?{' '}
            <button type="button" className="font-medium text-primary underline" onClick={() => setJwOpen(true)}>Make the order from the customer's finished goods</button>
          </p>
          <FormField label="Dispatch Date" required><Input type="date" value={header.dispatchDate} onChange={set('dispatchDate')} /></FormField>
          <FormField label="Vehicle Number"><Input value={header.vehicleNo} onChange={set('vehicleNo')} placeholder="e.g. GJ-01-AA-1234" /></FormField>
          <FormField label="Transporter"><Input value={header.transporter} onChange={set('transporter')} placeholder="Transporter / courier" /></FormField>
          <FormField label="LR Number"><Input value={header.lrNo} onChange={set('lrNo')} placeholder="Lorry receipt number" /></FormField>
          <FormField label="E-way Bill No." hint="Or make it later from the invoice (E-invoice / e-way bill)"><Input value={header.ewayBillNo} onChange={set('ewayBillNo')} /></FormField>
          <FormField label="Transporter ID" hint="Transporter's GSTIN / TRANSIN (15 characters)"><Input value={header.transporterId} maxLength={15} onChange={set('transporterId')} className="font-mono uppercase" /></FormField>
          <FormField label="Distance (km)" hint="Road distance to the customer, for the e-way bill"><Input type="number" min={0} max={4000} value={header.distanceKm} onChange={set('distanceKm')} /></FormField>
          <FormField label="Notes"><Input value={header.notes} onChange={set('notes')} /></FormField>
        </div>

        {soId && (orderLoading || goodsLoading) && <MachineLoader label="Loading the order..." size="sm" />}
        {soId && !orderLoading && lines.length === 0 && <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Everything on this order has already been dispatched.</p>}

        {lines.map((line) => {
          const rows = rowsFor(line)
          const unit = line.item?.unit ?? 'pcs'
          const total = lineTotal(line)
          const over = total > pendingOf(line)
          return (
            <section key={line.id} className="rounded-lg border">
              <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
                <p className="text-sm font-semibold"><span className="font-mono">{line.item?.code}</span> {line.item?.name}</p>
                <p className={`text-xs ${over ? 'font-semibold text-destructive' : 'text-muted-foreground'}`}>Pending {formatQty(pendingOf(line), unit)} · this note {formatQty(total, unit)}</p>
              </header>
              {!goodsLoading && rows.length === 0
                ? <p className="p-4 text-sm text-muted-foreground">No finished goods of this item yet. Move them from the work order first.</p>
                : (
                  <ul className="divide-y">
                    {rows.map((g) => (
                      <li key={g.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2 text-sm">
                        <span><span className="font-mono">{g.lotNo ?? '—'}</span><span className="ml-2 text-muted-foreground">{formatQty(g.qty, unit)} available{g.storageLocation ? ` · ${g.storageLocation}` : ''}</span></span>
                        <Input
                          type="number"
                          min="0"
                          max={Number(g.qty)}
                          step="1"
                          placeholder="0"
                          aria-label={`Quantity from ${g.lotNo ?? 'lot'} for ${line.item?.code ?? 'line'}`}
                          className="h-9 w-28"
                          value={qtys[`${line.id}:${g.id}`] ?? ''}
                          onChange={(e) => setQtys((q) => ({ ...q, [`${line.id}:${g.id}`]: e.target.value }))}
                        />
                      </li>
                    ))}
                  </ul>
                )}
            </section>
          )
        })}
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
