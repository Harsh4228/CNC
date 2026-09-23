import { useState } from 'react'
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

/** Row from GET /toolroom/gauges — dueState / daysUntilDue are computed by the API. */
type GaugeRow = {
  id: string
  code: string
  name: string
  gaugeType?: string | null
  rangeMin?: string | null
  rangeMax?: string | null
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
  const qc = useQueryClient()
  const [logPage, setLogPage] = useState(1)

  const { data: gauges, isLoading } = useQuery({
    queryKey: ['gauges-cal'],
    queryFn: () => toolroomApi.getGauges(),
  })

  const { data: dueGauges } = useQuery({
    queryKey: ['gauges-cal', 'due'],
    queryFn: () => toolroomApi.getDueCalibrations(),
  })

  const { data: logs, isLoading: logsLoading } = useQuery({
    queryKey: ['gauges-cal', 'log', logPage],
    queryFn: () => toolroomApi.getCalibrationLogs({ page: logPage, limit: 20 }),
  })

  const calibrateMutation = useMutation({
    mutationFn: (gaugeId: string) => toolroomApi.recordCalibration(gaugeId, {
      calibrationDate: new Date().toISOString(),
      result: 'PASS',
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['gauges-cal'] }); toast({ title: 'Calibration recorded' }) },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const columns: ColumnDef<GaugeRow>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'gaugeType', header: 'Type', cell: ({ getValue }) => (getValue() as string) || '—' },
    {
      id: 'range', header: 'Range',
      cell: ({ row }) => row.original.rangeMin != null || row.original.rangeMax != null
        ? `${row.original.rangeMin ?? '—'} – ${row.original.rangeMax ?? '—'}`
        : '—',
    },
    { accessorKey: 'lastCalibratedAt', header: 'Last Calibrated', cell: ({ getValue }) => getValue() ? formatDate(getValue() as string) : '—' },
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
        : '—',
    },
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
    { id: 'gauge', header: 'Gauge', cell: ({ row }) => <span className="font-mono">{row.original.gaugeCode ?? '—'}</span> },
    { accessorKey: 'gaugeName', header: 'Name', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'calibrationDate', header: 'Calibrated On', cell: ({ getValue }) => formatDate(getValue() as string) },
    { accessorKey: 'validUntil', header: 'Valid Until', cell: ({ getValue }) => getValue() ? formatDate(getValue() as string) : '—' },
    { accessorKey: 'certificateNo', header: 'Certificate', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'doneBy', header: 'Done By', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'result', header: 'Result', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
  ]

  const allGauges: GaugeRow[] = gauges ?? []
  const due: GaugeRow[] = dueGauges ?? []

  return (
    <div>
      <PageHeader
        title="Gauge Calibration"
        description="Manage measuring instrument calibration"
        breadcrumbs={[{ label: 'Tool Room' }, { label: 'Gauges' }]}
      />
      <Tabs defaultValue="all">
        <TabsList>
          <TabsTrigger value="all">All Gauges</TabsTrigger>
          <TabsTrigger value="due">Due for Calibration ({due.length})</TabsTrigger>
          <TabsTrigger value="log">Calibration Log</TabsTrigger>
        </TabsList>
        <TabsContent value="all" className="mt-4">
          <DataTable columns={columns} data={allGauges} isLoading={isLoading} />
        </TabsContent>
        <TabsContent value="due" className="mt-4">
          <DataTable columns={columns} data={due} emptyMessage="No gauges due for calibration" />
        </TabsContent>
        <TabsContent value="log" className="mt-4">
          <DataTable
            columns={logColumns}
            data={logs?.items ?? []}
            isLoading={logsLoading}
            pagination={logs ? { page: logs.page, limit: logs.pageSize, total: logs.total, totalPages: logs.totalPages } : undefined}
            onPageChange={setLogPage}
            emptyMessage="No calibrations recorded yet"
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}
