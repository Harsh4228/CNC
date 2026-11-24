import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'

const schema = z.object({
  code: z.string().min(1, 'Required'),
  name: z.string().min(1, 'Required'),
  contactPerson: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email('Invalid email').or(z.literal('')).optional(),
  address: z.string().optional(),
  gstNumber: z.string().optional(),
  vendorType: z.enum(['MATERIAL', 'SERVICE', 'BOTH'], { required_error: 'Required' }),
  rating: z.coerce.number().min(1).max(5).optional(),
  leadTimeDays: z.coerce.number().min(0).optional(),
  paymentTerms: z.string().optional(),
})

type FormData = z.infer<typeof schema>

/** New vendor. An existing vendor is edited on its own page (Edit → ?mode=edit). */
export default function VendorForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { register, handleSubmit, setValue, watch, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: {},
  })

  const mutation = useMutation({
    mutationFn: (d: FormData) => masterApi.createVendor(d),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['vendors'] })
      toast({ title: 'Vendor created successfully' })
      navigate('/master/vendors')
    },
    onError: (err: unknown) => toast({ title: 'Error', description: apiMessage(err), variant: 'destructive' }),
  })

  const watchedType = watch('vendorType')

  return (
    <FormPage
      title="New Vendor"
      description="Vendor master data"
      breadcrumbs={[{ label: 'Master Data' }, { label: 'Vendors', href: '/master/vendors' }, { label: 'New' }]}
      backTo="/master/vendors"
      onSubmit={handleSubmit((d) => mutation.mutate(d))}
      saving={mutation.isPending}
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Code" required error={errors.code?.message}>
          <Input {...register('code')} placeholder="VEND-001" />
        </FormField>
        <FormField label="Name" required error={errors.name?.message}>
          <Input {...register('name')} />
        </FormField>
        <FormField label="Vendor Type" required error={errors.vendorType?.message}>
          <Select value={watchedType} onValueChange={(v) => setValue('vendorType', v as FormData['vendorType'])}>
            <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="MATERIAL">Material Supplier</SelectItem>
              <SelectItem value="SERVICE">Service Provider</SelectItem>
              <SelectItem value="BOTH">Material & Service</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Contact Person" error={errors.contactPerson?.message}>
          <Input {...register('contactPerson')} />
        </FormField>
        <FormField label="Phone" error={errors.phone?.message}>
          <Input {...register('phone')} type="tel" />
        </FormField>
        <FormField label="Email" error={errors.email?.message}>
          <Input {...register('email')} type="email" />
        </FormField>
        <FormField label="GST Number" error={errors.gstNumber?.message}>
          <Input {...register('gstNumber')} placeholder="22AAAAA0000A1Z5" />
        </FormField>
        <FormField label="Payment Terms" error={errors.paymentTerms?.message}>
          <Input {...register('paymentTerms')} placeholder="Net 30" />
        </FormField>
        <FormField label="Lead Time (days)" error={errors.leadTimeDays?.message}>
          <Input {...register('leadTimeDays')} type="number" min={0} />
        </FormField>
        <FormField label="Rating (1–5)" error={errors.rating?.message}>
          <Input {...register('rating')} type="number" min={1} max={5} />
        </FormField>
        <FormField label="Address" error={errors.address?.message} className="md:col-span-2">
          <Input {...register('address')} />
        </FormField>
      </div>
    </FormPage>
  )
}
