import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, FileText } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { salesApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import type { RFQ } from '@/types'

export default function RFQList() {
  const del = usePermanentDelete('rfqs', { document: true })
  const tableQuery = useTableQuery('pages-sales-rfqlist')


  const navigate = useNavigate()
  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['rfqs', ...tableQuery.queryKey],
    queryFn: () => salesApi.getRFQs({ ...tableQuery.params }),
  })

  const columns: ColumnDef<RFQ>[] = [
    {
      accessorKey: 'rfqNo',
      header: 'RFQ#',
      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span>,
    },
    {
      id: 'customer',
      header: 'Customer',
      cell: ({ row }) => (row.original as any).customer?.name || row.original.customerId || '-', accessorFn: (record) => record?.customerId},
    {
      accessorKey: 'receivedDate',
      header: 'Received',
      cell: ({ getValue }) => formatDate(getValue() as string), meta: { filterType: 'date' }},
    {
      accessorKey: 'requiredBy',
      header: 'Required By',
      cell: ({ getValue }) => {
        const v = getValue() as string
        if (!v) return <span className="text-muted-foreground">-</span>
        const overdue = new Date(v) < new Date()
        return <span className={overdue ? 'text-red-600 font-medium' : ''}>{formatDate(v)}</span>
      },
    },
    {
      id: 'items',
      header: 'Items',
      cell: ({ row }) => {
        const count = (row.original as any).itemCount ?? 0
        return count > 0
          ? <span className="text-xs bg-slate-100 rounded-full px-2 py-0.5">{count} items</span>
          : <span className="text-xs text-amber-600">No items yet</span>
      },
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />, meta: { filterType: 'select' }},
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <div className="flex gap-1">
          <Button variant="outline" size="sm" onClick={() => navigate(`/sales/rfq/${row.original.id}`)}>
            <Eye className="mr-1 h-3 w-3" />View
          </Button>
          {row.original.status === 'OPEN' && (
            <Button variant="outline" size="sm" onClick={() => navigate(`/sales/quotations?rfq=${row.original.id}`)}>
              <FileText className="mr-1 h-3 w-3" />Quote
            </Button>
          )}
        </div>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="RFQ"
        description="Enquiries from customers: price them, then send a quotation"
        breadcrumbs={[{ label: 'Sales' }, { label: 'RFQ' }]}
        actions={
          <Button onClick={() => navigate('/sales/rfq/new')}>
            <Plus className="mr-2 h-4 w-4" />New RFQ
          </Button>
        }
      />

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<RFQ>(params => salesApi.getRFQs({ ...params }))}
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search by number or customer…"
        onRowClick={(row) => navigate(`/sales/rfq/${row.id}`)}
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
    </div>
  )
}
