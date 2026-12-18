import { useState } from 'react'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, CheckCircle, AlertTriangle, Calendar, Wrench } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { KPICard } from '@/components/shared/KPICard'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { maintenanceApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import { cn } from '@/lib/utils'

export default function PMSchedule() {
  const tableQuery = useTableQuery('pages-maintenance-pmschedule')


  const navigate = useNavigate()
  const qc = useQueryClient()
  const [completeId, setCompleteId] = useState<string | null>(null)

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['pm-schedules', ...tableQuery.queryKey],
    queryFn: () => maintenanceApi.getPMSchedules({ ...tableQuery.params }),
  })

  const completeMutation = useMutation({
    mutationFn: (id: string) => maintenanceApi.completePM(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pm-schedules'] })
      toast({ title: 'PM completed, next date scheduled' })
      setCompleteId(null)
    },
  })

  const allPMs: any[] = data?.items ?? []
  // Due-date flags and KPI counts are computed by the API
  const overdue: number = data?.summary?.overdue ?? 0
  const dueThisWeek: number = data?.summary?.dueThisWeek ?? 0
  const totalSchedules: number = data?.summary?.total ?? data?.total ?? allPMs.length

  const columns: ColumnDef<any>[] = [
    {
      id: 'machine',
      header: 'Machine',
      cell: ({ row }) => (row.original as any).machineName ?? <span className="text-muted-foreground">—</span>,
    },
    {
      accessorKey: 'pmType',
      header: 'PM Task',
      cell: ({ getValue }) => <span className="text-sm font-medium">{getValue() as string}</span>, meta: { filterType: 'select' }},
    {
      accessorKey: 'frequencyDays',
      header: 'Frequency',
      cell: ({ row }) => row.original.basis === 'RUNNING_HOURS'
        ? <span>Every {row.original.frequencyHours} running h<span className="block text-xs text-muted-foreground">or {row.original.frequencyDays} days</span></span>
        : `Every ${row.original.frequencyDays} days`,
      meta: { filterType: 'number' }},
    {
      id: 'hoursRun',
      header: 'Hours run',
      accessorFn: (r) => r.hours?.hoursRun ?? null,
      // Running-hours schedules: hours since the last PM, hours left, and where the hours come from
      cell: ({ row }) => {
        const h = row.original.hours
        if (!h) return <span className="text-muted-foreground">—</span>
        return (
          <div className="min-w-[8rem] text-sm">
            <span className={cn('font-medium', h.isOverdue ? 'text-red-600' : h.isDueSoon ? 'text-yellow-600' : '')}>
              {h.hoursRun} / {h.everyHours} h
            </span>
            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
              <div className={cn('h-full rounded-full', h.isOverdue ? 'bg-red-500' : h.isDueSoon ? 'bg-yellow-500' : 'bg-emerald-500')} style={{ width: `${h.percentUsed}%` }} />
            </div>
            <span className="text-xs text-muted-foreground">
              {h.isOverdue ? 'Hours used up' : `${h.hoursLeft} h left`} · {h.source === 'MACHINE' ? 'from the machine' : 'from tablet timers'}
            </span>
          </div>
        )
      },
    },
    {
      accessorKey: 'lastDoneAt',
      header: 'Last Done',
      cell: ({ getValue }) => getValue() ? formatDate(getValue() as string) : <span className="text-muted-foreground text-sm">Never</span>, meta: { filterType: 'date' }},
    {
      accessorKey: 'nextDueAt',
      header: 'Next Due',
      cell: ({ getValue, row }) => {
        const d = getValue() as string
        // Overdue by date or by running hours (the API decides)
        const od = !!row.original.isOverdue
        const days: number | null = row.original.daysUntilDue ?? null
        return (
          <span className={cn('font-medium', od ? 'text-red-600' : days !== null && days <= 7 ? 'text-yellow-600' : '')}>
            {d ? formatDate(d) : '—'}
            {od && <AlertTriangle className="ml-1 inline h-3 w-3" />}
          </span>
        )
      }, meta: { filterType: 'date' }},
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => (
        <Button variant="outline" size="sm" onClick={() => setCompleteId(row.original.id)}>
          <CheckCircle className="mr-1 h-3 w-3" />Mark Done
        </Button>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="PM Schedule"
        description="Preventive maintenance schedules and tracking"
        breadcrumbs={[{ label: 'Maintenance' }, { label: 'PM Schedule' }]}
        actions={<Button onClick={() => navigate('/maintenance/pm-schedule/new')}><Plus className="mr-2 h-4 w-4" />New PM Task</Button>}
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <KPICard title="Overdue" value={overdue} icon={AlertTriangle} color="red" />
        <KPICard title="Due This Week" value={dueThisWeek} icon={Calendar} color="yellow" />
        <KPICard title="Total Schedules" value={totalSchedules} icon={Wrench} color="blue" />
      </div>

      <DataTable emptyMessage="No preventive maintenance planned yet. Add a schedule for a machine." error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<any>(params => maintenanceApi.getPMSchedules({ ...params }))}
        columns={columns}
        data={allPMs}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: Math.ceil(data.total / data.pageSize) } : undefined}
        {...tableQuery.tableProps}
      />

      <ConfirmDialog
        open={!!completeId}
        onOpenChange={(o) => !o && setCompleteId(null)}
        title="Mark PM as Completed"
        description="This updates the last done date and the next due date. For running-hours schedules the hours count again from zero."
        onConfirm={() => completeId && completeMutation.mutate(completeId)}
        isLoading={completeMutation.isPending}
        confirmLabel="Mark Complete"
      />
    </div>
  )
}
