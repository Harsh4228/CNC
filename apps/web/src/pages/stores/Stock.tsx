import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Package, AlertTriangle, XCircle, BookOpen } from 'lucide-react'
import { Link } from 'react-router-dom'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { KPICard } from '@/components/shared/KPICard'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { storesApi } from '@/lib/api'

type StockRow = {
  materialId: string
  code: string
  name: string
  materialType: string
  unit: string
  minStockQty: string | null
  reorderQty: string | null
  totalAvailable: number
  lotCount: number
  stockStatus: 'OK' | 'LOW' | 'OUT'
}

const statusColors: Record<string, string> = {
  OK: 'bg-green-100 text-green-800',
  LOW: 'bg-yellow-100 text-yellow-800',
  OUT: 'bg-red-100 text-red-800',
}

export default function Stock() {
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: ['stock', page, search],
    queryFn: () => storesApi.getStock({ page, pageSize: 20, search: search || undefined }),
    select: (d: any) => d,
  })

  const items: StockRow[] = data?.items ?? []
  // Counts cover every matching material (computed by the API), not just this page
  const lowCount = data?.summary?.lowCount ?? 0
  const outCount = data?.summary?.outCount ?? 0

  const columns: ColumnDef<StockRow>[] = [
    {
      id: 'material',
      header: 'Material',
      cell: ({ row: { original: r } }) => (
        <div>
          <p className="font-medium">{r.name}</p>
          <p className="text-xs text-muted-foreground font-mono">{r.code}</p>
        </div>
      ),
    },
    {
      accessorKey: 'materialType',
      header: 'Type',
      cell: ({ getValue }) => <Badge variant="outline" className="text-xs">{getValue() as string}</Badge>,
    },
    {
      accessorKey: 'unit',
      header: 'Unit',
    },
    {
      id: 'stock',
      header: 'Available Qty',
      cell: ({ row: { original: r } }) => (
        <span className={
          r.stockStatus === 'OUT' ? 'text-red-600 font-bold' :
          r.stockStatus === 'LOW' ? 'text-yellow-600 font-semibold' :
          'font-medium'
        }>
          {r.totalAvailable.toFixed(3)} {r.unit}
        </span>
      ),
    },
    {
      id: 'minStock',
      header: 'Min / Reorder',
      cell: ({ row: { original: r } }) => (
        <div className="text-xs text-muted-foreground">
          <p>Min: {r.minStockQty ? Number(r.minStockQty).toFixed(3) : '—'}</p>
          <p>Reorder: {r.reorderQty ? Number(r.reorderQty).toFixed(3) : '—'}</p>
        </div>
      ),
    },
    {
      accessorKey: 'lotCount',
      header: 'Lots',
      cell: ({ getValue }) => <span className="text-sm">{getValue() as number}</span>,
    },
    {
      id: 'status',
      header: 'Status',
      cell: ({ row: { original: r } }) => (
        <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${statusColors[r.stockStatus]}`}>
          {r.stockStatus}
        </span>
      ),
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <Button variant="ghost" size="sm" asChild>
          <Link to={`/stores/ledger?materialId=${row.original.materialId}`}>
            <BookOpen className="h-3.5 w-3.5" />
          </Link>
        </Button>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Stock"
        description="Current material stock levels"
        breadcrumbs={[{ label: 'Stores' }, { label: 'Stock' }]}
      />

      <div className="grid grid-cols-3 gap-4">
        <KPICard title="Total Materials" value={data?.total ?? 0} icon={Package} color="blue" />
        <KPICard title="Low Stock" value={lowCount} icon={AlertTriangle} color="yellow" />
        <KPICard title="Out of Stock" value={outCount} icon={XCircle} color="red" />
      </div>

      <DataTable
        columns={columns}
        data={items}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search materials..."
      />
    </div>
  )
}
