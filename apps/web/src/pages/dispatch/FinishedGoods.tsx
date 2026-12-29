import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { StatTile } from '@/components/shared/StatTile'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { productionApi } from '@/lib/api'
import { dispatchApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import { ReadyToMovePanel } from '@/components/dispatch/ReadyToMovePanel'

interface FinishedGoodRow {
  id: string
  woId: string
  jobCardId?: string
  itemId: string
  lotNo?: string
  qty: string | number
  inspectionId?: string
  storageLocation?: string
  receivedAt: string
  status: string
  woNo?: string
  itemCode?: string
  itemName?: string
}

export default function FinishedGoods() {
  const [tab, setTab] = useState<'ready' | 'stock'>('ready')
  const ready = useQuery({ queryKey: ['finished-goods', 'ready'], queryFn: () => productionApi.getFinishedGoodsReady() })
  const readyRows = ready.data ?? []
  const readyQty = readyRows.reduce((s, r) => s + r.ready, 0)
  const { data, isLoading , error: tableReadError0, refetch: retryReadTable0 } = useQuery({
    queryKey: ['finished-goods'],
    queryFn: () => dispatchApi.getFinishedGoods({}),
  })

  const allItems: FinishedGoodRow[] = Array.isArray(data) ? data : (data?.items || [])
  // KPI counts across all statuses come from the API
  const summary = Array.isArray(data) ? undefined : data?.summary
  const availableQty: number = summary?.available ?? 0
  const holdQty: number = summary?.onHold ?? 0
  const dispatchedQty: number = summary?.dispatched ?? 0

  const columns: ColumnDef<FinishedGoodRow>[] = [
    {
      accessorKey: 'lotNo', header: 'Batch no.',
      cell: ({ getValue }) => <span className="font-mono font-medium">{(getValue() as string) || '—'}</span>,
    },
    {
      id: 'item', accessorFn: (row) => [row.itemName, row.itemCode].filter(Boolean).join(' ') || row.itemId, header: 'Item',
      cell: ({ row }) => row.original.itemName
        ? <span><span className="font-medium">{row.original.itemName}</span> <span className="text-xs text-muted-foreground">{row.original.itemCode}</span></span>
        : <span className="font-mono text-xs text-muted-foreground">{row.original.itemId?.slice(0, 8)}…</span>,
    },
    {
      id: 'batch', accessorFn: (row) => row.woNo ?? row.woId, header: 'Batch',
      cell: ({ row }) => <span className="font-mono text-xs text-muted-foreground">{row.original.woNo ?? `${row.original.woId?.slice(0, 8)}…`}</span>,
    },
    {
      accessorKey: 'qty', header: 'Quantity',
      cell: ({ getValue }) => <span className="font-medium">{Number(getValue() || 0).toFixed(0)}</span>, meta: { filterType: 'number' }},
    {
      accessorKey: 'storageLocation', header: 'Location',
      cell: ({ getValue }) => (getValue() as string) || '—',
    },
    {
      accessorKey: 'status', header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />, meta: { filterType: 'select' }},
    {
      accessorKey: 'receivedAt', header: 'Received',
      cell: ({ getValue }) => formatDate(getValue() as string), meta: { filterType: 'date' }},
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Finished Goods"
        description="Finished pieces waiting to be sent to the customer"
        breadcrumbs={[{ label: 'Dispatch' }, { label: 'Finished Goods' }]}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Ready to move" value={readyQty} unit="pcs" hint={`${readyRows.length} batch${readyRows.length === 1 ? '' : 'es'} from production`} tone={readyQty ? 'warning' : 'neutral'} />
        <StatTile label="In finished goods" value={availableQty} unit="pcs" tone="success" />
        <StatTile label="On hold" value={holdQty} unit="pcs" tone={holdQty ? 'warning' : 'neutral'} />
        <StatTile label="Dispatched" value={dispatchedQty} unit="pcs" tone="info" />
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as 'ready' | 'stock')}>
        <TabsList>
          <TabsTrigger value="ready">Ready to move ({readyRows.length})</TabsTrigger>
          <TabsTrigger value="stock">In finished goods</TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === 'ready' && (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">Pieces done at their last operation, not in finished goods yet. Move them in, then make the dispatch note.</p>
          <ReadyToMovePanel onMoved={() => setTab('stock')} />
        </div>
      )}

      {tab === 'stock' && (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">Goods waiting for the customer. To send them: <Link to="/dispatch/notes/new" className="font-medium text-primary hover:underline">make a dispatch note</Link>.</p>
        <DataTable error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-dispatch-finished-goods"
          columns={columns}
          data={allItems}
          isLoading={isLoading}
          searchable
          searchPlaceholder="Search finished goods…"
        />
        </div>
      )}
    </div>
  )
}
