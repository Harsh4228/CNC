import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, AlertTriangle, Shield } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { KPICard } from '@/components/shared/KPICard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { safetyApi } from '@/lib/api'
import { useToast } from '@/components/ui/use-toast'
import { formatDate } from '@/lib/utils'

interface SafetyIncident {
  id: string
  incidentNo: string
  incidentType: string
  severity: string
  description: string
  occurredAt: string
  reportedBy?: string
  correctiveAction?: string
  status: string
  machineId?: string
  employeeId?: string
}

const INCIDENT_TYPES = ['INJURY', 'NEAR_MISS', 'PROPERTY_DAMAGE', 'FIRE', 'CHEMICAL']

export default function SafetyIncidents() {
  const del = usePermanentDelete('safety-incidents', { document: true })
  const tableQuery = useTableQuery('pages-safety-safety-incidents')


  const navigate = useNavigate()
  const search = tableQuery.tableProps.serverQuery.search
  const setSearch = (search: string) => tableQuery.tableProps.onQueryChange({ ...tableQuery.tableProps.serverQuery, search, page: 1 })
  const [typeFilter, setTypeFilter] = useState('ALL')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const queryClient = useQueryClient()
  const { toast } = useToast()

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['safety-incidents', typeFilter, statusFilter, ...tableQuery.queryKey],
    queryFn: () => safetyApi.getIncidents({ ...(typeFilter !== 'ALL' && { type: typeFilter }), ...(statusFilter !== 'ALL' && { status: statusFilter }), ...tableQuery.params }),
  })

  const closeMutation = useMutation({
    mutationFn: (id: string) => safetyApi.closeIncident(id, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['safety-incidents'] })
      toast({ title: 'Incident closed' })
    },
  })

  const incidents: SafetyIncident[] = data?.items || []
  // Register-wide KPI counts are computed by the API (not from the current page)
  const openCount = data?.summary?.open ?? 0
  const nearMisses = data?.summary?.nearMisses ?? 0
  const critical = data?.summary?.critical ?? 0

  const severityColor = (s: string) => {
    if (s === 'CRITICAL') return 'text-red-700 bg-red-100 border-red-300'
    if (s === 'HIGH') return 'text-orange-700 bg-orange-100 border-orange-300'
    if (s === 'MEDIUM') return 'text-yellow-700 bg-yellow-100 border-yellow-300'
    return 'text-green-700 bg-green-100 border-green-300'
  }

  const columns: ColumnDef<SafetyIncident>[] = [
    {
      accessorKey: 'incidentNo', header: 'Incident #',
      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span>,
    },
    {
      accessorKey: 'incidentType',
      header: 'Type',
      cell: ({ row }) => (
        <span className={`inline-flex items-center rounded-md border px-2 py-1 text-xs font-medium ${severityColor(row.original.severity)}`}>
          {row.original.incidentType.replace('_', ' ')}
        </span>
      ), meta: { filterType: 'select' }},
    {
      accessorKey: 'severity',
      header: 'Severity',
      cell: ({ row }) => (
        <span className={`inline-flex items-center rounded-md border px-2 py-1 text-xs font-bold ${severityColor(row.original.severity)}`}>
          {row.original.severity}
        </span>
      ),
    },
    {
      accessorKey: 'description', header: 'Description',
      cell: ({ getValue }) => <span className="line-clamp-2 max-w-xs text-sm">{getValue() as string}</span>,
    },
    {
      accessorKey: 'occurredAt', header: 'Date',
      cell: ({ getValue }) => formatDate(getValue() as string), meta: { filterType: 'date' }},
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> , meta: { filterType: 'select' }},
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        row.original.status !== 'CLOSED' ? (
          <Button size="sm" variant="outline" onClick={() => closeMutation.mutate(row.original.id)}>
            Close
          </Button>
        ) : null
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Safety Incidents"
        description="Incident and near-miss reporting, tracking and corrective actions"
        breadcrumbs={[{ label: 'Safety' }, { label: 'Incidents' }]}
        actions={
          <Button onClick={() => navigate('/safety/incidents/new')} className="bg-orange-600 hover:bg-orange-700">
            <Plus className="mr-2 h-4 w-4" /> Report Incident
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <KPICard title="Open Incidents" value={openCount} icon={AlertTriangle} color="red" />
        <KPICard title="Near Misses" value={nearMisses} icon={AlertTriangle} color="yellow" />
        <KPICard title="Critical" value={critical} icon={Shield} color="red" />
      </div>

      <div className="flex gap-3 flex-wrap">
        <Input
          placeholder="Search incidents..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-xs"
        />
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-40"><SelectValue placeholder="Type" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Types</SelectItem>
            {INCIDENT_TYPES.map((t) => (
              <SelectItem key={t} value={t}>{t.replace('_', ' ')}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-40"><SelectValue placeholder="Status" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Status</SelectItem>
            <SelectItem value="OPEN">Open</SelectItem>
            <SelectItem value="INVESTIGATING">Investigating</SelectItem>
            <SelectItem value="CLOSED">Closed</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <DataTable emptyMessage="No safety incidents recorded. Report one when it happens." error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<SafetyIncident>(params => safetyApi.getIncidents({ ...(typeFilter !== 'ALL' && { type: typeFilter }), ...(statusFilter !== 'ALL' && { status: statusFilter }), ...params }))}
        columns={columns}
        data={incidents}
        isLoading={isLoading}
        pagination={{ page: data?.page ?? tableQuery.params.page, limit: data?.pageSize ?? 20, total: data?.total ?? 0, totalPages: Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 20)) }}
        {...tableQuery.tableProps}
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
    </div>
  )
}
