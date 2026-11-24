import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { qualityApi } from '@/lib/api'
import { JobCardCombobox } from '@/components/shared/JobCardCombobox'
import { apiMessage } from '@/lib/errors'

const schema = z.object({
  jobCardId: z.string().min(1, 'Job card is required'),
  qty: z.coerce.number().min(1, 'Must be at least 1'),
  description: z.string().min(5, 'Description required'),
})

type FormData = z.infer<typeof schema>

/** New non-conformance report. */
export default function NCRForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { register, handleSubmit, control, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
  })

  const mutation = useMutation({
    mutationFn: (d: FormData) => qualityApi.createNCR(d),
    onSuccess: (saved: { id?: string } | undefined) => {
      qc.invalidateQueries({ queryKey: ['ncrs'] })
      toast({ title: 'NCR created' })
      navigate(saved?.id ? `/quality/ncr/${saved.id}` : '/quality/ncr')
    },
    onError: (error: unknown) => toast({ title: 'Error', description: apiMessage(error), variant: 'destructive' }),
  })

  return (
    <FormPage
      title="New Non-Conformance Report"
      description="Track and resolve quality non-conformances"
      breadcrumbs={[{ label: 'Quality' }, { label: 'NCR', href: '/quality/ncr' }, { label: 'New' }]}
      backTo="/quality/ncr"
      onSubmit={handleSubmit((d) => mutation.mutate(d))}
      saving={mutation.isPending}
      submitLabel="Create NCR"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Job Card" required error={errors.jobCardId?.message}>
          <Controller
            control={control}
            name="jobCardId"
            render={({ field }) => (
              <JobCardCombobox
                value={field.value}
                onChange={(id) => field.onChange(id)}
                placeholder="Select job card..."
              />
            )}
          />
        </FormField>
        <FormField label="Non-conforming Qty" required error={errors.qty?.message}>
          <Input {...register('qty')} type="number" min="1" placeholder="Number of rejected pieces" />
        </FormField>
        <FormField label="Description / Defect Details" required error={errors.description?.message} className="md:col-span-2">
          <Textarea {...register('description')} rows={3} placeholder="Describe the non-conformance in detail..." />
        </FormField>
      </div>
    </FormPage>
  )
}
