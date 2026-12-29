import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { ArrowLeft } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatTile } from '@/components/shared/StatTile'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { qualityApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { formatDate } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'
import { ItemPhotoCell } from '@/components/master/ItemPhotos'
import { LotScreen } from '@/components/quality/desk/LotScreen'

type ItemRow = { photoPath: string | null; photoCount: number; itemId: string; code: string; name: string; unit: string | null; lots: number; inStore: number; onHold: number; accepted: number; rejected: number }
type Batch = { stockLotId: string; woId: string; status: string; qty: number; lotId: string | null; batchNo: string }
type LotRow = {
  lotId: string; lotNo: string; owner: 'OWN' | 'CUSTOMER'; customer: string | null; status: string
  accepted: number; available: number; holdReason: string | null; location: string | null; supplierLotNo: string | null
  receiptNo: string; challanNo: string | null; challanDate: string | null; createdAt: string
  issued: number; rejected: number; rejectedLater: number; rejectReason: string | null; batches: Batch[]
}
type LotsData = { item: { id: string; code: string; name: string; unit: string | null }; lots: LotRow[] }

const num = (n: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(n)

/**
 * Quality → Stock Check. Items with their stock lots. Click an item, then a lot: the lot opens with every piece as a box (see
 * LotScreen) to measure, reject or put back. The list shows where each lot stands; hold and release are on the lot screen.
 */
export default function StockCheck() {
  const { can } = usePermissions()
  const mayEdit = can('quality.edit')
  const [params, setParams] = useSearchParams()
  const itemId = params.get('item') ?? ''
  const qc = useQueryClient()
  const lotId = params.get('lot') ?? ''

  const items = useQuery<ItemRow[]>({ queryKey: ['desk-items'], queryFn: () => qualityApi.deskItems(), enabled: !itemId })
  const lots = useQuery<LotsData>({ queryKey: ['desk-lots', itemId], queryFn: () => qualityApi.deskLots(itemId), enabled: !!itemId })
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['desk-lots'] }); void qc.invalidateQueries({ queryKey: ['desk-items'] })
    void qc.invalidateQueries({ queryKey: ['rejected-stock'] })
  }

  const itemColumns: ColumnDef<ItemRow>[] = [
    { id: 'photo', header: '', enableSorting: false, cell: ({ row: { original: r } }) => <ItemPhotoCell itemId={r.itemId} photoPath={r.photoPath} photoCount={r.photoCount} itemName={r.name} /> },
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
  ]

  return (
    <div className="space-y-5">
      <PageHeader
        title="Stock Check"
        description="Open an item, then a lot: every piece of the lot is a box. Click a piece to see its dimensions and accept or reject it. The stock changes at once. Rework is decided in Production Check."
        breadcrumbs={[{ label: 'Quality' }, { label: 'Stock Check' }]}
      />

      {!itemId && !lotId && (
        <DataTable
          tableId="pages-quality-stock-check-items"
          columns={itemColumns} data={items.data ?? []} isLoading={items.isLoading}
          error={items.error ? apiMessage(items.error) : undefined} onRetry={() => { void items.refetch() }}
          emptyMessage="No stock has been received yet"
          onRowClick={(r) => setParams({ item: r.itemId })}
        />
      )}

      {lotId && <LotScreen lotId={lotId} canEdit={mayEdit} onBack={() => setParams(itemId ? { item: itemId } : {})} onChanged={refresh} />}

      {itemId && !lotId && (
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
            onRowClick={(r) => setParams({ item: itemId, lot: r.lotId })}
          />
        </>
      )}
    </div>
  )
}
