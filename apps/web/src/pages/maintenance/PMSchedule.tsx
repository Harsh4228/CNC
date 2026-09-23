import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, CheckCircle, AlertTriangle, Calendar, Wrench } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { KPICard } from '@/components/shared/KPICard'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { maintenanceApi, masterApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import { cn } from '@/lib/utils'

const schema = z.object({
  machineId: z.string().min(1, 'Machine is required'),
  pmType: z.string().min(1, 'PM type is required'),
  frequencyDays: z.coerce.number().min(1, 'Must be >= 1'),
  nextDueAt: z.string().min(1, 'Next due date is required'),
})

type FormData = z.infer<typeof schema>

const PM_TYPE_PRESETS = [
  'Lubrication Check',
  'Hydraulic Oil Check',
  'Coolant Level Check',
  'Belt Tension Check',
  'Filter Cleaning',
  'Spindle Inspection',
  'Chuck Cleaning',
  'Way Cover Inspection',
  'Chip Removal',
  'Calibration',
]

export default function PMSchedule() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [modalOpen, setModalOpen] = useState(false)
  const [completeId, setCompleteId] = useState<string | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['pm-schedules', page],
    queryFn: () => maintenanceApi.getPMSchedules({ page, pageSize: 20 }),
  })

  const { data: machinesData } = useQuery({
    queryKey: ['machines-list'],
    queryFn: () => masterApi.getMachines({ page: 1, limit: 100 }),
  })

  const { register, handleSubmit, reset, control, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
  })

  const createMutation = useMutation({
    mutationFn: maintenanceApi.createPMSchedule,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pm-schedules'] })
      toast({ title: 'PM Schedule created' })
      setModalOpen(false)
      reset()
    },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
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
      cell: ({ getValue }) => <span className="text-sm font-medium">{getValue() as string}</span>,
    },
    {
      accessorKey: 'frequencyDays',
      header: 'Frequency',
      cell: ({ getValue }) => `Every ${getValue()} days`,
    },
    {
      accessorKey: 'lastDoneAt',
      header: 'Last Done',
      cell: ({ getValue }) => getValue() ? formatDate(getValue() as string) : <span className="text-muted-foreground text-sm">Never</span>,
    },
    {
      accessorKey: 'nextDueAt',
      header: 'Next Due',
      cell: ({ getValue, row }) => {
        const d = getValue() as string
        const od = !!row.original.isOverdue
        const days: number | null = row.original.daysUntilDue ?? null
        return (
          <span className={cn('font-medium', od ? 'text-red-600' : days !== null && days <= 7 ? 'text-yellow-600' : '')}>
            {d ? formatDate(d) : '—'}
            {od && <AlertTriangle className="ml-1 inline h-3 w-3" />}
          </span>
        )
      },
    },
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
        actions={<Button onClick={() => setModalOpen(true)}><Plus className="mr-2 h-4 w-4" />New PM Task</Button>}
      />

      <div className="grid grid-cols-3 gap-4">
        <KPICard title="Overdue" value={overdue} icon={AlertTriangle} color="red" />
        <KPICard title="Due This Week" value={dueThisWeek} icon={Calendar} color="yellow" />
        <KPICard title="Total Schedules" value={totalSchedules} icon={Wrench} color="blue" />
      </div>

      <DataTable
        columns={columns}
        data={allPMs}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: Math.ceil(data.total / data.pageSize) } : undefined}
        onPageChange={setPage}
      />

      <Modal
        open={modalOpen}
        onOpenChange={(o) => { setModalOpen(o); if (!o) reset() }}
        title="New PM Schedule"
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button onClick={handleSubmit((d) => createMutation.mutate(d))} disabled={createMutation.isPending}>
              {createMutation.isPending ? 'Creating...' : 'Create'}
            </Button>
          </>
        }
      >
        <form className="grid grid-cols-2 gap-4">
          <FormField label="Machine" required error={errors.machineId?.message} className="col-span-2">
            <Controller
              control={control}
              name="machineId"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue placeholder="Select machine" /></SelectTrigger>
                  <SelectContent>
                    {(machinesData?.items ?? []).map((m: any) => (
                      <SelectItem key={m.id} value={m.id}>{m.code} — {m.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label="PM Task Type" required error={errors.pmType?.message} className="col-span-2">
            <Controller
              control={control}
              name="pmType"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue placeholder="Select or type PM task" /></SelectTrigger>
                  <SelectContent>
                    {PM_TYPE_PRESETS.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label="Frequency (Days)" required error={errors.frequencyDays?.message}>
            <Input {...register('frequencyDays')} type="number" min="1" placeholder="e.g. 30" />
          </FormField>
          <FormField label="Next Due Date" required error={errors.nextDueAt?.message}>
            <Input {...register('nextDueAt')} type="date" />
          </FormField>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!completeId}
        onOpenChange={(o) => !o && setCompleteId(null)}
        title="Mark PM as Completed"
        description="This will update the last done date and auto-calculate the next due date based on frequency."
        onConfirm={() => completeId && completeMutation.mutate(completeId)}
        isLoading={completeMutation.isPending}
        confirmLabel="Mark Complete"
      />
    </div>
  )
}
