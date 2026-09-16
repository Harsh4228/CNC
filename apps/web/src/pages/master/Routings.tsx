import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Eye } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { masterApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import type { Routing } from '@/types'

export default function Routings() {
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: ['routings', page, search],
    queryFn: () => masterApi.getRoutings({ page, limit: 20, search }),
  })

  const columns: ColumnDef<Routing>[] = [
    {
      id: 'item',
      header: 'Item',
      cell: ({ row }) => (
        <div>
          <p className="font-medium">{row.original.item?.name || '-'}</p>
          <p className="text-xs text-muted-foreground font-mono">{row.original.item?.code || ''}</p>
        </div>
      ),
    },
    { accessorKey: 'revision', header: 'Revision', cell: ({ getValue }) => <Badge variant="outline">Rev {getValue() as string}</Badge> },
    {
      id: 'ops',
      header: 'Operations',
      cell: ({ row }) => {
        const count = row.original.operationCount ?? row.original.operations?.length ?? 0
        return count > 0
          ? <span className="text-xs bg-slate-100 rounded-full px-2 py-0.5">{count} ops</span>
          : <span className="text-xs text-amber-600">No operations</span>
      },
    },
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    {
      id: 'approved',
      header: 'Approved',
      cell: ({ row }) => row.original.approvedAt ? (
        <span className="text-xs text-muted-foreground">{formatDate(row.original.approvedAt)}</span>
      ) : <span className="text-xs text-muted-foreground">-</span>,
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <Button variant="outline" size="sm" onClick={() => navigate(`/master/routings/${row.original.id}`)}>
          <Eye className="mr-1 h-3 w-3" />View
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Routings"
        description="Manage production routings and operation sequences"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Routings' }]}
      />
      <DataTable
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search routings..."
        onRowClick={(row) => navigate(`/master/routings/${row.id}`)}
      />
    </div>
  )
}
