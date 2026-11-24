import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { qualityApi } from '@/lib/api'
import { JobCardCombobox } from '@/components/shared/JobCardCombobox'
import { apiMessage } from '@/lib/errors'

const schema = z.object({
  jobCardId: z.string().min(1, 'Job card is required'),
  inspectionType: z.enum(['FIRST_PIECE', 'PATROL', 'FINAL', 'INCOMING']),
})

type FormData = z.infer<typeof schema>

/** New inspection. (Viewing one stays a dialog on the Inspections list.) */
export default function InspectionForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { handleSubmit, control, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
  })

  const mutation = useMutation({
    mutationFn: (d: FormData) => qualityApi.createInspection(d),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['inspections'] })
      toast({ title: 'Inspection created' })
      navigate('/quality/inspections')
    },
    onError: (error: unknown) => toast({ title: 'Error', description: apiMessage(error), variant: 'destructive' }),
  })

  return (
    <FormPage
      title="New Inspection"
      description="First piece, patrol, and final quality inspections"
      breadcrumbs={[{ label: 'Quality' }, { label: 'Inspections', href: '/quality/inspections' }, { label: 'New' }]}
      backTo="/quality/inspections"
      onSubmit={handleSubmit((d) => mutation.mutate(d))}
      saving={mutation.isPending}
      submitLabel="Create"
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
        <FormField label="Inspection Type" required error={errors.inspectionType?.message}>
          <Controller
            control={control}
            name="inspectionType"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="FIRST_PIECE">First Piece</SelectItem>
                  <SelectItem value="PATROL">Patrol</SelectItem>
                  <SelectItem value="FINAL">Final</SelectItem>
                  <SelectItem value="INCOMING">Incoming</SelectItem>
                </SelectContent>
              </Select>
            )}
          />
        </FormField>
      </div>
    </FormPage>
  )
}
