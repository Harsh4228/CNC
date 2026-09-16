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
}

export default function FinishedGoods() {
  const [search, setSearch] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: ['finished-goods', search],
    queryFn: () => dispatchApi.getFinishedGoods({}),
  })

  const allItems: FinishedGoodRow[] = Array.isArray(data) ? data : (data?.items || [])
  const filteredItems = search
    ? allItems.filter((g) => g.lotNo?.toLowerCase().includes(search.toLowerCase()) || g.status.toLowerCase().includes(search.toLowerCase()))
    : allItems

  const readyQty = allItems.filter((g) => g.status === 'AVAILABLE').length
  const holdQty = allItems.filter((g) => g.status === 'ON_HOLD').length
  const dispatchedQty = allItems.filter((g) => g.status === 'DISPATCHED').length

  const columns: ColumnDef<FinishedGoodRow>[] = [
    {
      accessorKey: 'lotNo', header: 'Lot #',
      cell: ({ getValue }) => <span className="font-mono font-medium">{(getValue() as string) || '—'}</span>,
    },
    {
      accessorKey: 'itemId', header: 'Item ID',
      cell: ({ getValue }) => <span className="font-mono text-xs text-muted-foreground">{(getValue() as string)?.slice(0, 8)}…</span>,
    },
    {
      accessorKey: 'woId', header: 'WO ID',
      cell: ({ getValue }) => <span className="font-mono text-xs text-muted-foreground">{(getValue() as string)?.slice(0, 8)}…</span>,
    },
    {
      accessorKey: 'qty', header: 'Quantity',
      cell: ({ getValue }) => <span className="font-medium">{Number(getValue() || 0).toFixed(0)}</span>,
    },
    {
      accessorKey: 'storageLocation', header: 'Location',
      cell: ({ getValue }) => (getValue() as string) || '—',
    },
    {
      accessorKey: 'status', header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />,
    },
    {
      accessorKey: 'receivedAt', header: 'Received',
      cell: ({ getValue }) => formatDate(getValue() as string),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Finished Goods"
        description="Finished goods inventory ready for dispatch"
        breadcrumbs={[{ label: 'Dispatch' }, { label: 'Finished Goods' }]}
      />

      <div className="grid grid-cols-4 gap-4">
        <KPICard title="Total FG" value={allItems.length} icon={Package} color="blue" />
        <KPICard title="Available" value={readyQty} icon={CheckCircle} color="green" />
        <KPICard title="On Hold" value={holdQty} icon={AlertTriangle} color="yellow" />
        <KPICard title="Dispatched" value={dispatchedQty} icon={Truck} color="blue" />
      </div>

      <DataTable
        columns={columns}
        data={filteredItems}
        isLoading={isLoading}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search by lot# or status..."
      />
    </div>
  )
}
