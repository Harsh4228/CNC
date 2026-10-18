import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Edit2, Layers, BookOpen } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { masterApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { usePermissions } from '@/hooks/usePermissions'
import { formatQty } from '@/lib/utils'

type MaterialRow = {
  id: string
  code: string
  name: string
  materialType: 'RAW_MATERIAL' | 'CONSUMABLE' | 'SPARE_PART'
  unit: string
  weightPerPieceKg: string | null
  unitCost?: string | null   // absent for roles without cost access
  scrapRate?: string | null
  scrapTypeName?: string | null
  isActive: boolean
  currentStock: string
  lotCount: number
  /** computed by the API from available stock */
  stockStatus: 'OUT' | 'OK'
}

const TYPE_LABELS: Record<string, string> = {
  RAW_MATERIAL: 'Raw Material',
  CONSUMABLE: 'Consumable',
  SPARE_PART: 'Spare Part',
}

const TYPE_COLORS: Record<string, string> = {
  RAW_MATERIAL: 'bg-blue-100 text-blue-800',
  CONSUMABLE: 'bg-purple-100 text-purple-800',
  SPARE_PART: 'bg-orange-100 text-orange-800',
}

export default function Materials() {
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const showCost = usePermissions().can('costing.view') // cost fields are only sent to roles with costing.view

  const { data, isLoading } = useQuery({
    queryKey: ['materials', page, search],
    queryFn: () => masterApi.getMaterials({ page, pageSize: 20, search: search || undefined }),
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
      ),
    },
    {
      accessorKey: 'materialType',
      header: 'Type',
      cell: ({ getValue }) => {
        const v = getValue() as string
        return (
          <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${TYPE_COLORS[v] ?? ''}`}>
            {TYPE_LABELS[v] ?? v}
          </span>
        )
      },
    },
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
      },
    },
    {
      id: 'cost',
      header: 'Price / Scrap',
      cell: ({ row }) => (
        <div className="text-sm">
          <p>{row.original.unitCost ? `₹${Number(row.original.unitCost).toFixed(2)} / ${row.original.unit}` : '—'}</p>
          <p className="text-xs text-muted-foreground">
            {row.original.scrapTypeName
              ? row.original.scrapTypeName + (row.original.scrapRate ? ' · ₹' + Number(row.original.scrapRate).toFixed(2) + ' / kg' : '')
              : 'No scrap type'}
          </p>
        </div>
      ),
    },
    {
      accessorKey: 'isActive',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} />,
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={() => navigate(`/master/materials/${row.original.id}/edit`, { state: { row: row.original } })} title="Edit">
            <Edit2 className="h-3.5 w-3.5" />
          </Button>
          <Button variant="ghost" size="sm" asChild title="View lots">
            <Link to={`/stores/lots?materialId=${row.original.id}`}>
              <Layers className="h-3.5 w-3.5" />
            </Link>
          </Button>
          <Button variant="ghost" size="sm" asChild title="Stock ledger">
            <Link to={`/stores/ledger?materialId=${row.original.id}`}>
              <BookOpen className="h-3.5 w-3.5" />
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
        description="Manage raw materials, consumables, and spare parts"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Materials' }]}
        actions={<Button onClick={() => navigate('/master/materials/new')}><Plus className="mr-2 h-4 w-4" />New Material</Button>}
      />

      <DataTable
        columns={showCost ? columns : columns.filter((c) => c.id !== 'cost')}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search by name or code..."
      />
    </div>
  )
}
