import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Edit, MoreHorizontal } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { masterApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { usePermissions } from '@/hooks/usePermissions'
import { toolCostPerPiece } from '@/lib/toolCost'
import { formatCurrency } from '@/lib/utils'
import { cn } from '@/lib/utils'
import type { Tool } from '@/types'

export default function Tools() {
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const showCost = usePermissions().can('costing.view') // cost fields are only sent to roles with costing.view

  const { data, isLoading } = useQuery({
    queryKey: ['tools', page, search],
    queryFn: () => masterApi.getTools({ page, limit: 20, search }),
  })

  const columns: ColumnDef<Tool>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'toolType', header: 'Type' },
    {
      id: 'life', header: 'Edges · pcs / edge',
      cell: ({ row: { original: t } }) => t.isConsumable === false
        ? <span className="text-xs text-muted-foreground">Holder</span>
        : <span>{t.cuttingEdges ?? 1} · {t.totalLife ? Number(t.totalLife) : '—'}</span>,
    },
    {
      id: 'currentLifeRemaining', header: 'Remaining Life',
      cell: ({ row }) => {
        const remaining = Number(row.original.currentLifeRemaining ?? 0)
        const pct = (row.original as Tool & { lifeRemainingPct?: number }).lifeRemainingPct ?? 0 // computed by the API
        return (
          <div className="space-y-1 min-w-[120px]">
            <div className="flex justify-between text-xs">
              <span>{remaining}</span>
              <span className={cn(pct < 20 ? 'text-red-600' : '')}>{pct.toFixed(0)}%</span>
            </div>
            <Progress value={pct} className={cn('h-2', pct < 20 ? '[&>div]:bg-red-500' : '')} />
          </div>
        )
      }
    },
    {
      accessorKey: 'costPerUnit', header: 'Price → ₹ / pc',
      cell: ({ row: { original: t } }) => {
        const pc = t.isConsumable === false ? null : toolCostPerPiece(t.costPerUnit, t.cuttingEdges, t.totalLife)
        return (
          <div className="text-sm">
            <p>{t.costPerUnit != null ? formatCurrency(Number(t.costPerUnit)) : '—'}</p>
            <p className="text-xs text-muted-foreground">{t.isConsumable === false ? 'not charged' : pc !== null ? `${formatCurrency(pc)} / pc` : 'set price & pcs / edge'}</p>
          </div>
        )
      },
    },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => navigate(`/master/tools/${row.original.id}/edit`, { state: { row: row.original } })}><Edit className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Tools"
        description="Manage cutting tools and tooling inventory"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Tools' }]}
        actions={<Button onClick={() => navigate('/master/tools/new')}><Plus className="mr-2 h-4 w-4" />New Tool</Button>}
      />
      <DataTable
        columns={showCost ? columns : columns.filter((c) => (c as { accessorKey?: string }).accessorKey !== 'costPerUnit')}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
      />
    </div>
  )
}
