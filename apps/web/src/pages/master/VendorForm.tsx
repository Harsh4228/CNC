import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { FormSection } from './ui/FormSection'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'

const schema = z.object({
  code: z.string().optional(),
  name: z.string().min(1, 'Required'),
  contactPerson: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email('Invalid email').or(z.literal('')).optional(),
  address: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  pincode: z.string().regex(/^([1-9]\d{5})?$/, 'PIN code is 6 digits').optional(),
  gstNumber: z.string().optional(),
  // Required: it starts the lot numbers of what this firm sends (L<prefix><challan>-…)
  prefix: z.string().trim().min(1, 'Prefix is required').regex(/^[A-Za-z0-9-]{1,10}$/, 'Up to 10 letters / digits'),
  vendorType: z.enum(['MATERIAL', 'SERVICE', 'BOTH']),
  paymentTerms: z.string().optional(),
  creditTermsDays: z.coerce.number().min(0).default(30),
  notes: z.string().optional(),
})

type FormData = z.infer<typeof schema>

/**
 * New vendor. Customers and vendors are one list: the same record is picked on sales orders and invoices and on
 * purchase orders and job work. An existing vendor is edited on its own page (Edit → ?mode=edit).
 */
export default function VendorForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { register, handleSubmit, setValue, watch, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { vendorType: 'BOTH', creditTermsDays: 30 },
  })

  const mutation = useMutation({
    // An empty code is left out: the server gives the next V####
    mutationFn: (d: FormData) => masterApi.createVendor({ ...d, code: d.code?.trim() || undefined }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['vendors'] })
      qc.invalidateQueries({ queryKey: ['customers'] })
      toast({ title: 'Vendor created successfully' })
      navigate('/master/vendors')
    },
    onError: (err: unknown) => toast({ title: 'Error', description: apiMessage(err), variant: 'destructive' }),
  })

  const watchedType = watch('vendorType')

  return (
    <FormPage
      title="New Vendor"
      description="One record for a firm you buy from, sell to, or both"
      breadcrumbs={[{ label: 'Master Data' }, { label: 'Vendors', href: '/master/vendors' }, { label: 'New' }]}
      backTo="/master/vendors"
      onSubmit={handleSubmit((d) => mutation.mutate(d))}
      saving={mutation.isPending}
      card={false}
    >
      <div className="space-y-4">
      <FormSection title="Who they are" hint="Name, short code and what you do with them.">
        <FormField label="Code" error={errors.code?.message} hint="Leave empty: the next code (V0001…) is given when you save. You can change it later.">
          <Input {...register('code')} placeholder="Given automatically" />
        </FormField>
        <FormField label="Name" required error={errors.name?.message}>
          <Input {...register('name')} />
        </FormField>
        <FormField label="Supplies" hint="What you buy from them — a firm you only sell to can stay on Material & Service">
          <Select value={watchedType} onValueChange={(v) => setValue('vendorType', v as FormData['vendorType'])}>
            <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="MATERIAL">Material Supplier</SelectItem>
              <SelectItem value="SERVICE">Service Provider</SelectItem>
              <SelectItem value="BOTH">Material & Service</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
      </FormSection>
      <FormSection title="Contact" hint="Who to call or write to.">
        <FormField label="Contact Person" error={errors.contactPerson?.message}>
          <Input {...register('contactPerson')} />
        </FormField>
        <FormField label="Phone" error={errors.phone?.message}>
          <Input {...register('phone')} type="tel" />
        </FormField>
        <FormField label="Email" error={errors.email?.message}>
          <Input {...register('email')} type="email" />
        </FormField>
      </FormSection>
      <FormSection title="Tax and lot numbers" hint="Used on invoices, challans and lot numbers.">
        <FormField label="GST Number" error={errors.gstNumber?.message}>
          <Input {...register('gstNumber')} placeholder="22AAAAA0000A1Z5" />
        </FormField>
        <FormField label="Prefix" required error={errors.prefix?.message} hint="Short code of the firm — starts its lot numbers (L<prefix><challan>…)">
          <Input {...register('prefix')} maxLength={10} placeholder="e.g. GLB" className="uppercase" />
        </FormField>
      </FormSection>
      <FormSection title="Address" hint="Printed on challans and e-way bills.">
        <FormField label="City" error={errors.city?.message}>
          <Input {...register('city')} placeholder="Ahmedabad" />
        </FormField>
        <FormField label="State" error={errors.state?.message}>
          <Input {...register('state')} placeholder="Gujarat" />
        </FormField>
        <FormField label="PIN code" error={errors.pincode?.message} hint="Needed on e-invoices and e-way bills">
          <Input {...register('pincode')} inputMode="numeric" maxLength={6} placeholder="382445" />
        </FormField>
      </FormSection>
      <FormSection title="Payment" hint="How long each side has to pay.">
        <FormField label="Credit Terms (days)" error={errors.creditTermsDays?.message} hint="Days they have to pay your invoices">
          <Input {...register('creditTermsDays')} type="number" min={0} placeholder="30" />
        </FormField>
        <FormField label="Payment Terms" error={errors.paymentTerms?.message} hint="How you pay their bills">
          <Input {...register('paymentTerms')} placeholder="Net 30" />
        </FormField>
        <FormField label="Address" error={errors.address?.message} className="md:col-span-2">
          <Textarea {...register('address')} rows={2} />
        </FormField>
        <FormField label="Notes" error={errors.notes?.message} className="md:col-span-2">
          <Textarea {...register('notes')} rows={2} />
        </FormField>
      </FormSection>
      </div>
    </FormPage>
  )
}
