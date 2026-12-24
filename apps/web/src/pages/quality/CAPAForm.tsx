import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { qualityApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { DateInput } from '@/components/ui/date-input'

const schema = z.object({
  rootCause: z.string().min(5, 'Root cause is required'),
  correctiveAction: z.string().min(5, 'Corrective action is required'),
  preventiveAction: z.string().optional(),
  dueDate: z.string().optional(),
})

type FormData = z.infer<typeof schema>

/** New CAPA. */
export default function CAPAForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { register, handleSubmit, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
  })

  const mutation = useMutation({
    mutationFn: (d: FormData) => qualityApi.createCAPA(d),
    onSuccess: (saved: { id?: string } | undefined) => {
      qc.invalidateQueries({ queryKey: ['capas'] })
      toast({ title: 'CAPA created' })
      navigate(saved?.id ? `/quality/capa/${saved.id}` : '/quality/capa')
    },
    onError: (error: unknown) => toast({ title: 'Error', description: apiMessage(error), variant: 'destructive' }),
  })

  return (
    <FormPage
      title="New CAPA"
      description="Corrective and Preventive Actions"
      breadcrumbs={[{ label: 'Quality' }, { label: 'CAPA', href: '/quality/capa' }, { label: 'New' }]}
      backTo="/quality/capa"
      onSubmit={handleSubmit((d) => mutation.mutate(d))}
      saving={mutation.isPending}
      submitLabel="Create CAPA"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Root Cause" required error={errors.rootCause?.message} className="md:col-span-2">
          <Textarea {...register('rootCause')} rows={2} placeholder="What caused this non-conformance?" />
        </FormField>
        <FormField label="Corrective Action" required error={errors.correctiveAction?.message} className="md:col-span-2">
          <Textarea {...register('correctiveAction')} rows={2} placeholder="Immediate action taken to fix the problem..." />
        </FormField>
        <FormField label="Preventive Action" error={errors.preventiveAction?.message} className="md:col-span-2">
          <Textarea {...register('preventiveAction')} rows={2} placeholder="Actions to prevent recurrence..." />
        </FormField>
        <FormField label="Due Date" error={errors.dueDate?.message}>
          <DateInput {...register('dueDate')} />
        </FormField>
      </div>
    </FormPage>
  )
}
