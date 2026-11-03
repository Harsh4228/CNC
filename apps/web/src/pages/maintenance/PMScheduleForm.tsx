import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { WithAdd } from '@/components/shared/AddNewButton'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { maintenanceApi, masterApi } from '@/lib/api'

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

/** New PM schedule (/maintenance/pm-schedule/new). */
export default function PMScheduleForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { data: machinesData, isLoading: machinesLoading } = useQuery({
    queryKey: ['machines-list'],
    queryFn: () => masterApi.getMachines({ page: 1, limit: 100 }),
  })

  const { register, handleSubmit, control, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
  })

  const createMutation = useMutation({
    mutationFn: maintenanceApi.createPMSchedule,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pm-schedules'] })
      toast({ title: 'PM Schedule created' })
      navigate('/maintenance/pm-schedule')
    },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  return (
    <FormPage
      title="New PM Schedule"
      description="Preventive maintenance schedules and tracking"
      breadcrumbs={[{ label: 'Maintenance' }, { label: 'PM Schedule', href: '/maintenance/pm-schedule' }, { label: 'New' }]}
      backTo="/maintenance/pm-schedule"
      onSubmit={handleSubmit((d) => createMutation.mutate(d))}
      saving={createMutation.isPending}
      submitLabel="Create"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Machine" required error={errors.machineId?.message} className="md:col-span-2">
          <Controller
            control={control}
            name="machineId"
            render={({ field }) => (
              <WithAdd entity="machine">
              <Select value={field.value} onValueChange={field.onChange} disabled={machinesLoading}>
                <SelectTrigger><SelectValue placeholder={machinesLoading ? 'Loading machines…' : 'Select machine'} /></SelectTrigger>
                <SelectContent>
                  {(machinesData?.items ?? []).map((m: any) => (
                    <SelectItem key={m.id} value={m.id}>{m.code} — {m.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              </WithAdd>
            )}
          />
        </FormField>
        <FormField label="PM Task Type" required error={errors.pmType?.message} className="md:col-span-2">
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
      </div>
    </FormPage>
  )
}
