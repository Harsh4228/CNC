import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { WithAdd } from '@/components/shared/AddNewButton'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { hrApi, masterApi } from '@/lib/api'
import { useToast } from '@/components/ui/use-toast'

const schema = z.object({
  employeeId: z.string().min(1, 'Employee required'),
  trainingType: z.string().min(1, 'Training type required'),
  topic: z.string().min(1, 'Topic required'),
  conductedBy: z.string().min(1, 'Conducted by required'),
  conductedAt: z.string().min(1, 'Date required'),
  validUntil: z.string().optional(),
})
type FormData = z.infer<typeof schema>

const TRAINING_TYPES = ['Safety', 'Machine Operation', 'Quality Standards', 'ISO Awareness', 'First Aid', 'SPC/Measurement', 'Soft Skills', 'Other']

/** Add training record (/hr/training/new). */
export default function TrainingRecordForm() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { toast } = useToast()

  const { data: employees, isLoading: employeesLoading } = useQuery({
    queryKey: ['employees-list'],
    queryFn: () => masterApi.getEmployees({ pageSize: 200 }),
  })

  const form = useForm<FormData>({ resolver: zodResolver(schema) })

  const createMutation = useMutation({
    mutationFn: (data: FormData) => hrApi.createTrainingRecord(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['training-records'] })
      toast({ title: 'Training record added' })
      navigate('/hr/training')
    },
    onError: () => toast({ title: 'Failed to save', variant: 'destructive' }),
  })

  return (
    <FormPage
      title="Add Training Record"
      description="Log a completed training or certification"
      breadcrumbs={[{ label: 'HR' }, { label: 'Training Records', href: '/hr/training' }, { label: 'New' }]}
      backTo="/hr/training"
      onSubmit={form.handleSubmit((d) => createMutation.mutate(d))}
      saving={createMutation.isPending}
      submitLabel="Save Record"
    >
      <div className="space-y-4">
        <FormField label="Employee" required error={form.formState.errors.employeeId?.message}>
          <WithAdd entity="employee">
          <Select onValueChange={(v) => form.setValue('employeeId', v)} disabled={employeesLoading}>
            <SelectTrigger><SelectValue placeholder={employeesLoading ? 'Loading employees…' : 'Select employee'} /></SelectTrigger>
            <SelectContent>
              {(employees?.items || []).map((e: any) => (
                <SelectItem key={e.id} value={e.id}>{e.name} ({e.code})</SelectItem>
              ))}
            </SelectContent>
          </Select>
          </WithAdd>
        </FormField>
        <FormField label="Training Type" required error={form.formState.errors.trainingType?.message}>
          <Select onValueChange={(v) => form.setValue('trainingType', v)}>
            <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
            <SelectContent>
              {TRAINING_TYPES.map((t) => (
                <SelectItem key={t} value={t}>{t}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Topic / Subject" required error={form.formState.errors.topic?.message}>
          <Input {...form.register('topic')} placeholder="e.g., CNC Machine Safety Procedures" />
        </FormField>
        <FormField label="Conducted By" required error={form.formState.errors.conductedBy?.message}>
          <Input {...form.register('conductedBy')} placeholder="Trainer name or organization" />
        </FormField>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label="Training Date" required error={form.formState.errors.conductedAt?.message}>
            <Input type="date" {...form.register('conductedAt')} />
          </FormField>
          <FormField label="Valid Until" error={form.formState.errors.validUntil?.message}>
            <Input type="date" {...form.register('validUntil')} />
          </FormField>
        </div>
      </div>
    </FormPage>
  )
}
