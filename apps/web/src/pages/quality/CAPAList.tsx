import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { qualityApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'

export default function CAPAList() {
  const del = usePermanentDelete('capas', { document: true })
  const tableQuery = useTableQuery('pages-quality-capalist')


  const navigate = useNavigate()
  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['capas', ...tableQuery.queryKey],
    queryFn: () => qualityApi.getCAPAs({ ...tableQuery.params }),
  })

  const columns: ColumnDef<any>[] = [
    {
      accessorKey: 'capaNo',
      header: 'CAPA#',
      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span>,
    },
    {
      accessorKey: 'ncrId',
      header: 'NCR#',
      cell: ({ row, getValue }) => getValue()
        ? <span className="font-mono text-xs text-muted-foreground">{row.original.ncrNo ?? `${(getValue() as string).slice(0, 8)}…`}</span>
        : <span className="text-muted-foreground">—</span>,
    },
    {
      accessorKey: 'rootCause',
      header: 'Root Cause',
      cell: ({ getValue }) => <span className="truncate max-w-[200px] block text-sm">{getValue() as string}</span>,
    },
    {
      accessorKey: 'correctiveAction',
      header: 'Corrective Action',
      cell: ({ getValue }) => <span className="truncate max-w-[200px] block text-sm">{getValue() as string}</span>,
    },
    {
      accessorKey: 'dueDate',
      header: 'Due Date',
      cell: ({ getValue }) => getValue() ? formatDate(getValue() as string) : <span className="text-muted-foreground">—</span>, meta: { filterType: 'date' }},
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />, meta: { filterType: 'select' }},
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => (
        <Button variant="outline" size="sm" onClick={() => navigate(`/quality/capa/${row.original.id}`)}>
          <Eye className="mr-1 h-3 w-3" />View
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="CAPA"
        description="Corrective and Preventive Actions"
        breadcrumbs={[{ label: 'Quality' }, { label: 'CAPA' }]}
        actions={<Button onClick={() => navigate('/quality/capa/new')}><Plus className="mr-2 h-4 w-4" />New CAPA</Button>}
      />
      <DataTable<any, unknown> emptyMessage="No corrective / preventive actions yet. Click the add button above to raise one." error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<any>(params => qualityApi.getCAPAs({ ...params }))}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: Math.ceil(data.total / data.pageSize) } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search CAPAs..."
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
    </div>
  )
}
