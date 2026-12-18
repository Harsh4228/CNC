import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, CheckCircle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { salesApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'

export default function Complaints() {
  const del = usePermanentDelete('complaints', { document: true })
  const tableQuery = useTableQuery('pages-sales-complaints')


  const navigate = useNavigate()
  const qc = useQueryClient()
  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['complaints', ...tableQuery.queryKey],
    queryFn: () => salesApi.getComplaints({ ...tableQuery.params }),
  })

  const columns: ColumnDef<any>[] = [
    { accessorKey: 'complaintNo', header: 'Complaint#', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { id: 'customer', header: 'Customer', cell: ({ row }) => row.original.customer?.name ? <span>{row.original.customer.name}</span> : row.original.customerId ? <span className="font-mono text-xs text-muted-foreground">{row.original.customerId.slice(0, 8)}…</span> : '-' , accessorFn: (record) => [record?.customer?.name, record?.customerId].filter(value => value !== null && value !== undefined).join(' ')},
    { accessorKey: 'complaintDate', header: 'Date', cell: ({ getValue }) => formatDate(getValue() as string) , meta: { filterType: 'date' }},
    { accessorKey: 'severity', header: 'Severity', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> , meta: { filterType: 'select' }},
    { accessorKey: 'description', header: 'Description', cell: ({ getValue }) => <span className="truncate max-w-[200px] block text-sm">{getValue() as string}</span> },
    {
      id: 'actions', header: '',
      cell: ({ row }) => (
        row.original.status !== 'CLOSED' && (
          <Button variant="outline" size="sm" onClick={() => {
            salesApi.closeComplaint(row.original.id).then(() => { qc.invalidateQueries({ queryKey: ['complaints'] }); toast({ title: 'Complaint closed' }) })
          }}>
            <CheckCircle className="mr-1 h-3 w-3" /> Close
          </Button>
        )
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Customer Complaints"
        description="What customers have complained about, and how each was closed"
        breadcrumbs={[{ label: 'Sales' }, { label: 'Complaints' }]}
        actions={<Button onClick={() => navigate('/sales/complaints/new')}><Plus className="mr-2 h-4 w-4" />Report complaint</Button>}
      />
      <DataTable<any, unknown> error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<any>(params => salesApi.getComplaints({ ...params }))}
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
    </div>
  )
}
