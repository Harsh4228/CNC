import { useState } from 'react'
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
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: ['rfqs', page, search],
    queryFn: () => salesApi.getRFQs({ page, limit: 20, search }),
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
      cell: ({ row }) => (row.original as any).customer?.name || row.original.customerId || '-',
    },
    {
      accessorKey: 'receivedDate',
      header: 'Received',
      cell: ({ getValue }) => formatDate(getValue() as string),
    },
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
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />,
    },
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
        description="Request for Quotations from customers"
        breadcrumbs={[{ label: 'Sales' }, { label: 'RFQ' }]}
        actions={
          <Button onClick={() => navigate('/sales/rfq/new')}>
            <Plus className="mr-2 h-4 w-4" />New RFQ
          </Button>
        }
      />

      <DataTable
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search RFQs..."
        onRowClick={(row) => navigate(`/sales/rfq/${row.id}`)}
      />
    </div>
  )
}
