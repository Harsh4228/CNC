import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, AlertTriangle, Wrench, Clock } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { KPICard } from '@/components/shared/KPICard'
import { Button } from '@/components/ui/button'
import { maintenanceApi } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'

const TICKET_TYPE_LABELS: Record<string, string> = {
  BREAKDOWN: 'Breakdown',
  PREVENTIVE: 'Preventive',
  PREDICTIVE: 'Predictive',
  MODIFICATION: 'Modification',
}

export default function MaintenanceTickets() {
  const del = usePermanentDelete('maintenance-tickets', { document: true })
  const tableQuery = useTableQuery('pages-maintenance-maintenance-tickets')


  const navigate = useNavigate()
  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['maintenance-tickets', ...tableQuery.queryKey],
    queryFn: () => maintenanceApi.getTickets({ ...tableQuery.params }),
  })

  const allTickets: any[] = data?.items ?? []
  // KPI counts are computed by the API across all matching tickets
  const open: number = data?.summary?.open ?? 0
  const inProgress: number = data?.summary?.inProgress ?? 0
  const critical: number = data?.summary?.critical ?? 0

  const columns: ColumnDef<any>[] = [
    {
      accessorKey: 'ticketNo',
      header: 'Ticket#',
      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span>,
    },
    {
      id: 'machine',
      header: 'Machine',
      cell: ({ row }) => row.original.machineName
        ? <span>{row.original.machineCode} — {row.original.machineName}</span>
        : <span className="text-muted-foreground">—</span>, accessorFn: (record) => [record?.machineName, record?.machineCode].filter(value => value !== null && value !== undefined).join(' ')},
    {
      accessorKey: 'ticketType',
      header: 'Type',
      cell: ({ getValue }) => <span className="text-xs font-medium">{TICKET_TYPE_LABELS[getValue() as string] ?? getValue() as string}</span>, meta: { filterType: 'select' }},
    {
      accessorKey: 'description',
      header: 'Description',
      cell: ({ getValue }) => <span className="truncate max-w-[200px] block text-sm">{getValue() as string}</span>,
    },
    {
      accessorKey: 'priority',
      header: 'Priority',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />, meta: { filterType: 'select' }},
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />, meta: { filterType: 'select' }},
    {
      id: 'assignedTo',
      header: 'Assigned To',
      cell: ({ row }) => row.original.assignedToName
        ? <span>{row.original.assignedToName}</span>
        : <span className="text-muted-foreground text-sm">Unassigned</span>, accessorFn: (record) => record?.assignedToName},
    {
      accessorKey: 'createdAt',
      header: 'Reported',
      cell: ({ getValue }) => formatDateTime(getValue() as string), meta: { filterType: 'date' }},
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => (
        <Button variant="outline" size="sm" onClick={() => navigate(`/maintenance/tickets/${row.original.id}`)}>
          <Eye className="mr-1 h-3 w-3" />View
        </Button>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Maintenance Tickets"
        description="Track and manage machine maintenance requests"
        breadcrumbs={[{ label: 'Maintenance' }, { label: 'Tickets' }]}
        actions={<Button onClick={() => navigate('/maintenance/tickets/new')}><Plus className="mr-2 h-4 w-4" />New Ticket</Button>}
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <KPICard title="Open Tickets" value={open} icon={Wrench} color="red" />
        <KPICard title="In Progress" value={inProgress} icon={Clock} color="yellow" />
        <KPICard title="Critical Priority" value={critical} icon={AlertTriangle} color="red" />
      </div>

      <DataTable<any, unknown> emptyMessage="No maintenance tickets. Raise one when a machine needs attention." error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<any>(params => maintenanceApi.getTickets({ ...params }))}
        columns={columns}
        data={allTickets}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: Math.ceil(data.total / data.pageSize) } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search by ticket number..."
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
    </div>
  )
}
