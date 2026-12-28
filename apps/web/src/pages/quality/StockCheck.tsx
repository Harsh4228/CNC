import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { ArrowLeft, Ban, MoreHorizontal, PauseCircle, PlayCircle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { StatTile } from '@/components/shared/StatTile'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { qualityApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { formatDate } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'

type ItemRow = { itemId: string; code: string; name: string; unit: string | null; lots: number; inStore: number; onHold: number; accepted: number; rejected: number }
type Batch = { stockLotId: string; woId: string; status: string; qty: number; lotId: string | null; batchNo: string }
type LotRow = {
  lotId: string; lotNo: string; owner: 'OWN' | 'CUSTOMER'; customer: string | null; status: string
  accepted: number; available: number; holdReason: string | null; location: string | null; supplierLotNo: string | null
  receiptNo: string; challanNo: string | null; challanDate: string | null; createdAt: string
  issued: number; rejected: number; rejectedLater: number; rejectReason: string | null; batches: Batch[]
}
type LotsData = { item: { id: string; code: string; name: string; unit: string | null }; lots: LotRow[] }

const REASONS = ['Casting defect', 'Blow hole / porosity', 'Crack', 'Wrong size', 'Damaged in handling', 'Other']
const num = (n: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(n)

/**
 * Quality → Stock Check. Items with their stock lots. Quality opens an item, picks a lot and rejects the pieces found bad
 * after they were accepted (a casting defect seen on testing): they leave the lot and wait in Dispatch → Rejects & Returns.
 */
export default function StockCheck() {
  const { can } = usePermissions()
  const mayEdit = can('quality.edit')
  const [params, setParams] = useSearchParams()
  const itemId = params.get('item') ?? ''
  const qc = useQueryClient()
  const [rejecting, setRejecting] = useState<LotRow | null>(null)
  const [holding, setHolding] = useState<LotRow | null>(null)

  const items = useQuery<ItemRow[]>({ queryKey: ['desk-items'], queryFn: () => qualityApi.deskItems(), enabled: !itemId })
  const lots = useQuery<LotsData>({ queryKey: ['desk-lots', itemId], queryFn: () => qualityApi.deskLots(itemId), enabled: !!itemId })
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['desk-lots'] }); void qc.invalidateQueries({ queryKey: ['desk-items'] })
    void qc.invalidateQueries({ queryKey: ['rejected-stock'] })
  }

  const release = useMutation({
    mutationFn: (l: LotRow) => qualityApi.deskReleaseLot(l.lotId),
    onSuccess: (_d, l) => { toast({ title: `${l.lotNo} released` }); refresh() },
    onError: (e: unknown) => toast({ title: 'Could not release', description: apiMessage(e), variant: 'destructive' }),
  })

  const itemColumns: ColumnDef<ItemRow>[] = [
    { id: 'item', header: 'Item', accessorFn: (r) => `${r.code} ${r.name}`, cell: ({ row: { original: r } }) => <div className="min-w-0"><p className="font-mono font-medium">{r.code}</p><p className="truncate text-xs text-muted-foreground" title={r.name}>{r.name}</p></div> },
    { accessorKey: 'lots', header: 'Lots with stock', meta: { filterType: 'number' } },
    { accessorKey: 'inStore', header: 'In store', cell: ({ row: { original: r } }) => <span className="font-semibold tabular-nums">{num(r.inStore)} <span className="text-xs font-normal text-muted-foreground">{r.unit ?? ''}</span></span> },
    { accessorKey: 'onHold', header: 'On hold', cell: ({ row: { original: r } }) => <span className="tabular-nums">{num(r.onHold)}</span> },
    { accessorKey: 'accepted', header: 'Accepted in all', cell: ({ row: { original: r } }) => <span className="tabular-nums">{num(r.accepted)}</span> },
    { accessorKey: 'rejected', header: 'Rejected', cell: ({ row: { original: r } }) => <span className={r.rejected > 0 ? 'font-semibold tabular-nums text-destructive' : 'tabular-nums'}>{num(r.rejected)}</span> },
  ]

  const data = lots.data
  const totals = useMemo(() => {
    const l = data?.lots ?? []
    return {
      inStore: l.filter((x) => x.status === 'AVAILABLE').reduce((s, x) => s + x.available, 0),
      onHold: l.filter((x) => x.status === 'QUARANTINE').reduce((s, x) => s + x.available, 0),
      rejected: l.reduce((s, x) => s + x.rejected, 0),
      withStock: l.filter((x) => x.available > 0).length,
    }
  }, [data])

  const lotColumns: ColumnDef<LotRow>[] = [
    {
      id: 'lot', header: 'Lot', accessorFn: (r) => r.lotNo,
      cell: ({ row: { original: r } }) => (
        <div className="min-w-0">
          <p className="font-mono font-medium">{r.lotNo}</p>
          <p className="truncate text-xs text-muted-foreground" title={r.customer ?? ''}>{r.owner === 'CUSTOMER' ? `Customer: ${r.customer ?? '-'}` : 'Our own stock'}{r.supplierLotNo ? ` · heat ${r.supplierLotNo}` : ''}</p>
        </div>
      ),
    },
    {
      id: 'status', header: 'State', accessorFn: (r) => r.status,
      cell: ({ row: { original: r } }) => (
        <div><StatusBadge status={r.status} />{r.holdReason && <p className="mt-0.5 max-w-48 truncate text-xs text-muted-foreground" title={r.holdReason}>{r.holdReason}</p>}</div>
      ),
    },
    { accessorKey: 'accepted', header: 'Accepted', cell: ({ row: { original: r } }) => <span className="tabular-nums">{num(r.accepted)}</span> },
    { accessorKey: 'available', header: 'In store now', cell: ({ row: { original: r } }) => <span className="font-semibold tabular-nums">{num(r.available)}</span> },
    { accessorKey: 'issued', header: 'In batches', cell: ({ row: { original: r } }) => <span className="tabular-nums">{num(r.issued)}</span> },
    {
      accessorKey: 'rejected', header: 'Rejected',
      cell: ({ row: { original: r } }) => r.rejected > 0
        ? <div className="tabular-nums"><span className="font-semibold text-destructive">{num(r.rejected)}</span>{r.rejectedLater > 0 && <p className="text-xs text-muted-foreground">{num(r.rejectedLater)} found later</p>}</div>
        : <span className="text-muted-foreground">0</span>,
    },
    {
      id: 'where', header: 'Challan · place', accessorFn: (r) => r.challanNo ?? '',
      cell: ({ row: { original: r } }) => <div className="min-w-0 text-xs"><p>{r.challanNo ?? r.receiptNo}{r.challanDate ? ` · ${formatDate(r.challanDate)}` : ''}</p><p className="truncate text-muted-foreground" title={r.location ?? ''}>{r.location ?? ''}</p></div>,
    },
    {
      id: 'batches', header: 'Batches made from it', enableSorting: false,
      cell: ({ row: { original: r } }) => r.batches.length
        ? <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs">
          {r.batches.slice(0, 3).map((b) => b.lotId
            ? <Link key={b.woId} className="font-mono text-primary hover:underline" to={`/quality/production-check?lot=${b.lotId}`}>{b.batchNo}</Link>
            : <span key={b.woId} className="font-mono text-muted-foreground" title="Not released yet">{b.batchNo}</span>)}
          {r.batches.length > 3 && <Link className="text-primary hover:underline" to={`/quality/production-check?item=${itemId}&stockLot=${r.lotId}`}>+{r.batches.length - 3} more</Link>}
        </div>
        : <span className="text-xs text-muted-foreground">none yet</span>,
    },
    {
      id: 'actions', header: '', enableSorting: false,
      cell: ({ row: { original: r } }) => mayEdit ? (
        <div className="flex items-center justify-end gap-1">
          <Button size="sm" variant="outline" disabled={r.available <= 0} onClick={() => setRejecting(r)}><Ban className="mr-1 h-3.5 w-3.5" />Reject pieces</Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" aria-label={`More for ${r.lotNo}`}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {r.status === 'QUARANTINE'
                ? <DropdownMenuItem onClick={() => release.mutate(r)}><PlayCircle className="mr-2 h-4 w-4" />Release from hold</DropdownMenuItem>
                : <DropdownMenuItem disabled={r.status !== 'AVAILABLE'} onClick={() => setHolding(r)}><PauseCircle className="mr-2 h-4 w-4" />Put on hold</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : null,
    },
  ]

  return (
    <div className="space-y-5">
      <PageHeader
        title="Stock Check"
        description="Open an item, pick a lot, and reject the pieces found bad after they were accepted. The stock changes at once."
        breadcrumbs={[{ label: 'Quality' }, { label: 'Stock Check' }]}
      />

      {!itemId && (
        <DataTable
          tableId="pages-quality-stock-check-items"
          columns={itemColumns} data={items.data ?? []} isLoading={items.isLoading}
          error={items.error ? apiMessage(items.error) : undefined} onRetry={() => { void items.refetch() }}
          emptyMessage="No stock has been received yet"
          onRowClick={(r) => setParams({ item: r.itemId })}
        />
      )}

      {itemId && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" size="sm" onClick={() => setParams({})}><ArrowLeft className="mr-1 h-4 w-4" />All items</Button>
            {data && <p className="min-w-0 text-base font-semibold"><span className="font-mono">{data.item.code}</span> · {data.item.name}</p>}
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatTile label="In store" value={num(totals.inStore)} unit={data?.item.unit ?? ''} tone="success" />
            <StatTile label="On hold" value={num(totals.onHold)} tone={totals.onHold ? 'warning' : 'neutral'} />
            <StatTile label="Rejected" value={num(totals.rejected)} tone={totals.rejected ? 'danger' : 'neutral'} hint="at the gate and later" />
            <StatTile label="Lots with stock" value={totals.withStock} />
          </div>
          <DataTable
            tableId="pages-quality-stock-check-lots"
            columns={lotColumns} data={data?.lots ?? []} isLoading={lots.isLoading}
            error={lots.error ? apiMessage(lots.error) : undefined} onRetry={() => { void lots.refetch() }}
            emptyMessage="This item has no lots"
          />
        </>
      )}

      {rejecting && <RejectDialog lot={rejecting} unit={data?.item.unit ?? null} onClose={() => setRejecting(null)} onDone={() => { setRejecting(null); refresh() }} />}
      {holding && <HoldDialog lot={holding} onClose={() => setHolding(null)} onDone={() => { setHolding(null); refresh() }} />}
    </div>
  )
}

function RejectDialog({ lot, unit, onClose, onDone }: { lot: LotRow; unit: string | null; onClose: () => void; onDone: () => void }) {
  const [qty, setQty] = useState('')
  const [preset, setPreset] = useState(REASONS[0])
  const [detail, setDetail] = useState('')
  const n = Number(qty)
  const reason = [preset === 'Other' ? '' : preset, detail.trim()].filter(Boolean).join(': ')
  const valid = Number.isFinite(n) && n > 0 && n <= lot.available && !!reason
  const save = useMutation({
    mutationFn: () => qualityApi.deskRejectFromLot(lot.lotId, { qty: n, reason }),
    onSuccess: () => { toast({ title: `${n} piece${n === 1 ? '' : 's'} of ${lot.lotNo} rejected`, description: `${num(lot.available - n)} left in the lot. See Dispatch → Rejects & Returns.` }); onDone() },
    onError: (e: unknown) => toast({ title: 'Could not reject', description: apiMessage(e), variant: 'destructive' }),
  })
  return (
    <Modal
      open onOpenChange={(o) => { if (!o) onClose() }} title={`Reject pieces of ${lot.lotNo}`}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button variant="destructive" disabled={!valid || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving...' : `Reject ${valid ? n : ''} piece${n === 1 ? '' : 's'}`}</Button>
      </>}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <StatTile label="Accepted" value={num(lot.accepted)} />
          <StatTile label="In store now" value={num(lot.available)} unit={unit ?? ''} tone="success" />
          <StatTile label="After this" value={num(Math.max(lot.available - (Number.isFinite(n) ? n : 0), 0))} />
        </div>
        <FormField label="How many pieces are bad" required hint={`At most ${num(lot.available)}, the pieces still in store. Pieces already in a batch are rejected in Production Check.`}>
          <Input inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} />
        </FormField>
        <FormField label="What is wrong" required>
          <Select value={preset} onValueChange={setPreset}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{REASONS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
          </Select>
        </FormField>
        <FormField label={preset === 'Other' ? 'Describe it' : 'More detail (optional)'} required={preset === 'Other'}>
          <Input maxLength={200} placeholder="e.g. found on the first cut, heat no. 24-118" value={detail} onChange={(e) => setDetail(e.target.value)} />
        </FormField>
        <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">The pieces leave the lot now and are listed in Dispatch → Rejects &amp; Returns, to go back on a challan or be kept as scrap.</p>
      </div>
    </Modal>
  )
}

function HoldDialog({ lot, onClose, onDone }: { lot: LotRow; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const save = useMutation({
    mutationFn: () => qualityApi.deskHoldLot(lot.lotId, reason.trim()),
    onSuccess: () => { toast({ title: `${lot.lotNo} is on hold` }); onDone() },
    onError: (e: unknown) => toast({ title: 'Could not put on hold', description: apiMessage(e), variant: 'destructive' }),
  })
  return (
    <Modal
      open onOpenChange={(o) => { if (!o) onClose() }} title={`Put ${lot.lotNo} on hold`} size="sm"
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button disabled={!reason.trim() || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving...' : 'Put on hold'}</Button>
      </>}
    >
      <FormField label="Why" required hint="Nothing is issued from a lot on hold until it is released.">
        <Input maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      </FormField>
    </Modal>
  )
}
