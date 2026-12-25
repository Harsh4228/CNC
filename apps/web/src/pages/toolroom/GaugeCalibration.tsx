import { Link } from 'react-router-dom'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { CheckCircle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from '@/components/ui/use-toast'
import { toolroomApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'

/** Row from GET /toolroom/gauges — dueState / daysUntilDue are computed by the API. */
type GaugeRow = {
  id: string
  code: string
  name: string
  gaugeType?: string | null
  rangeMin?: string | null
  rangeMax?: string | null
  rangeText?: string | null
  serialNo?: string | null
  make?: string | null
  leastCount?: string | null
  lastCalibratedAt?: string | null
  nextCalibrationDue?: string | null
  calibrationStatus: string
  dueState: 'OVERDUE' | 'DUE_SOON' | 'IN_CALIBRATION' | 'VALID'
  daysUntilDue: number | null
}

type CalibrationRow = {
  id: string
  gaugeCode?: string | null
  gaugeName?: string | null
  calibrationDate: string
  doneBy?: string | null
  certificateNo?: string | null
  validUntil?: string | null
  result: 'PASS' | 'FAIL'
}

export default function GaugeCalibration() {
  const tableQuery = useTableQuery('pages-toolroom-gauge-calibration-3')


  const qc = useQueryClient()

  const { data: gauges, isLoading , error: tableReadError0, refetch: retryReadTable0 } = useQuery({
    queryKey: ['gauges-cal'],
    queryFn: () => toolroomApi.getGauges(),
  })

  const { data: dueGauges , error: tableReadError1, refetch: retryReadTable1 } = useQuery({
    queryKey: ['gauges-cal', 'due'],
    queryFn: () => toolroomApi.getDueCalibrations(),
  })

  const { data: logs, isLoading: logsLoading , error: tableError2, refetch: retryTable2 } = useQuery({
    queryKey: ['gauges-cal', 'log', ...tableQuery.queryKey],
    queryFn: () => toolroomApi.getCalibrationLogs({ ...tableQuery.params }),
  })

  const calibrateMutation = useMutation({
    mutationFn: (gaugeId: string) => toolroomApi.recordCalibration(gaugeId, {
      calibrationDate: new Date().toISOString(),
      result: 'PASS',
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['gauges-cal'] }); toast({ title: 'Calibration recorded' }) },
    onError: (e: unknown) => toast({ title: 'Error', description: apiMessage(e), variant: 'destructive' }),
  })

  const columns: ColumnDef<GaugeRow>[] = [
    { accessorKey: 'code', header: 'Instrument ID', cell: ({ row }) => <Link to={`/master/gauges/${row.original.id}`} className="whitespace-nowrap font-mono hover:underline">{row.original.code}</Link> },
    { id: 'desc', header: 'Description', accessorFn: (g) => g.gaugeType || g.name, cell: ({ getValue }) => (getValue() as string) || '—', meta: { filterType: 'select' } },
    { accessorKey: 'serialNo', header: 'Serial no.', cell: ({ getValue }) => <span className="font-mono text-xs">{(getValue() as string) || '—'}</span> },
    { accessorKey: 'make', header: 'Make', cell: ({ getValue }) => (getValue() as string) || '—', meta: { filterType: 'select' } },
    {
      // The register's range as written; older instruments may only have the from / to numbers
      id: 'range', header: 'Range',
      accessorFn: (g) => g.rangeText || (g.rangeMin != null || g.rangeMax != null ? `${g.rangeMin ?? ''}-${g.rangeMax ?? ''}` : ''),
      cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'leastCount', header: 'Least count', cell: ({ getValue }) => (getValue() != null ? Number(getValue()) : '—') },
    { accessorKey: 'lastCalibratedAt', header: 'Last Calibrated', cell: ({ getValue }) => getValue() ? formatDate(getValue() as string) : '—' , meta: { filterType: 'date' }},
    {
      accessorKey: 'nextCalibrationDue', header: 'Due Date',
      cell: ({ row }) => row.original.nextCalibrationDue
        ? (
          <span>
            {formatDate(row.original.nextCalibrationDue)}
            {row.original.daysUntilDue != null && (
              <span className="ml-1 text-xs text-muted-foreground">
                ({row.original.daysUntilDue < 0 ? `${-row.original.daysUntilDue}d overdue` : `${row.original.daysUntilDue}d`})
              </span>
            )}
          </span>
        )
        : '—', meta: { filterType: 'date' }},
    { accessorKey: 'dueState', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <Button variant="outline" size="sm" onClick={() => calibrateMutation.mutate(row.original.id)} disabled={calibrateMutation.isPending}>
          <CheckCircle className="mr-1 h-3 w-3" />Record Calibration
        </Button>
      ),
    },
  ]

  const logColumns: ColumnDef<CalibrationRow>[] = [
    { id: 'gauge', header: 'Gauge', cell: ({ row }) => <span className="font-mono">{row.original.gaugeCode ?? '—'}</span> , accessorFn: (record) => record?.gaugeCode},
    { accessorKey: 'gaugeName', header: 'Name', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'calibrationDate', header: 'Calibrated On', cell: ({ getValue }) => formatDate(getValue() as string) , meta: { filterType: 'date' }},
    { accessorKey: 'validUntil', header: 'Valid Until', cell: ({ getValue }) => getValue() ? formatDate(getValue() as string) : '—' , meta: { filterType: 'date' }},
    { accessorKey: 'certificateNo', header: 'Certificate', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'doneBy', header: 'Done By', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'result', header: 'Result', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> , meta: { filterType: 'select' }},
  ]

  const allGauges: GaugeRow[] = gauges ?? []
  const due: GaugeRow[] = dueGauges ?? []

  return (
    <div>
      <Tabs defaultValue="all">
      <PageHeader
        title="Gauge Calibration"
        description="Manage measuring instrument calibration"
        breadcrumbs={[{ label: 'Tool Room' }, { label: 'Gauges' }]}
        tabs={<TabsList>
        <TabsTrigger value="all">All Gauges</TabsTrigger>
        <TabsTrigger value="due">Due for Calibration ({due.length})</TabsTrigger>
        <TabsTrigger value="log">Calibration Log</TabsTrigger>
        </TabsList>}
      />

        <TabsContent value="all" className="mt-4">
          <DataTable error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-toolroom-gauge-calibration-1" columns={columns} data={allGauges} isLoading={isLoading} />
        </TabsContent>
        <TabsContent value="due" className="mt-4">
          <DataTable error={tableReadError1 ? String(tableReadError1) : undefined} onRetry={() => { void retryReadTable1() }} tableId="pages-toolroom-gauge-calibration-2" columns={columns} data={due} emptyMessage="No gauges due for calibration" />
        </TabsContent>
        <TabsContent value="log" className="mt-4">
          <DataTable error={tableError2 ? String(tableError2) : undefined} onRetry={() => { void retryTable2() }} capabilities={logs?.tableCapabilities} onExport={() => tableQuery.exportAll<CalibrationRow>(params => toolroomApi.getCalibrationLogs({ ...params }))}
            columns={logColumns}
            data={logs?.items ?? []}
            isLoading={logsLoading}
            pagination={logs ? { page: logs.page, limit: logs.pageSize, total: logs.total, totalPages: logs.totalPages } : undefined}
            {...tableQuery.tableProps}
            emptyMessage="No calibrations recorded yet"
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}
