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
import { MachineCombobox } from '@/components/shared/MachineCombobox'

const schema = z.object({
  machineId: z.string().min(1, 'Machine is required'),
  pmType: z.string().min(1, 'PM type is required'),
  basis: z.enum(['DAYS', 'RUNNING_HOURS']),
  frequencyDays: z.coerce.number().int('Whole days').min(1, 'Must be >= 1'),
  frequencyHours: z.coerce.number().int('Whole hours').min(1, 'Must be >= 1').optional().or(z.literal('').transform(() => undefined)),
  nextDueAt: z.string().min(1, 'Next due date is required'),
}).refine(d => d.basis === 'DAYS' || !!d.frequencyHours, { message: 'Enter the running hours between PMs', path: ['frequencyHours'] })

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

  const { register, handleSubmit, control, watch, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { basis: 'DAYS' },
  })
  const byHours = watch('basis') === 'RUNNING_HOURS'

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
              <MachineCombobox addNew value={field.value} onChange={field.onChange} />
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
        <FormField label="Due by" required className="md:col-span-2"
          hint={byHours ? 'Hours come from the machine connection when the machine reports, otherwise from the machining time on the tablets.' : undefined}>
          <Controller
            control={control}
            name="basis"
            render={({ field }) => (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Due by">
                {([['DAYS', 'Calendar days', 'Every N days'], ['RUNNING_HOURS', 'Running hours', 'Every N hours the machine ran']] as const).map(([value, label, help]) => (
                  <button key={value} type="button" role="radio" aria-checked={field.value === value} onClick={() => field.onChange(value)}
                    className={`rounded-md border-2 p-3 text-left text-sm ${field.value === value ? 'border-primary bg-primary/5' : 'border-border hover:border-muted-foreground'}`}>
                    <span className="block font-semibold">{label}</span>
                    <span className="text-xs text-muted-foreground">{help}</span>
                  </button>
                ))}
              </div>
            )}
          />
        </FormField>
        {byHours && (
          <FormField label="Every (running hours)" required error={errors.frequencyHours?.message}>
            <Input {...register('frequencyHours')} type="number" min="1" step="1" placeholder="e.g. 500" />
          </FormField>
        )}
        <FormField label={byHours ? 'And at least every (days)' : 'Frequency (Days)'} required error={errors.frequencyDays?.message}
          hint={byHours ? 'Due by hours or by this, whichever comes first.' : undefined}>
          <Input {...register('frequencyDays')} type="number" min="1" placeholder={byHours ? 'e.g. 365' : 'e.g. 30'} />
        </FormField>
        <FormField label="Next Due Date" required error={errors.nextDueAt?.message}>
          <Input {...register('nextDueAt')} type="date" />
        </FormField>
      </div>
    </FormPage>
  )
}
