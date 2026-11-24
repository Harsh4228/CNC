import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { procurementApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'

type CreateForm = {
  vendorId: string
  poType: 'MATERIAL' | 'SERVICE' | 'SUBCONTRACT'
  expectedDelivery: string
  notes: string
}

/** New purchase order. Line items are added on the PO's own page after it is created. */
export default function PurchaseOrderForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { register, handleSubmit, control, formState: { errors } } = useForm<CreateForm>({
    defaultValues: { vendorId: '', poType: 'MATERIAL', expectedDelivery: '', notes: '' },
  })

  const createMutation = useMutation({
    mutationFn: (form: CreateForm) => procurementApi.createPurchaseOrder({
      vendorId: form.vendorId,
      poType: form.poType,
      expectedDelivery: form.expectedDelivery || null,
      notes: form.notes || null,
    }),
    onSuccess: (po: any) => {
      qc.invalidateQueries({ queryKey: ['purchase-orders'] })
      toast({ title: `PO ${po.poNo} created` })
      navigate(po?.id ? `/procurement/purchase-orders/${po.id}` : '/procurement/purchase-orders')
    },
    onError: (e: unknown) => toast({ title: 'Error', description: apiMessage(e), variant: 'destructive' }),
  })

  return (
    <FormPage
      title="New Purchase Order"
      description="Select a vendor and type. You can add line items on the next screen."
      breadcrumbs={[{ label: 'Procurement' }, { label: 'Purchase Orders', href: '/procurement/purchase-orders' }, { label: 'New' }]}
      backTo="/procurement/purchase-orders"
      onSubmit={handleSubmit((d) => createMutation.mutate(d))}
      saving={createMutation.isPending}
      submitLabel="Create PO"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Vendor" required error={errors.vendorId?.message}>
          <Controller
            control={control}
            name="vendorId"
            rules={{ required: 'Select a vendor' }}
            render={({ field }) => <VendorCombobox value={field.value} onChange={field.onChange} addNew />}
          />
        </FormField>
        <FormField label="PO Type" required error={errors.poType?.message}>
          <Controller
            control={control}
            name="poType"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="MATERIAL">Material — Raw material / consumables</SelectItem>
                  <SelectItem value="SERVICE">Service — Maintenance, calibration, repairs</SelectItem>
                  <SelectItem value="SUBCONTRACT">Subcontract — Job work / outsourcing</SelectItem>
                </SelectContent>
              </Select>
            )}
          />
        </FormField>
        <FormField label="Expected Delivery Date">
          <Input type="date" {...register('expectedDelivery')} />
        </FormField>
        <FormField label="Notes" className="md:col-span-2">
          <Textarea {...register('notes')} rows={2} placeholder="Any special instructions for the vendor..." />
        </FormField>
      </div>
    </FormPage>
  )
}
