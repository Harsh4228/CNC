import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Button } from '@/components/ui/button'
import { qualityApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'

const DISPOSITION_LABEL: Record<string, string> = {
  SCRAP: 'Scrap',
  REWORK: 'Rework',
  USE_AS_IS: 'Use As-Is',
  RETURN_TO_VENDOR: 'Return to Vendor',
}

export default function NCRList() {
  const del = usePermanentDelete('ncrs', { document: true })
  const tableQuery = useTableQuery('pages-quality-ncrlist')


  const navigate = useNavigate()
  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['ncrs', ...tableQuery.queryKey],
    queryFn: () => qualityApi.getNCRs({ ...tableQuery.params }),
  })

  const columns: ColumnDef<any>[] = [
    {
      accessorKey: 'ncrNo',
      header: 'NCR#',
      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span>,
    },
    {
      id: 'jobCard',
      header: 'Job Card',
      cell: ({ row }) => row.original.jobCardId
        ? <span className="font-mono text-sm">{row.original.jcNo ?? `${row.original.jobCardId.slice(0, 8)}…`}</span>
        : <span className="text-muted-foreground">—</span>, accessorFn: (record) => [record?.jobCardId, record?.jcNo].filter(value => value !== null && value !== undefined).join(' ')},
    {
      accessorKey: 'qty',
      header: 'NC Qty',
      cell: ({ getValue }) => <span className="font-medium">{Number(getValue()).toFixed(0)}</span>, meta: { filterType: 'number' }},
    {
      accessorKey: 'description',
      header: 'Description',
      cell: ({ getValue }) => <span className="truncate max-w-[250px] block text-sm">{getValue() as string}</span>,
    },
    {
      accessorKey: 'disposition',
      header: 'Disposition',
      cell: ({ getValue }) => {
        const v = getValue() as string
        return v ? <span className="text-xs font-medium">{DISPOSITION_LABEL[v] ?? v}</span> : <span className="text-muted-foreground text-xs">Pending</span>
      },
    },
    {
      id: 'capa',
      header: 'CAPA',
      cell: ({ row }) => row.original.capaId
        ? <span className="text-xs font-medium text-blue-600">Linked</span>
        : <span className="text-muted-foreground text-xs">—</span>, accessorFn: (record) => record?.capaId},
    {
      accessorKey: 'createdAt',
      header: 'Date',
      cell: ({ getValue }) => formatDate(getValue() as string), meta: { filterType: 'date' }},
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => (
        <Button variant="outline" size="sm" onClick={() => navigate(`/quality/ncr/${row.original.id}`)}>
          <Eye className="mr-1 h-3 w-3" />View
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Non-Conformance Reports"
        description="Track and resolve quality non-conformances"
        breadcrumbs={[{ label: 'Quality' }, { label: 'NCR' }]}
        actions={<Button onClick={() => navigate('/quality/ncr/new')}><Plus className="mr-2 h-4 w-4" />New NCR</Button>}
      />
      <DataTable<any, unknown> emptyMessage="No non-conformance reports yet. Raise one when a part fails." error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<any>(params => qualityApi.getNCRs({ ...params }))}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: Math.ceil(data.total / data.pageSize) } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search NCRs..."
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
    </div>
  )
}
