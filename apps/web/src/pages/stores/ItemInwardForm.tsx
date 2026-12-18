import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller, useFieldArray } from 'react-hook-form'
import { Plus, Trash2 } from 'lucide-react'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { storesApi } from '@/lib/api'
import { formatQty, isPieceUnit } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'

type Line = { itemId: string; qtyOnChallan: string; qtyReceived: string; qtyRejected: string; rejectionReason: string; storageLocation: string; supplierLotNo: string }
type Form = {
  source: 'VENDOR' | 'CUSTOMER'
  vendorId: string
  customerId: string
  challanNo: string
  challanDate: string
  vehicleNo: string
  notes: string
  items: Line[]
}

const EMPTY_LINE: Line = { itemId: '', qtyOnChallan: '', qtyReceived: '', qtyRejected: '', rejectionReason: '', storageLocation: '', supplierLotNo: '' }
const today = () => new Date().toISOString().slice(0, 10)

/** Items arriving on a challan: from a vendor (your own stock) or from a customer (job work, the customer's stock). */
export default function ItemInwardForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  // Type / unit of each picked item, by line position (the combobox hands the row back when one is picked)
  const [picked, setPicked] = useState<Record<number, { unit: string; itemType: string; customerId?: string | null }>>({})

  const { register, handleSubmit, control, watch, setValue, formState: { errors } } = useForm<Form>({
    defaultValues: { source: 'CUSTOMER', vendorId: '', customerId: '', challanNo: '', challanDate: today(), vehicleNo: '', notes: '', items: [{ ...EMPTY_LINE }] },
  })
  const { fields, append, remove } = useFieldArray({ control, name: 'items' })
  const source = watch('source')
  const customerId = watch('customerId')
  const lines = watch('items')
  const fromCustomer = source === 'CUSTOMER'

  const save = useMutation({
    mutationFn: (f: Form) => storesApi.receiveItems({
      source: f.source,
      vendorId: fromCustomer ? undefined : f.vendorId,
      customerId: fromCustomer ? f.customerId : undefined,
      challanNo: f.challanNo,
      challanDate: f.challanDate,
      vehicleNo: f.vehicleNo || null,
      notes: f.notes || null,
      items: f.items.map((l) => ({
        itemId: l.itemId,
        qtyReceived: l.qtyReceived,
        // Blank = the challan says what arrived
        qtyOnChallan: l.qtyOnChallan === '' ? undefined : l.qtyOnChallan,
        qtyRejected: l.qtyRejected || 0,
        rejectionReason: l.rejectionReason || null,
        storageLocation: l.storageLocation || null,
        supplierLotNo: l.supplierLotNo || null,
      })),
    }),
    onSuccess: (r: any) => {
      for (const k of ['item-receipts', 'item-lots', 'customer-item-ledger']) qc.invalidateQueries({ queryKey: [k] })
      toast({ title: `${r.receiptNo} booked`, description: 'Items are in stock.' })
      navigate('/procurement/grn?tab=customer')
    },
    onError: (e: unknown) => toast({ title: 'Could not book the challan', description: apiMessage(e), variant: 'destructive' }),
  })

  const removeLine = (i: number) => {
    remove(i)
    setPicked((p) => Object.fromEntries(Object.entries(p).filter(([k]) => +k !== i).map(([k, v]) => [+k > i ? +k - 1 : +k, v])))
  }
  const changeSource = (v: 'VENDOR' | 'CUSTOMER') => {
    setValue('source', v)
    // The items picked for the other source no longer fit — start the lines again
    setValue('items', [{ ...EMPTY_LINE }])
    setPicked({})
  }

  return (
    <FormPage
      title="Receive Items"
      description="Book the items that arrived on a challan."
      breadcrumbs={[{ label: 'Purchase' }, { label: 'Goods Receipt', href: '/procurement/grn?tab=customer' }, { label: 'Customer material' }]}
      backTo="/procurement/grn?tab=customer"
      onSubmit={handleSubmit((d) => save.mutate(d))}
      saving={save.isPending}
      submitLabel="Book Receipt"
    >
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label="Received from" required>
            <Select value={source} onValueChange={(v) => changeSource(v as 'VENDOR' | 'CUSTOMER')}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="CUSTOMER">Customer (job work)</SelectItem>
                <SelectItem value="VENDOR">Vendor (own stock)</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          {fromCustomer ? (
            <FormField label="Customer" required error={errors.customerId?.message}>
              <Controller control={control} name="customerId" rules={{ required: 'Select the customer' }}
                render={({ field }) => <CustomerCombobox value={field.value} onChange={field.onChange} addNew />} />
            </FormField>
          ) : (
            <FormField label="Vendor" required error={errors.vendorId?.message}>
              <Controller control={control} name="vendorId" rules={{ required: 'Select the vendor' }}
                render={({ field }) => <VendorCombobox value={field.value} onChange={field.onChange} addNew />} />
            </FormField>
          )}
          <FormField label="Challan No." required error={errors.challanNo?.message}>
            <Input {...register('challanNo', { required: 'Required', validate: (v) => v.trim() !== '' || 'Required' })} className="font-mono" />
          </FormField>
          <FormField label="Challan Date" required error={errors.challanDate?.message}>
            <Input type="date" max={today()} {...register('challanDate', { required: 'Required' })} />
          </FormField>
          <FormField label="Vehicle No.">
            <Input {...register('vehicleNo')} className="font-mono" />
          </FormField>
          <FormField label="Notes">
            <Textarea {...register('notes')} rows={1} />
          </FormField>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium">Items on the challan</p>
            <Button type="button" size="sm" variant="outline" onClick={() => append({ ...EMPTY_LINE })}>
              <Plus className="mr-1 h-3.5 w-3.5" />Add line
            </Button>
          </div>

          {fields.map((field, i) => {
            const unit = picked[i]?.unit
            const whole = isPieceUnit(unit)
            const received = Number(lines?.[i]?.qtyReceived || 0)
            const rejected = Number(lines?.[i]?.qtyRejected || 0)
            const onChallan = lines?.[i]?.qtyOnChallan === '' || lines?.[i]?.qtyOnChallan === undefined ? null : Number(lines[i].qtyOnChallan)
            const gap = onChallan === null || !received ? 0 : Math.round((onChallan - received) * 1000) / 1000
            const step = whole ? 1 : 0.001
            const lineErr = errors.items?.[i]
            return (
              <div key={field.id} className="space-y-3 rounded-md border p-3">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <FormField label="Item" required error={lineErr?.itemId?.message}>
                      <Controller control={control} name={`items.${i}.itemId`} rules={{ required: 'Select an item' }}
                        render={({ field: f }) => (
                          <ItemCombobox
                            addNew
                            value={f.value}
                            onChange={(id, it) => {
                              f.onChange(id)
                              setPicked((p) => ({ ...p, [i]: it ? { unit: it.unit, itemType: it.itemType, customerId: it.customerId } : (undefined as never) }))
                            }}
                          />
                        )}
                      />
                    </FormField>
                    {picked[i] && (fromCustomer ? picked[i].itemType !== 'JOB_WORK' : picked[i].itemType !== 'IN_HOUSE') && (
                      <p className="mt-1 text-xs text-destructive">
                        {fromCustomer ? 'This is an in-house item — it is bought from a vendor.' : 'This is a job-work item — it comes from the customer.'}
                      </p>
                    )}
                    {picked[i] && fromCustomer && picked[i].customerId && customerId && picked[i].customerId !== customerId && (
                      <p className="mt-1 text-xs text-destructive">This item belongs to a different customer.</p>
                    )}
                  </div>
                  {fields.length > 1 && (
                    <Button type="button" variant="ghost" size="sm" className="mt-6" onClick={() => removeLine(i)} title="Remove line">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                  <FormField label={unit ? `Qty on their challan (${unit})` : 'Qty on their challan'} hint="Blank = same as received">
                    <Input type="number" step={step} min={0} placeholder="Same" {...register(`items.${i}.qtyOnChallan`)} />
                  </FormField>
                  <FormField label={unit ? `Qty Received (${unit})` : 'Qty Received'} required error={lineErr?.qtyReceived?.message}>
                    <Input type="number" step={step} min={step} placeholder={whole ? '0' : '0.000'}
                      {...register(`items.${i}.qtyReceived`, {
                        required: 'Required',
                        validate: (v) => (Number(v) > 0 && (!whole || Number.isInteger(Number(v)))) || (whole ? 'Whole number of pieces' : 'Must be greater than 0'),
                      })} />
                  </FormField>
                  <FormField label={unit ? `Qty Rejected (${unit})` : 'Qty Rejected'} error={lineErr?.qtyRejected?.message}>
                    <Input type="number" step={step} min={0} placeholder="0"
                      {...register(`items.${i}.qtyRejected`, {
                        validate: (v) => {
                          if (!v) return true
                          if (whole && !Number.isInteger(Number(v))) return 'Whole number of pieces'
                          return Number(v) <= received || 'More than received'
                        },
                      })} />
                  </FormField>
                  <FormField label="Heat / Supplier Lot No." hint="Optional. Add its certificate later under Stock → Items.">
                    <Input {...register(`items.${i}.supplierLotNo`)} className="font-mono" />
                  </FormField>
                  <FormField label="Storage Location">
                    <Input {...register(`items.${i}.storageLocation`)} />
                  </FormField>
                </div>

                {gap !== 0 && (
                  <p className={gap > 0 ? 'rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100' : 'rounded-md border border-blue-300 bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-100'}>
                    {gap > 0 ? `Short ${formatQty(gap, unit)} against their challan — it is recorded on the receipt` : `${formatQty(-gap, unit)} more than their challan says — recorded as excess`}
                  </p>
                )}

                {rejected > 0 && (
                  <FormField label="Rejection Reason" required error={lineErr?.rejectionReason?.message}>
                    <Input {...register(`items.${i}.rejectionReason`, { validate: (v) => rejected <= 0 || v.trim() !== '' || 'Say why it was rejected' })} />
                  </FormField>
                )}

                {unit && received > 0 && (
                  <p className="text-xs text-muted-foreground">
                    To stock: <span className="font-medium text-foreground">{formatQty(Math.max(received - rejected, 0), unit)}</span>
                    {rejected > 0 && <> · Rejected: {formatQty(rejected, unit)}</>}
                  </p>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </FormPage>
  )
}
