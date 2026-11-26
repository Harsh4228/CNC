// Dispatch → Customer returns: goods sent back by customers. Open = waiting for the inspection decision.
import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Plus } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { useTableQuery } from '@/hooks/useTableQuery'
import { usePermissions } from '@/hooks/usePermissions'
import { dispatchApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'

interface Row { id: string; returnNo: string; receivedAt: string; status: string; customerRef: string | null; customerName: string; dnNo: string; pieces: number }

export default function CustomerReturns() {
  const del = usePermanentDelete('customer-returns', { document: true })
  const navigate = useNavigate()
  const { canEdit } = usePermissions()
  const editable = canEdit('dispatch')
  const tableQuery = useTableQuery('dispatch-customer-returns')
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['customer-returns', ...tableQuery.queryKey],
    queryFn: () => dispatchApi.getCustomerReturns({ ...tableQuery.params }),
  })
  const columns: ColumnDef<Row>[] = [
    { accessorKey: 'returnNo', header: 'Return', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'receivedAt', header: 'Received', cell: ({ getValue }) => formatDate(getValue() as string), meta: { filterType: 'date' } },
    { accessorKey: 'customerName', header: 'Customer' },
    { accessorKey: 'dnNo', header: 'Dispatch note', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'customerRef', header: 'Their ref.', cell: ({ getValue }) => (getValue() as string | null) ?? '—' },
    { accessorKey: 'pieces', header: 'Pieces', meta: { filterType: 'number' } },
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() === 'OPEN' ? 'AWAITING_DECISION' : 'CLOSED'} />, meta: { filterType: 'select', csvValue: (r: Row) => (r.status === 'OPEN' ? 'Waiting for decision' : 'Closed') } },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <Button size="sm" variant={row.original.status === 'OPEN' && editable ? 'default' : 'outline'} onClick={() => navigate(`/dispatch/customer-returns/${row.original.id}`)}>
          {row.original.status === 'OPEN' && editable ? 'Decide' : 'Open'}
        </Button>
      ),
    },
  ]
  return (
    <div className="space-y-6">
      <PageHeader
        title="Customer Returns"
        description="Goods a customer sent back: inspect, then decide what goes back to stock, to rework or to scrap — and what is replaced or credited"
        breadcrumbs={[{ label: 'Dispatch' }, { label: 'Customer Returns' }]}
        actions={editable && <Button onClick={() => navigate('/dispatch/customer-returns/new')}><Plus className="mr-2 h-4 w-4" />Receive return</Button>}
      />
      <DataTable
        {...tableQuery.tableProps}
        capabilities={data?.tableCapabilities}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        error={error instanceof Error ? error.message : undefined}
        onRetry={() => { void refetch() }}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onExport={() => tableQuery.exportAll<Row>(params => dispatchApi.getCustomerReturns({ ...params }))}
        searchable
        searchPlaceholder="Search return, customer or dispatch note…"
        emptyMessage={editable ? 'No returns. When a customer sends goods back, press "Receive return" at the top.' : 'No returns.'}
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
    </div>
  )
}
