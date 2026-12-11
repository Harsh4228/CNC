import { useTableQuery } from '@/hooks/useTableQuery'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Package, XCircle, BookOpen } from 'lucide-react'
import { Link } from 'react-router-dom'
import { DataTable } from '@/components/shared/DataTable'
import { KPICard } from '@/components/shared/KPICard'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { storesApi } from '@/lib/api'
import { formatQty } from '@/lib/utils'

type StockRow = {
  materialId: string
  code: string
  name: string
  materialType: string
  unit: string
  weightPerPieceKg: string | null
  totalAvailable: number
  lotCount: number
  bars?: number
  remnantLots?: number
  stockStatus: 'OK' | 'OUT'
}

const statusColors: Record<string, string> = {
  OK: 'bg-green-100 text-green-800',
  OUT: 'bg-red-100 text-red-800',
}

/** Raw materials, consumables and spares on the shelf (the "Materials" tab of Stores → Stock). */
export function MaterialStock() {
  const tableQuery = useTableQuery('pages-stores-material-stock')

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['stock', ...tableQuery.queryKey],
    queryFn: () => storesApi.getStock({ ...tableQuery.params }),
    select: (d: any) => d,
  })

  const items: StockRow[] = data?.items ?? []
  // Counts cover every matching material (computed by the API), not just this page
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
      ), accessorFn: (record) => [record?.name, record?.code].filter(value => value !== null && value !== undefined).join(' ')},
    {
      accessorKey: 'materialType',
      header: 'Type',
      cell: ({ getValue }) => <Badge variant="outline" className="text-xs">{getValue() as string}</Badge>, meta: { filterType: 'select' }},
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
          'font-medium'
        }>
          {formatQty(r.totalAvailable, r.unit, r.weightPerPieceKg)}
          {!!r.bars && <span className="block text-xs font-normal text-muted-foreground">{r.bars} bar{r.bars === 1 ? '' : 's'}{r.remnantLots ? ` · ${r.remnantLots} leftover lot${r.remnantLots === 1 ? '' : 's'} kept` : ''}</span>}
        </span>
      ), accessorFn: (record) => record?.totalAvailable},
    {
      accessorKey: 'lotCount',
      header: 'Lots',
      cell: ({ getValue }) => <span className="text-sm">{getValue() as number}</span>, meta: { filterType: 'number' }},
    {
      id: 'status',
      header: 'Status',
      cell: ({ row: { original: r } }) => (
        <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${statusColors[r.stockStatus]}`}>
          {r.stockStatus}
        </span>
      ), accessorFn: (record) => record?.stockStatus},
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
      <div className="grid grid-cols-2 gap-4">
        <KPICard title="Total Materials" value={data?.total ?? 0} icon={Package} color="blue" />
        <KPICard title="Out of Stock" value={outCount} icon={XCircle} color="red" />
      </div>

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<StockRow>(params => storesApi.getStock({ ...params }))}
        columns={columns}
        data={items}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search materials..."
      />
    </div>
  )
}
