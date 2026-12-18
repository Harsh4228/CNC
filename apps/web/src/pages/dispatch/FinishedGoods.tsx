import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { KPICard } from '@/components/shared/KPICard'
import { dispatchApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import { Package, CheckCircle, Truck, AlertTriangle } from 'lucide-react'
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
  const [search, setSearch] = useState('')

  const { data, isLoading , error: tableReadError0, refetch: retryReadTable0 } = useQuery({
    queryKey: ['finished-goods', search],
    queryFn: () => dispatchApi.getFinishedGoods({}),
  })

  const allItems: FinishedGoodRow[] = Array.isArray(data) ? data : (data?.items || [])
  const filteredItems = search
    ? allItems.filter((g) => g.lotNo?.toLowerCase().includes(search.toLowerCase()) || g.status.toLowerCase().includes(search.toLowerCase()))
    : allItems

  // KPI counts across all statuses come from the API
  const summary = Array.isArray(data) ? undefined : data?.summary
  const totalCount: number = summary?.total ?? allItems.length
  const readyQty: number = summary?.available ?? 0
  const holdQty: number = summary?.onHold ?? 0
  const dispatchedQty: number = summary?.dispatched ?? 0

  const columns: ColumnDef<FinishedGoodRow>[] = [
    {
      accessorKey: 'lotNo', header: 'Batch no.',
      cell: ({ getValue }) => <span className="font-mono font-medium">{(getValue() as string) || '—'}</span>,
    },
    {
      accessorKey: 'itemId', header: 'Item',
      cell: ({ row }) => row.original.itemName
        ? <span><span className="font-medium">{row.original.itemName}</span> <span className="text-xs text-muted-foreground">{row.original.itemCode}</span></span>
        : <span className="font-mono text-xs text-muted-foreground">{row.original.itemId?.slice(0, 8)}…</span>,
    },
    {
      accessorKey: 'woId', header: 'Batch',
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

      <ReadyToMovePanel />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KPICard title="Total FG" value={totalCount} icon={Package} color="blue" />
        <KPICard title="Available" value={readyQty} icon={CheckCircle} color="green" />
        <KPICard title="On Hold" value={holdQty} icon={AlertTriangle} color="yellow" />
        <KPICard title="Dispatched" value={dispatchedQty} icon={Truck} color="blue" />
      </div>

      <DataTable error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-dispatch-finished-goods"
        columns={columns}
        data={filteredItems}
        isLoading={isLoading}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search by lot or status…"
      />
    </div>
  )
}
