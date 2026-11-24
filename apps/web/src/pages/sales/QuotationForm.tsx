import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { salesApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'

type NewQuotForm = { customerId: string; validUntil: string; notes: string }

/** New quotation. Line items are added on the quotation's own page after creation. */
export default function QuotationForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { register, handleSubmit, control, formState: { errors } } = useForm<NewQuotForm>({
    defaultValues: { customerId: '', validUntil: '', notes: '' },
  })

  const createMutation = useMutation({
    mutationFn: (data: NewQuotForm) => salesApi.createQuotation({ customerId: data.customerId, validUntil: data.validUntil || undefined, notes: data.notes || undefined }),
    onSuccess: (quot: any) => {
      qc.invalidateQueries({ queryKey: ['quotations'] })
      toast({ title: 'Quotation created' })
      navigate(quot?.id ? `/sales/quotations/${quot.id}` : '/sales/quotations')
    },
    onError: (err: unknown) => toast({ title: 'Error', description: apiMessage(err), variant: 'destructive' }),
  })

  return (
    <FormPage
      title="New Quotation"
      description="You will be redirected to add line items after creation."
      breadcrumbs={[{ label: 'Sales' }, { label: 'Quotations', href: '/sales/quotations' }, { label: 'New' }]}
      backTo="/sales/quotations"
      onSubmit={handleSubmit((d) => createMutation.mutate(d))}
      saving={createMutation.isPending}
      submitLabel="Create Quotation"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Customer" required error={errors.customerId?.message} className="md:col-span-2">
          <Controller
            name="customerId"
            control={control}
            rules={{ required: 'Customer is required' }}
            render={({ field }) => (
              <CustomerCombobox value={field.value} onChange={field.onChange} placeholder="Search customer..." addNew />
            )}
          />
        </FormField>
        <FormField label="Valid Until">
          <Input {...register('validUntil')} type="date" />
        </FormField>
        <FormField label="Notes" className="md:col-span-2">
          <Textarea {...register('notes')} rows={2} placeholder="Any special remarks..." />
        </FormField>
      </div>
    </FormPage>
  )
}
