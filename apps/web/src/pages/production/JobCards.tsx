import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Eye } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { productionApi } from '@/lib/api'

import type { JobCard } from '@/types'

export default function JobCards() {
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: ['job-cards', page, search],
    queryFn: () => productionApi.getJobCards({ page, limit: 20, search }),
  })

  const columns: ColumnDef<JobCard>[] = [
    { accessorKey: 'jcNo', header: 'JC#', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { id: 'wo', header: 'WO#', cell: ({ row }) => (row.original as any).workOrder?.woNo || '-' },
    { id: 'item', header: 'Item', cell: ({ row }) => (row.original as any).workOrder?.item?.name || '-' },
    { id: 'operation', header: 'Operation', cell: ({ row }) => (row.original as any).operation?.name || '-' },
    { id: 'machine', header: 'Machine', cell: ({ row }) => (row.original as any).machine?.name || '-' },
    { id: 'operator', header: 'Operator', cell: ({ row }) => (row.original as any).operator?.name || '-' },
    { accessorKey: 'plannedQty', header: 'Planned' },
    { accessorKey: 'goodQty', header: 'Good', cell: ({ getValue }) => <span className="text-green-600 font-medium">{getValue() as number}</span> },
    { accessorKey: 'rejectQty', header: 'Reject', cell: ({ getValue }) => <span className="text-red-600 font-medium">{getValue() as number}</span> },
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <Button variant="outline" size="sm" onClick={() => navigate(`/production/job-cards/${row.original.id}`)}>
          <Eye className="mr-1 h-3 w-3" /> View
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Job Cards"
        description="Track production job cards and progress"
        breadcrumbs={[{ label: 'Production' }, { label: 'Job Cards' }]}
      />
      <DataTable
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search job cards..."
      />
    </div>
  )
}
