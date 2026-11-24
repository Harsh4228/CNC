import { useParams, useNavigate, useLocation } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { FormPage } from '@/components/shared/FormPage'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'

type VendorFormData = {
  code: string
  name: string
  vendorType: 'MATERIAL' | 'SERVICE' | 'SUBCONTRACT' | 'BOTH'
  contactPerson: string
  phone: string
  email: string
  address: string
  gstNumber: string
  paymentTerms: string
  leadTimeDays: string
}

type VendorRow = {
  id: string
  code: string
  name: string
  vendorType: string
  contactPerson: string | null
  phone: string | null
  email: string | null
  gstNumber: string | null
  paymentTerms: string | null
  leadTimeDays: number | null
}

const EMPTY: VendorFormData = {
  code: '', name: '', vendorType: 'MATERIAL', contactPerson: '',
  phone: '', email: '', address: '', gstNumber: '', paymentTerms: 'Net 30', leadTimeDays: '',
}

const toForm = (v: VendorRow): VendorFormData => ({
  code: v.code,
  name: v.name,
  vendorType: v.vendorType as VendorFormData['vendorType'],
  contactPerson: v.contactPerson ?? '',
  phone: v.phone ?? '',
  email: v.email ?? '',
  address: '',
  gstNumber: v.gstNumber ?? '',
  paymentTerms: v.paymentTerms ?? 'Net 30',
  leadTimeDays: String(v.leadTimeDays ?? ''),
})

/** New vendor (/procurement/vendors/new) or edit (/procurement/vendors/:id/edit). */
export default function VendorForm() {
  const { id = '' } = useParams<{ id: string }>()
  const stateRow = (useLocation().state as { row?: VendorRow } | null)?.row
  // Use the row handed over by the list, else load the vendor by id
  const { data, isLoading } = useQuery({
    queryKey: ['vendor', id],
    queryFn: () => masterApi.getVendor(id),
    enabled: !!id && !stateRow,
  })
  if (!id) return <VendorFormBody editVendor={null} />
  const row: VendorRow | undefined = stateRow ?? (data as VendorRow | undefined)
  if (!row) {
    return isLoading ? <MachineLoader label="Loading vendor..." /> : <p className="p-6 text-sm text-muted-foreground">Vendor not found.</p>
  }
  return <VendorFormBody editVendor={row} />
}

function VendorFormBody({ editVendor }: { editVendor: VendorRow | null }) {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { register, handleSubmit, control, formState: { errors } } = useForm<VendorFormData>({
    defaultValues: editVendor ? toForm(editVendor) : EMPTY,
  })

  const saveMutation = useMutation({
    mutationFn: (form: VendorFormData) => {
      const payload = {
        ...form,
        leadTimeDays: form.leadTimeDays ? Number(form.leadTimeDays) : null,
      }
      return editVendor
        ? masterApi.updateVendor(editVendor.id, payload)
        : masterApi.createVendor(payload)
    },
    onSuccess: (v: any) => {
      qc.invalidateQueries({ queryKey: ['vendors'] })
      qc.invalidateQueries({ queryKey: ['vendor', v.id] })
      qc.invalidateQueries({ queryKey: ['vendors-combo'] })
      toast({ title: editVendor ? 'Vendor updated' : 'Vendor created' })
      navigate('/procurement/vendors')
    },
    onError: (e: unknown) => toast({ title: 'Error', description: apiMessage(e), variant: 'destructive' }),
  })

  return (
    <FormPage
      title={editVendor ? 'Edit Vendor' : 'New Vendor'}
      description={editVendor ? `Editing ${editVendor.name}` : 'Add a new vendor to your approved list'}
      breadcrumbs={[{ label: 'Procurement' }, { label: 'Vendors', href: '/procurement/vendors' }, { label: editVendor ? 'Edit' : 'New' }]}
      backTo="/procurement/vendors"
      onSubmit={handleSubmit((d) => saveMutation.mutate(d))}
      saving={saveMutation.isPending}
      submitLabel={editVendor ? 'Update' : 'Create'}
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Vendor Code" required error={errors.code?.message}>
          <Input {...register('code', { required: true })} placeholder="VND-001" className="font-mono" />
        </FormField>
        <FormField label="Vendor Name" required error={errors.name?.message} className="col-span-1">
          <Input {...register('name', { required: true })} placeholder="Vendor company name" />
        </FormField>
        <FormField label="Vendor Type" required>
          <Controller
            control={control}
            name="vendorType"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="MATERIAL">Material Supplier</SelectItem>
                  <SelectItem value="SERVICE">Service Provider</SelectItem>
                  <SelectItem value="SUBCONTRACT">Subcontractor</SelectItem>
                  <SelectItem value="BOTH">Material + Service</SelectItem>
                </SelectContent>
              </Select>
            )}
          />
        </FormField>
        <FormField label="GST Number">
          <Input {...register('gstNumber')} placeholder="22AAAAA0000A1Z5" className="font-mono" />
        </FormField>
        <FormField label="Contact Person">
          <Input {...register('contactPerson')} placeholder="Name" />
        </FormField>
        <FormField label="Phone">
          <Input {...register('phone')} placeholder="+91 98765 43210" />
        </FormField>
        <FormField label="Email" className="md:col-span-2">
          <Input {...register('email')} type="email" placeholder="vendor@example.com" />
        </FormField>
        <FormField label="Payment Terms">
          <Input {...register('paymentTerms')} placeholder="Net 30, Advance, etc." />
        </FormField>
        <FormField label="Lead Time (days)">
          <Input {...register('leadTimeDays')} type="number" placeholder="7" />
        </FormField>
        <FormField label="Address" className="md:col-span-2">
          <Textarea {...register('address')} rows={2} placeholder="Full address..." />
        </FormField>
      </div>
    </FormPage>
  )
}
