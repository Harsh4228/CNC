// Procurement → Purchase RFQs: requests for rates sent to several vendors; open one to enter answers and compare.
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
import { procurementApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'

interface Row { id: string; rfqNo: string; title: string; replyBy: string | null; status: string; createdAt: string; lineCount: number; vendorCount: number; repliedCount: number }

export default function PurchaseRfqs() {
  const del = usePermanentDelete('purchase-rfqs', { document: true })
  const navigate = useNavigate()
  const { canEdit } = usePermissions()
  const editable = canEdit('procurement')
  const tableQuery = useTableQuery('procurement-rfqs')
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['purchase-rfqs', ...tableQuery.queryKey],
    queryFn: () => procurementApi.getPurchaseRfqs({ ...tableQuery.params }),
  })
  const columns: ColumnDef<Row>[] = [
    { accessorKey: 'rfqNo', header: 'RFQ', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'title', header: 'For' },
    { accessorKey: 'createdAt', header: 'Made', cell: ({ getValue }) => formatDate(getValue() as string), meta: { filterType: 'date' } },
    { accessorKey: 'replyBy', header: 'Reply by', cell: ({ getValue }) => formatDate(getValue() as string | null), meta: { filterType: 'date' } },
    { accessorKey: 'lineCount', header: 'Lines', meta: { filterType: 'number' } },
    { id: 'answers', header: 'Answers', accessorFn: r => r.repliedCount, cell: ({ row }) => `${row.original.repliedCount} of ${row.original.vendorCount}` },
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} />, meta: { filterType: 'select' } },
    { id: 'actions', header: 'Actions', cell: ({ row }) => <Button size="sm" variant="outline" onClick={() => navigate(`/procurement/rfqs/${row.original.id}`)}>{row.original.status === 'OPEN' ? 'Compare' : 'Open'}</Button> },
  ]
  return (
    <div className="space-y-6">
      <PageHeader
        title="Purchase RFQs"
        description="Ask several vendors for rates, compare their answers line by line, and turn the best into purchase orders"
        breadcrumbs={[{ label: 'Procurement' }, { label: 'Purchase RFQs' }]}
        actions={editable && <Button onClick={() => navigate('/procurement/rfqs/new')}><Plus className="mr-2 h-4 w-4" />New RFQ</Button>}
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
        onExport={() => tableQuery.exportAll<Row>(params => procurementApi.getPurchaseRfqs({ ...params }))}
        searchable
        searchPlaceholder="Search RFQ…"
        emptyMessage={editable ? 'No RFQs yet. Press "New RFQ" at the top.' : 'No RFQs yet.'}
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
    </div>
  )
}
