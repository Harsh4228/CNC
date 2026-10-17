import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Edit, MoreHorizontal } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { masterApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import type { Gauge } from '@/types'

export default function Gauges() {
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: ['gauges', page, search],
    queryFn: () => masterApi.getGauges({ page, limit: 20, search }),
  })

  const columns: ColumnDef<Gauge>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'gaugeType', header: 'Type' },
    { accessorKey: 'storageLocation', header: 'Location', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'nextCalibrationDue', header: 'Calibration Due', cell: ({ getValue }) => formatDate(getValue() as string) },
    { accessorKey: 'calibrationStatus', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => navigate(`/master/gauges/${row.original.id}/edit`)}><Edit className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Gauges"
        description="Manage measuring instruments and calibration schedule"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Gauges' }]}
        actions={<Button onClick={() => navigate('/master/gauges/new')}><Plus className="mr-2 h-4 w-4" />New Gauge</Button>}
      />
      <DataTable
        columns={columns}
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
