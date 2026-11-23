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
import { masterApi } from '@/lib/api'

const schema = z.object({
  code:            z.string().min(1, 'Code is required'),
  name:            z.string().min(1, 'Name is required'),
  contactPerson:   z.string().min(1, 'Contact person is required'),
  phone:           z.string().min(1, 'Phone is required'),
  email:           z.string().email('Enter a valid email').or(z.literal('')).optional(),
  address:         z.string().optional(),
  city:            z.string().optional(),
  state:           z.string().optional(),
  pincode:         z.string().regex(/^([1-9]\d{5})?$/, 'PIN code is 6 digits').optional(),
  gstNumber:       z.string().optional(),
  creditTermsDays: z.coerce.number().min(0).default(30),
  notes:           z.string().optional(),
})

type FormData = z.infer<typeof schema>

/** New customer. An existing customer is edited in place on its own page (Edit → ?mode=edit). */
export default function CustomerForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { register, handleSubmit, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { creditTermsDays: 30 },
  })

  const saveMutation = useMutation({
    mutationFn: (data: FormData) => masterApi.createCustomer(data),
    onSuccess: (saved: { id?: string } | undefined) => {
      qc.invalidateQueries({ queryKey: ['customers'] })
      toast({ title: 'Customer created successfully' })
      navigate(saved?.id ? `/master/customers/${saved.id}` : '/master/customers')
    },
    onError: (err: any) => {
      toast({ title: 'Error', description: err?.response?.data?.message || 'Operation failed', variant: 'destructive' })
    },
  })

  return (
    <FormPage
      title="New Customer"
      description="Customer master data"
      breadcrumbs={[{ label: 'Master Data' }, { label: 'Customers', href: '/master/customers' }, { label: 'New' }]}
      backTo="/master/customers"
      onSubmit={handleSubmit((d) => saveMutation.mutate(d))}
      saving={saveMutation.isPending}
      submitLabel="Create"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Code" required error={errors.code?.message}>
          <Input {...register('code')} placeholder="CUST-001" />
        </FormField>
        <FormField label="Customer Name" required error={errors.name?.message}>
          <Input {...register('name')} placeholder="Acme Industries Pvt Ltd" />
        </FormField>
        <FormField label="Contact Person" required error={errors.contactPerson?.message}>
          <Input {...register('contactPerson')} placeholder="John Doe" />
        </FormField>
        <FormField label="Phone" required error={errors.phone?.message}>
          <Input {...register('phone')} placeholder="+91 98765 43210" type="tel" />
        </FormField>
        <FormField label="Email" error={errors.email?.message}>
          <Input {...register('email')} type="email" placeholder="contact@company.com" />
        </FormField>
        <FormField label="GST Number" error={errors.gstNumber?.message}>
          <Input {...register('gstNumber')} placeholder="29AAAAA0000A1Z5" />
        </FormField>
        <FormField label="City" error={errors.city?.message}>
          <Input {...register('city')} placeholder="Ahmedabad" />
        </FormField>
        <FormField label="State" error={errors.state?.message}>
          <Input {...register('state')} placeholder="Gujarat" />
        </FormField>
        <FormField label="PIN code" error={errors.pincode?.message} hint="Needed on e-invoices and e-way bills">
          <Input {...register('pincode')} inputMode="numeric" maxLength={6} placeholder="382445" />
        </FormField>
        <FormField label="Credit Terms (days)" error={errors.creditTermsDays?.message}>
          <Input {...register('creditTermsDays')} type="number" min={0} placeholder="30" />
        </FormField>
        <FormField label="Address" error={errors.address?.message} className="md:col-span-2">
          <Textarea {...register('address')} placeholder="Full address" rows={2} />
        </FormField>
        <FormField label="Notes" error={errors.notes?.message} className="md:col-span-2">
          <Textarea {...register('notes')} placeholder="Additional notes" rows={2} />
        </FormField>
      </div>
    </FormPage>
  )
}
