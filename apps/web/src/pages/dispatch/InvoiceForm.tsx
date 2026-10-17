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
  dnId: z.string().min(1, 'Required'),
  invoiceDate: z.string().min(1, 'Required'),
  dueDate: z.string().min(1, 'Required'),
  taxPct: z.coerce.number().min(0).max(100).default(18),
  discountAmount: z.coerce.number().min(0).default(0),
  notes: z.string().optional(),
})

type FormData = z.infer<typeof schema>

/** New invoice (/dispatch/invoices/new). */
export default function InvoiceForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { register, handleSubmit, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) })

  const createMutation = useMutation({
    mutationFn: dispatchApi.createInvoice,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['invoices'] }); toast({ title: 'Invoice created' }); navigate('/dispatch/invoices') },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  return (
    <FormPage
      title="New Invoice"
      breadcrumbs={[{ label: 'Dispatch' }, { label: 'Invoices', href: '/dispatch/invoices' }, { label: 'New' }]}
      backTo="/dispatch/invoices"
      onSubmit={handleSubmit((d) => createMutation.mutate(d))}
      saving={createMutation.isPending}
      submitLabel="Create"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Dispatch Note ID" required error={errors.dnId?.message} className="md:col-span-2"><Input {...register('dnId')} /></FormField>
        <FormField label="Invoice Date" required error={errors.invoiceDate?.message}><Input {...register('invoiceDate')} type="date" /></FormField>
        <FormField label="Due Date" required error={errors.dueDate?.message}><Input {...register('dueDate')} type="date" /></FormField>
        <FormField label="Tax Rate (%)" error={errors.taxPct?.message}><Input {...register('taxPct')} type="number" min="0" max="100" step="0.1" defaultValue="18" /></FormField>
        <FormField label="Discount (₹)" error={errors.discountAmount?.message}><Input {...register('discountAmount')} type="number" min="0" step="0.01" defaultValue="0" /></FormField>
        <FormField label="Notes" error={errors.notes?.message} className="md:col-span-2"><Input {...register('notes')} /></FormField>
      </div>
    </FormPage>
  )
}
