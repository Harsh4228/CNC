import { useEffect } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { errorText } from '@/lib/errors'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { hrApi } from '@/lib/api'
import { useToast } from '@/components/ui/use-toast'
import { EmployeeCombobox } from '@/components/shared/EmployeeCombobox'
import { DateInput } from '@/components/ui/date-input'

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

/** Add (/hr/training/new) or change (/hr/training/:id/edit) a training record. */
export default function TrainingRecordForm() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { toast } = useToast()

  const form = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { employeeId: '', trainingType: '', topic: '', conductedBy: '', conductedAt: '', validUntil: '' },
  })
  const { data: existing } = useQuery({ queryKey: ['training-record', id], enabled: !!id, queryFn: () => hrApi.getTrainingRecord(id as string) })
  useEffect(() => {
    if (!existing) return
    form.reset({
      employeeId: existing.employeeId ?? '', trainingType: existing.trainingType ?? '', topic: existing.topic ?? '', conductedBy: existing.conductedBy ?? '',
      conductedAt: String(existing.conductedAt ?? '').slice(0, 10), validUntil: existing.validUntil ? String(existing.validUntil).slice(0, 10) : '',
    })
  }, [existing, form])

  const createMutation = useMutation({
    mutationFn: (data: FormData) => {
      const body = { ...data, validUntil: data.validUntil || undefined }
      return id ? hrApi.updateTrainingRecord(id, body) : hrApi.createTrainingRecord(body)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['training-records'] })
      queryClient.invalidateQueries({ queryKey: ['training-expiring'] })
      toast({ title: id ? 'Training record saved' : 'Training record added' })
      navigate('/hr/training')
    },
    onError: (e) => toast({ title: 'Not saved', description: errorText(e), variant: 'destructive' }),
  })

  return (
    <FormPage
      title={id ? 'Edit Training Record' : 'Add Training Record'}
      description="Log a completed training or certification"
      breadcrumbs={[{ label: 'HR' }, { label: 'Training Records', href: '/hr/training' }, { label: id ? 'Edit' : 'New' }]}
      backTo="/hr/training"
      onSubmit={form.handleSubmit((d) => createMutation.mutate(d))}
      saving={createMutation.isPending}
      submitLabel={id ? 'Save changes' : 'Save Record'}
    >
      <div className="space-y-4">
        <FormField label="Employee" required error={form.formState.errors.employeeId?.message}>
          <EmployeeCombobox addNew value={form.watch('employeeId') ?? ''} onChange={(v) => form.setValue('employeeId', v, { shouldValidate: true })} />
        </FormField>
        <FormField label="Training Type" required error={form.formState.errors.trainingType?.message}>
          <Select value={form.watch('trainingType') || undefined} onValueChange={(v) => form.setValue('trainingType', v, { shouldValidate: true })}>
            <SelectTrigger aria-label="Training type"><SelectValue placeholder="Select type" /></SelectTrigger>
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
            <DateInput {...form.register('conductedAt')} />
          </FormField>
          <FormField label="Valid Until" error={form.formState.errors.validUntil?.message}>
            <DateInput {...form.register('validUntil')} />
          </FormField>
        </div>
      </div>
    </FormPage>
  )
}
