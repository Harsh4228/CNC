import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { salesApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'

const schema = z.object({
  customerId: z.string().min(1, 'Customer is required'),
  receivedDate: z.string().min(1, 'Received date is required'),
  requiredBy: z.string().optional(),
  notes: z.string().optional(),
})

type FormData = z.infer<typeof schema>

/** New RFQ. After saving, opens the RFQ's page so line items can be added. */
export default function RFQForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { register, handleSubmit, control, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: {
      receivedDate: new Date().toISOString().slice(0, 10),
    },
  })

  const mutation = useMutation({
    mutationFn: salesApi.createRFQ,
    onSuccess: (created: any) => {
      qc.invalidateQueries({ queryKey: ['rfqs'] })
      toast({ title: 'RFQ created — add items in the detail view' })
      navigate(created?.id ? `/sales/rfq/${created.id}` : '/sales/rfq')
    },
    onError: (err: unknown) => toast({ title: 'Error', description: apiMessage(err), variant: 'destructive' }),
  })

  return (
    <FormPage
      title="New RFQ"
      description="Request for Quotation from a customer"
      breadcrumbs={[{ label: 'Sales' }, { label: 'RFQ', href: '/sales/rfq' }, { label: 'New' }]}
      backTo="/sales/rfq"
      onSubmit={handleSubmit((d) => mutation.mutate(d))}
      saving={mutation.isPending}
      submitLabel="Create RFQ"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Customer" required error={errors.customerId?.message} className="md:col-span-2">
          <Controller
            name="customerId"
            control={control}
            render={({ field }) => (
              <CustomerCombobox
                value={field.value}
                onChange={field.onChange}
                placeholder="Search and select customer..."
                addNew
              />
            )}
          />
        </FormField>
        <FormField label="Received Date" required error={errors.receivedDate?.message}>
          <Input {...register('receivedDate')} type="date" />
        </FormField>
        <FormField label="Required By" error={errors.requiredBy?.message}>
          <Input {...register('requiredBy')} type="date" />
        </FormField>
        <FormField label="Notes" error={errors.notes?.message} className="md:col-span-2">
          <Textarea {...register('notes')} rows={2} placeholder="Any special requirements or remarks..." />
        </FormField>
        <p className="text-xs text-muted-foreground md:col-span-2">
          After creating the RFQ you will be redirected to the detail page to add line items.
        </p>
      </div>
    </FormPage>
  )
}
