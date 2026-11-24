import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { SearchPicker } from '@/components/production/board/pickers'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { salesApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'

const schema = z.object({
  customerId: z.string().min(1, 'Pick the customer'),
  soId: z.string().optional(),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  description: z.string().min(5, 'Description required'),
})

type FormData = z.infer<typeof schema>

/** Report a customer complaint. */
export default function ComplaintForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { register, handleSubmit, setValue, control, watch, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema), defaultValues: { customerId: '', soId: '' },
  })
  const customerId = watch('customerId')
  // That customer's orders, newest first, to link the complaint to (optional)
  const { data: orders = [], isLoading: ordersLoading } = useQuery({
    queryKey: ['complaint-customer-orders', customerId],
    enabled: !!customerId,
    queryFn: async () => ((await salesApi.getOrders({ customerId, pageSize: 100 }))?.items ?? []) as { id: string; soNo: string; status?: string; deliveryDate?: string | null }[],
  })

  const mutation = useMutation({
    mutationFn: salesApi.createComplaint,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['complaints'] })
      toast({ title: 'Complaint logged' })
      navigate('/sales/complaints')
    },
    onError: (error: unknown) => toast({ title: 'Error', description: apiMessage(error), variant: 'destructive' }),
  })

  return (
    <FormPage
      title="Report Customer Complaint"
      description="Log a complaint raised by a customer"
      breadcrumbs={[{ label: 'Sales' }, { label: 'Complaints', href: '/sales/complaints' }, { label: 'New' }]}
      backTo="/sales/complaints"
      onSubmit={handleSubmit((d) => mutation.mutate({ ...d, soId: d.soId || undefined }))}
      saving={mutation.isPending}
      submitLabel="Submit"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Customer" required error={errors.customerId?.message}>
          <Controller
            control={control}
            name="customerId"
            render={({ field }) => <CustomerCombobox addNew value={field.value} onChange={(v) => { field.onChange(v); setValue('soId', '') }} />}
          />
        </FormField>
        <FormField label="Sales order" hint={customerId ? 'Optional — the order the complaint is about' : 'Pick the customer first'} error={errors.soId?.message}>
          <Controller
            control={control}
            name="soId"
            render={({ field }) => (
              <SearchPicker
                value={field.value ?? ''}
                onChange={field.onChange}
                disabled={!customerId}
                loading={ordersLoading}
                options={orders.map((o) => ({ value: o.id, label: o.soNo, sub: o.status?.replace(/_/g, ' ').toLowerCase() }))}
                clearLabel="Not about one order"
                emptyText="This customer has no sales orders"
              />
            )}
          />
        </FormField>
        <FormField label="Severity" required error={errors.severity?.message}>
          <Select onValueChange={(v) => setValue('severity', v as any)}>
            <SelectTrigger><SelectValue placeholder="Select severity" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="LOW">Low</SelectItem>
              <SelectItem value="MEDIUM">Medium</SelectItem>
              <SelectItem value="HIGH">High</SelectItem>
              <SelectItem value="CRITICAL">Critical</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Description" required error={errors.description?.message} className="md:col-span-2">
          <Textarea {...register('description')} rows={3} placeholder="Describe the complaint in detail..." />
        </FormField>
      </div>
    </FormPage>
  )
}
