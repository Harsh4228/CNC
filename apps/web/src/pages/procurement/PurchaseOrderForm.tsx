import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { FormSection, FormSectionPart, NextNumber } from '@/components/shared/FormSection'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { procurementApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { DateInput } from '@/components/ui/date-input'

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

  // The number this PO will get (given on save — someone saving first takes it, then this one gets the next)
  const nextNo = useQuery({ queryKey: ['next-number', 'PURCHASE_ORDER'], queryFn: () => procurementApi.getNextNumber('PURCHASE_ORDER'), refetchInterval: 30_000 })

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
      breadcrumbs={[{ label: 'Purchase' }, { label: 'Purchase Orders', href: '/procurement/purchase-orders' }, { label: 'New' }]}
      backTo="/procurement/purchase-orders"
      onSubmit={handleSubmit((d) => createMutation.mutate(d))}
      saving={createMutation.isPending}
      submitLabel="Create PO"
      actionsAt="top"
      card={false}
    >
      <FormSection label="Purchase order details" strip={<NextNumber label="PO" value={nextNo.data?.next} loading={nextNo.isLoading} failed={nextNo.isError} />}>
        <FormSectionPart className="lg:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_minmax(0,1fr)]">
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
          <DateInput {...register('expectedDelivery')} />
        </FormField>
        </FormSectionPart>
        <FormSectionPart className="sm:grid-cols-1">
        <FormField label="Notes">
          <Textarea {...register('notes')} rows={1} className="min-h-9 resize-y" placeholder="Any special instructions for the vendor..." />
        </FormField>
        </FormSectionPart>
      </FormSection>
    </FormPage>
  )
}
