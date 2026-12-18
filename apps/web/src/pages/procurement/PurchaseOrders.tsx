import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { procurementApi } from '@/lib/api'
import { formatDate, formatCurrency } from '@/lib/utils'
import { statusLabel } from '@/components/procurement/docStatus'

type PoRow = {
  id: string
  poNo: string
  poType: string
  status: string
  poDate: string
  expectedDelivery: string | null
  totalAmount: string | null
  vendor: { name: string; code: string } | null
}

export default function PurchaseOrders() {
  const del = usePermanentDelete('purchase-orders', { document: true })
  const tableQuery = useTableQuery('pages-procurement-purchase-orders')


  const navigate = useNavigate()
  const [statusFilter, setStatusFilter] = useState('')

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['purchase-orders', statusFilter, ...tableQuery.queryKey],
    queryFn: () => procurementApi.getPurchaseOrders({ ...(statusFilter && { status: statusFilter }), ...tableQuery.params }),
    select: (d: any) => d,
  })

  const columns: ColumnDef<PoRow>[] = [
    {
      accessorKey: 'poNo',
      header: 'PO Number',
      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span>,
    },
    {
      id: 'vendor',
      header: 'Vendor',
      cell: ({ row }) => (
        <div>
          <p className="font-medium text-sm">{row.original.vendor?.name || '-'}</p>
          <p className="text-xs text-muted-foreground font-mono">{row.original.vendor?.code}</p>
        </div>
      ), accessorFn: (record) => [record?.vendor?.name, record?.vendor?.code].filter(value => value !== null && value !== undefined).join(' ')},
    {
      accessorKey: 'poType',
      header: 'Type',
      cell: ({ getValue }) => <Badge variant="outline" className="text-xs">{getValue() as string}</Badge>, meta: { filterType: 'select' }},
    {
      accessorKey: 'poDate',
      header: 'PO Date',
      cell: ({ getValue }) => <span className="text-sm">{formatDate(getValue() as string)}</span>, meta: { filterType: 'date' }},
    {
      accessorKey: 'expectedDelivery',
      header: 'Expected Delivery',
      cell: ({ getValue }) => <span className="text-sm text-muted-foreground">{formatDate(getValue() as string) || '—'}</span>,
    },
    {
      accessorKey: 'totalAmount',
      header: 'Amount',
      cell: ({ getValue }) => <span className="block text-right font-medium tabular-nums">{formatCurrency(Number(getValue() ?? 0))}</span>, meta: { filterType: 'number' }},
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />, meta: { filterType: 'select' }},
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <Button variant="outline" size="sm" onClick={() => navigate(`/procurement/purchase-orders/${row.original.id}`)}>
          <Eye className="mr-1 h-3 w-3" />View
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Purchase Orders"
        description="What we ordered, and what is still to come"
        breadcrumbs={[{ label: 'Purchase' }, { label: 'Purchase Orders' }]}
        actions={<Button onClick={() => navigate('/procurement/purchase-orders/new')}><Plus className="mr-2 h-4 w-4" />New purchase order</Button>}
      />

      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Filter by status">
        {['', 'DRAFT', 'SENT', 'PARTIAL', 'RECEIVED', 'CLOSED', 'CANCELLED'].map(s => (
          <Button
            key={s}
            variant={statusFilter === s ? 'default' : 'outline'}
            size="sm"
            onClick={() => { setStatusFilter(s); tableQuery.resetPage() }}
          >
            {statusLabel(s)}
          </Button>
        ))}
      </div>

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<PoRow>(params => procurementApi.getPurchaseOrders({ ...(statusFilter && { status: statusFilter }), ...params }))}
        columns={columns}
        onRowClick={(r) => navigate(`/procurement/purchase-orders/${r.id}`)}
        emptyMessage={statusFilter ? `No ${statusLabel(statusFilter).toLowerCase()} purchase orders.` : 'No purchase orders yet. Press New purchase order at the top.'}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
    </div>
  )
}
