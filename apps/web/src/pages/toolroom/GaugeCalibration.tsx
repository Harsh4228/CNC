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
import { masterApi, toolroomApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'

export default function GaugeCalibration() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)

  const { data: gauges, isLoading } = useQuery({
    queryKey: ['gauges-cal', page],
    queryFn: () => masterApi.getGauges({ page, limit: 20 }),
  })

  const calibrateMutation = useMutation({
    mutationFn: (gaugeId: string) => toolroomApi.recordCalibration(gaugeId, {
      calibrationDate: new Date().toISOString(),
      result: 'PASS',
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['gauges-cal'] }); toast({ title: 'Calibration recorded' }) },
  })

  const columns: ColumnDef<any>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'type', header: 'Type' },
    { accessorKey: 'range', header: 'Range' },
    { accessorKey: 'lastCalibratedAt', header: 'Last Calibrated', cell: ({ getValue }) => getValue() ? formatDate(getValue() as string) : '—' },
    { accessorKey: 'nextCalibrationDue', header: 'Due Date', cell: ({ getValue }) => getValue() ? formatDate(getValue() as string) : '—' },
    { accessorKey: 'calibrationStatus', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <Button variant="outline" size="sm" onClick={() => calibrateMutation.mutate(row.original.id)}>
          <CheckCircle className="mr-1 h-3 w-3" />Record Calibration
        </Button>
      ),
    },
  ]

  const dueGauges = (gauges?.items || []).filter((g: any) => g.calibrationStatus === 'OVERDUE' || g.calibrationStatus === 'DUE_SOON')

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
          <TabsTrigger value="due">Due for Calibration ({dueGauges.length})</TabsTrigger>
          <TabsTrigger value="log">Calibration Log</TabsTrigger>
        </TabsList>
        <TabsContent value="all" className="mt-4">
          <DataTable columns={columns} data={gauges?.items || []} isLoading={isLoading} onPageChange={setPage} />
        </TabsContent>
        <TabsContent value="due" className="mt-4">
          <DataTable columns={columns} data={dueGauges} emptyMessage="No gauges due for calibration" />
        </TabsContent>
        <TabsContent value="log" className="mt-4">
          <p className="text-muted-foreground text-sm">Calibration history log will appear here</p>
        </TabsContent>
      </Tabs>
    </div>
  )
}
