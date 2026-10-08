import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Eye } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { productionApi } from '@/lib/api'
import { cn } from '@/lib/utils'

/** One row of GET /production/job-cards */
interface JobCardRow {
  id: string
  jcNo: string
  woId: string
  woNo: string | null
  status: string
  sequence: number
  plannedQty: number | string
  goodQty: number | string
  rejectQty: number | string
  itemName: string | null
  itemCode: string | null
  operationName: string | null
  machineName: string | null
  operatorName: string | null
}

const STATUS_FILTERS: { value: string; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'ASSIGNED', label: 'Assigned' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'PAUSED', label: 'Paused' },
  { value: 'ON_HOLD', label: 'On hold' },
  { value: 'COMPLETED', label: 'Completed' },
]

const dash = <span className="text-muted-foreground">—</span>

export default function JobCards() {
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('all')

  const { data, isLoading } = useQuery({
    queryKey: ['job-cards', page, search, status],
    queryFn: () => productionApi.getJobCards({
      page, limit: 20, search: search || undefined, status: status === 'all' ? undefined : status,
    }),
  })

  const columns: ColumnDef<JobCardRow>[] = [
    { accessorKey: 'jcNo', header: 'JC#', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    {
      id: 'wo', header: 'WO#',
      cell: ({ row }) => row.original.woNo
        ? (
          <Link to={`/production/work-orders/${row.original.woId}`} onClick={(e) => e.stopPropagation()} className="font-mono font-medium text-primary hover:underline">
            {row.original.woNo}
          </Link>
        )
        : dash,
    },
    {
      id: 'item', header: 'Item',
      cell: ({ row }) => row.original.itemCode || row.original.itemName
        ? <span><span className="font-mono text-xs">{row.original.itemCode}</span>{row.original.itemName ? <span className="block text-sm">{row.original.itemName}</span> : null}</span>
        : dash,
    },
    {
      id: 'operation', header: 'Operation',
      cell: ({ row }) => <span>Op {row.original.sequence}{row.original.operationName ? ` ${row.original.operationName}` : ''}</span>,
    },
    { id: 'machine', header: 'Machine', cell: ({ row }) => row.original.machineName || dash },
    { id: 'operator', header: 'Operator', cell: ({ row }) => row.original.operatorName || dash },
    { accessorKey: 'plannedQty', header: 'Planned' },
    { accessorKey: 'goodQty', header: 'Good', cell: ({ getValue }) => <span className="font-medium text-green-600">{getValue() as number}</span> },
    { accessorKey: 'rejectQty', header: 'Reject', cell: ({ getValue }) => <span className="font-medium text-red-600">{getValue() as number}</span> },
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
        description="Operations of released work orders (one job card per routing step)"
        breadcrumbs={[{ label: 'Production' }, { label: 'Job Cards' }]}
      />
      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Filter by status">
        {STATUS_FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            onClick={() => { setStatus(f.value); setPage(1) }}
            className={cn(
              'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
              status === f.value ? 'border-primary bg-primary text-primary-foreground' : 'bg-background text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
            aria-pressed={status === f.value}
          >
            {f.label}
          </button>
        ))}
      </div>
      <DataTable
        columns={columns}
        data={(data?.items as JobCardRow[] | undefined) || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages ?? Math.ceil(data.total / data.pageSize) } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={(v) => { setSearch(v); setPage(1) }}
        searchPlaceholder="Search job card number..."
        emptyMessage={status === 'all' ? 'No job cards yet' : 'No job cards with this status'}
      />
    </div>
  )
}
