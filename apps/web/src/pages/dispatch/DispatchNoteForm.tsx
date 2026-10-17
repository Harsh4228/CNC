import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { dispatchApi } from '@/lib/api'

const schema = z.object({
  soId: z.string().min(1, 'Required'),
  vehicleNo: z.string().optional(),
  transporter: z.string().optional(),
  lrNo: z.string().optional(),
  dispatchDate: z.string().min(1, 'Required'),
  notes: z.string().optional(),
})

type FormData = z.infer<typeof schema>

/** New dispatch note (/dispatch/notes/new). */
export default function DispatchNoteForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { register, handleSubmit, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) })

  const createMutation = useMutation({
    mutationFn: dispatchApi.createDispatchNote,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['dispatch-notes'] }); toast({ title: 'Dispatch note created' }); navigate('/dispatch/notes') },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  return (
    <FormPage
      title="New Dispatch Note"
      breadcrumbs={[{ label: 'Dispatch' }, { label: 'Dispatch Notes', href: '/dispatch/notes' }, { label: 'New' }]}
      backTo="/dispatch/notes"
      onSubmit={handleSubmit((d) => createMutation.mutate(d))}
      saving={createMutation.isPending}
      submitLabel="Create"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Sales Order ID" required error={errors.soId?.message} className="md:col-span-2"><Input {...register('soId')} /></FormField>
        <FormField label="Dispatch Date" required error={errors.dispatchDate?.message}><Input {...register('dispatchDate')} type="date" /></FormField>
        <FormField label="Vehicle Number" error={errors.vehicleNo?.message}><Input {...register('vehicleNo')} placeholder="e.g. GJ-01-AA-1234" /></FormField>
        <FormField label="Transporter" error={errors.transporter?.message}><Input {...register('transporter')} placeholder="Transporter / courier name" /></FormField>
        <FormField label="LR Number" error={errors.lrNo?.message}><Input {...register('lrNo')} placeholder="Lorry receipt number" /></FormField>
        <FormField label="Notes" error={errors.notes?.message} className="md:col-span-2"><Input {...register('notes')} /></FormField>
      </div>
    </FormPage>
  )
}
