import { useTableQuery } from '@/hooks/useTableQuery'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, GraduationCap, AlertTriangle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { hrApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'

interface TrainingRecord {
  id: string
  employeeId: string
  trainingType: string
  topic: string
  conductedBy: string
  conductedAt: string
  validUntil?: string
  certificatePath?: string
  employee?: { name: string; code: string; department: string }
  // Computed by the API
  expiryStatus?: 'NO_EXPIRY' | 'EXPIRED' | 'EXPIRING' | 'VALID'
  daysToExpiry?: number | null
}

// Expiry status and days-to-expiry are computed by the API; this only maps them to a badge.
function getExpiryStatus(r: TrainingRecord): { label: string; variant: string } {
  switch (r.expiryStatus) {
    case 'EXPIRED': return { label: 'Expired', variant: 'destructive' }
    case 'EXPIRING': return { label: `Expires in ${r.daysToExpiry ?? 0}d`, variant: 'warning' }
    case 'VALID': return { label: 'Valid', variant: 'success' }
    default: return { label: 'No Expiry', variant: 'secondary' }
  }
}

export default function TrainingRecords() {
  const tableQuery = useTableQuery('pages-hr-training-records')


  const navigate = useNavigate()
  const search = tableQuery.tableProps.serverQuery.search
  const setSearch = (search: string) => tableQuery.tableProps.onQueryChange({ ...tableQuery.tableProps.serverQuery, search, page: 1 })
  const [expiryFilter, setExpiryFilter] = useState('ALL')

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['training-records', expiryFilter, ...tableQuery.queryKey],
    queryFn: () => hrApi.getTrainingRecords({ expiryFilter, ...tableQuery.params }),
  })

  const { data: expiring } = useQuery({
    queryKey: ['training-expiring'],
    queryFn: () => hrApi.getExpiringTraining(),
  })

  const records: TrainingRecord[] = data?.items || []

  const columns: ColumnDef<TrainingRecord>[] = [
    {
      id: 'employee',
      header: 'Employee',
      cell: ({ row }) => (
        <div>
          <div className="font-medium">{row.original.employee?.name || '-'}</div>
          <div className="text-xs text-muted-foreground">{row.original.employee?.department}</div>
        </div>
      ), accessorFn: (record) => [record?.employee?.name, record?.employee?.department].filter(value => value !== null && value !== undefined).join(' ')},
    { accessorKey: 'trainingType', header: 'Type' , meta: { filterType: 'select' }},
    { accessorKey: 'topic', header: 'Topic' },
    { accessorKey: 'conductedBy', header: 'Conducted By' },
    {
      accessorKey: 'conductedAt',
      header: 'Date',
      cell: ({ row }) => formatDate(row.original.conductedAt), meta: { filterType: 'date' }},
    {
      accessorKey: 'validUntil',
      header: 'Valid Until',
      cell: ({ row }) => {
        const { label, variant } = getExpiryStatus(row.original)
        return (
          <div className="space-y-1">
            <div className="text-sm">{row.original.validUntil ? formatDate(row.original.validUntil) : '—'}</div>
            <Badge variant={variant as any} className="text-xs">{label}</Badge>
          </div>
        )
      }, meta: { filterType: 'date' }},
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Training Records"
        description="Employee training history and certification tracking"
        actions={
          <Button onClick={() => navigate('/hr/training/new')}>
            <Plus className="mr-2 h-4 w-4" /> Add Training Record
          </Button>
        }
      />

      {expiring && expiring.length > 0 && (
        <Card className="border-yellow-300 bg-yellow-50">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-yellow-800 text-sm">
              <AlertTriangle className="h-4 w-4" />
              {expiring.length} training record(s) expiring within 30 days
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-2">
              {expiring.slice(0, 5).map((r: any) => (
                <Badge key={r.id} variant="outline" className="border-yellow-500 text-yellow-800">
                  {r.topic}{r.employee?.name ? ` — ${r.employee.name}` : ''}{r.daysToExpiry != null ? ` (${r.daysToExpiry}d)` : ''}
                </Badge>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="flex gap-3">
        <Input
          placeholder="Search by employee or topic..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-xs"
        />
        <Select value={expiryFilter} onValueChange={setExpiryFilter}>
          <SelectTrigger className="w-40">
            <SelectValue placeholder="Filter" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Records</SelectItem>
            <SelectItem value="EXPIRING">Expiring Soon</SelectItem>
            <SelectItem value="EXPIRED">Expired</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<TrainingRecord>(params => hrApi.getTrainingRecords({ expiryFilter, ...params }))}
        columns={columns}
        data={records}
        isLoading={isLoading}
        pagination={{ page: data?.page ?? tableQuery.params.page, limit: data?.pageSize ?? 20, total: data?.total ?? 0, totalPages: Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 20)) }}
        {...tableQuery.tableProps}
      />

    </div>
  )
}
