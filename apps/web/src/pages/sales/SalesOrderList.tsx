import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Eye, Plus } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { salesApi } from '@/lib/api'
import { formatDate, daysUntil } from '@/lib/utils'
import { cn } from '@/lib/utils'
import type { SalesOrder } from '@/types'

export default function SalesOrderList() {
  const del = usePermanentDelete('sales-orders', { document: true })
  const tableQuery = useTableQuery('pages-sales-sales-order-list')


  const navigate = useNavigate()
  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['sales-orders', ...tableQuery.queryKey],
    queryFn: () => salesApi.getOrders({ ...tableQuery.params }),
  })

  const columns: ColumnDef<SalesOrder>[] = [
    {
      accessorKey: 'soNo',
      header: 'SO#',
      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span>,
    },
    {
      id: 'customer',
      header: 'Customer',
      cell: ({ row }) => (row.original as any).customer?.name || row.original.customerId || '-', accessorFn: (record) => record?.customerId},
    {
      accessorKey: 'customerPoNo',
      header: 'Customer PO#',
      cell: ({ getValue }) => getValue() as string || <span className="text-muted-foreground">-</span>,
    },
    {
      accessorKey: 'deliveryDate',
      header: 'Delivery Date',
      cell: ({ getValue }) => {
        const d = getValue() as string
        if (!d) return <span className="text-muted-foreground">-</span>
        const days = daysUntil(d)
        return (
          <span className={cn(
            'font-medium',
            days !== null && days < 0 && 'text-red-600',
            days !== null && days >= 0 && days <= 3 && 'text-yellow-600',
          )}>
            {formatDate(d)}
          </span>
        )
      }, meta: { filterType: 'date' }},
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />, meta: { filterType: 'select' }},
    {
      id: 'dispatch',
      header: 'Dispatch',
      cell: ({ row }) => {
        // Aggregated by the API: itemCount / totalQty / dispatchedQty / dispatchPct
        const so = row.original as SalesOrder & { itemCount?: number; totalQty?: number; dispatchedQty?: number; dispatchPct?: number }
        const totalOrdered = so.totalQty ?? 0
        const totalDispatched = so.dispatchedQty ?? 0
        const pct = so.dispatchPct ?? 0
        if (!so.itemCount) return <span className="text-xs text-muted-foreground">No items</span>
        return (
          <div className="min-w-[90px]">
            <div className="flex justify-between text-xs mb-1">
              <span>{totalDispatched}/{totalOrdered}</span>
              <span>{pct}%</span>
            </div>
            <Progress value={pct} className="h-1.5" />
          </div>
        )
      },
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <Button variant="outline" size="sm" onClick={() => navigate(`/sales/orders/${row.original.id}`)}>
          <Eye className="mr-1 h-3 w-3" />View
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Sales Orders"
        description="Confirmed customer orders: what is due, what has gone"
        breadcrumbs={[{ label: 'Sales' }, { label: 'Sales Orders' }]}
        actions={
          <Button onClick={() => navigate('/sales/orders/new')}>
            <Plus className="mr-2 h-4 w-4" />New SO
          </Button>
        }
      />

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<SalesOrder>(params => salesApi.getOrders({ ...params }))}
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search by order, PO or customer…"
        onRowClick={(row) => navigate(`/sales/orders/${row.id}`)}
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
    </div>
  )
}
