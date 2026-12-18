import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Edit2, Layers, BookOpen } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { masterApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { formatQty } from '@/lib/utils'
import { MasterImportButton } from '@/components/shared/MasterImportDialog'

type MaterialRow = {
  id: string
  code: string
  name: string
  materialType: 'RAW_MATERIAL' | 'CONSUMABLE' | 'SPARE_PART'
  unit: string
  weightPerPieceKg: string | null
  unitCost?: string | null   // absent for roles without cost access
  isActive: boolean
  currentStock: string
  lotCount: number
  /** computed by the API from available stock */
  stockStatus: 'OUT' | 'OK'
}


export default function Materials() {
  const del = usePermanentDelete('materials')
  const tableQuery = useTableQuery('pages-master-materials')


  const navigate = useNavigate()
  const showCost = usePermissions().can('costing.view') // cost fields are only sent to roles with costing.view

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['materials', ...tableQuery.queryKey],
    queryFn: () => masterApi.getMaterials({ ...tableQuery.params }),
    select: (d: any) => d,
  })

  const columns: ColumnDef<MaterialRow>[] = [
    {
      id: 'material',
      header: 'Material',
      cell: ({ row: { original: m } }) => (
        <div>
          <p className="font-medium">{m.name}</p>
          <p className="text-xs text-muted-foreground font-mono">{m.code}</p>
        </div>
      ), accessorFn: (record) => [record?.name, record?.code].filter(value => value !== null && value !== undefined).join(' ')},
    {
      accessorKey: 'materialType',
      header: 'Type',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />, meta: { filterType: 'select' }},
    {
      accessorKey: 'unit',
      header: 'Unit',
    },
    {
      id: 'stock',
      header: 'Current Stock',
      cell: ({ row: { original: m } }) => {
        const stock = Number(m.currentStock)
        const isOut = m.stockStatus === 'OUT'
        return (
          <div>
            <p className={`font-semibold ${isOut ? 'text-red-600' : 'text-foreground'}`}>
              {formatQty(stock, m.unit, m.weightPerPieceKg)}
            </p>
            {m.lotCount > 0 && (
              <p className="text-xs text-muted-foreground">{m.lotCount} lot{m.lotCount !== 1 ? 's' : ''}</p>
            )}
          </div>
        )
      }, accessorFn: (record) => record?.currentStock},
    {
      id: 'cost',
      header: 'Price',
      cell: ({ row }) => (
        <span className="text-sm">
          {row.original.unitCost ? `₹${Number(row.original.unitCost).toFixed(2)} / ${row.original.unit}` : '—'}
        </span>
      ), accessorFn: (record) => record?.unitCost},
    {
      accessorKey: 'isActive',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} />, meta: { filterType: 'select' }},
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={() => navigate(`/master/materials/${row.original.id}/edit`, { state: { row: row.original } })} title="Edit">
            <Edit2 className="mr-1 h-3.5 w-3.5" />Edit
          </Button>
          <Button variant="ghost" size="sm" asChild title="View lots">
            <Link to={`/stores/stock?tab=lots&materialId=${row.original.id}`}>
              <Layers className="mr-1 h-3.5 w-3.5" />Lots
            </Link>
          </Button>
          <Button variant="ghost" size="sm" asChild title="Stock ledger">
            <Link to={`/stores/ledger?materialId=${row.original.id}`}>
              <BookOpen className="mr-1 h-3.5 w-3.5" />Ledger
            </Link>
          </Button>
        </div>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Materials"
        description="Raw materials, consumables and spare parts you buy, with their unit and price."
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Materials' }]}
        actions={<div className="flex flex-wrap gap-2"><MasterImportButton master="materials" /><Button onClick={() => navigate('/master/materials/new')}><Plus className="mr-2 h-4 w-4" />New Material</Button></div>}
      />

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<MaterialRow>(params => masterApi.getMaterials({ ...params }))}
        columns={showCost ? columns : columns.filter((c) => c.id !== 'cost')}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search by name or code…"
        emptyMessage="None found. Clear the search or filters, or press New Material at the top to add one."
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
    </div>
  )
}
