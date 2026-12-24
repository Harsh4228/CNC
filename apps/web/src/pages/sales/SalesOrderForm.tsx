import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { FormSection, FormSectionPart } from '@/components/shared/FormSection'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { salesApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { todayISO } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

const schema = z.object({
  customerId: z.string().min(1, 'Customer is required'),
  customerPoNo: z.string().optional(),
  soDate: z.string().min(1, 'SO date is required'),
  deliveryDate: z.string().optional(),
  notes: z.string().optional(),
})

type FormData = z.infer<typeof schema>

/** New sales order. Line items are added on the order's own page after creation. */
export default function SalesOrderForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { register, handleSubmit, control, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: {
      soDate: todayISO(),
    },
  })

  const mutation = useMutation({
    mutationFn: salesApi.createOrder,
    onSuccess: (created: any) => {
      qc.invalidateQueries({ queryKey: ['sales-orders'] })
      toast({ title: 'Sales order created' })
      navigate(created?.id ? `/sales/orders/${created.id}` : '/sales/orders')
    },
    onError: (err: unknown) => toast({ title: 'Error', description: apiMessage(err), variant: 'destructive' }),
  })

  return (
    <FormPage
      title="New Sales Order"
      description="Line items can be added from the SO detail page after creation."
      breadcrumbs={[{ label: 'Sales' }, { label: 'Sales Orders', href: '/sales/orders' }, { label: 'New' }]}
      backTo="/sales/orders"
      onSubmit={handleSubmit((d) => mutation.mutate(d))}
      saving={mutation.isPending}
      submitLabel="Create SO"
      actionsAt="top"
      card={false}
    >
      <FormSection label="Sales order details">
        <FormSectionPart className="lg:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <FormField label="Customer" required error={errors.customerId?.message}>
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
        <FormField label="Customer PO Number" error={errors.customerPoNo?.message}>
          <Input {...register('customerPoNo')} placeholder="Customer's purchase order reference" />
        </FormField>
        <FormField label="SO Date" required error={errors.soDate?.message}>
          <DateInput {...register('soDate')} />
        </FormField>
        <FormField label="Delivery Date" error={errors.deliveryDate?.message}>
          <DateInput {...register('deliveryDate')} />
        </FormField>
        </FormSectionPart>
        <FormSectionPart className="sm:grid-cols-1">
        <FormField label="Notes" error={errors.notes?.message}>
          <Textarea {...register('notes')} rows={1} className="min-h-9 resize-y" placeholder="Special delivery instructions or remarks..." />
        </FormField>
        </FormSectionPart>
      </FormSection>
    </FormPage>
  )
}
