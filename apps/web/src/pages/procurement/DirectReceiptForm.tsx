import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller, useFieldArray } from 'react-hook-form'
import { ReceiptNumbersPreview } from '@/components/procurement/ReceiptNumbersPreview'
import { Plus, Trash2 } from 'lucide-react'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { MaterialCombobox } from '@/components/shared/MaterialCombobox'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { procurementApi } from '@/lib/api'
import { formatQty, isPieceUnit } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'

type Line = {
  /** A raw material (material lot) or a bought item (casting, forging, part → Item Stock) */
  kind: 'MATERIAL' | 'ITEM'
  materialId: string
  itemId: string
  qtyReceived: string
  qtyRejected: string
  rejectionReason: string
  supplierLotNo: string
  storageLocation: string
}

type Form = {
  vendorId: string
  challanNo: string
  challanDate: string
  vehicleNo: string
  transportName: string
  transporter: string
  loadingName: string
  arrivalTime: string
  notes: string
  items: Line[]
}

const EMPTY_LINE: Line = { kind: 'ITEM', materialId: '', itemId: '', qtyReceived: '', qtyRejected: '', rejectionReason: '', supplierLotNo: '', storageLocation: '' }
const today = () => new Date().toISOString().slice(0, 10)

/** Receive material that came on the vendor's challan with no purchase order. */
export default function DirectReceiptForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  // Unit / weight of each picked material, by line (the combobox hands the row back when one is picked)
  const [picked, setPicked] = useState<Record<number, { unit: string; weightPerPieceKg?: string | null }>>({})

  const { register, handleSubmit, control, watch, setValue, formState: { errors } } = useForm<Form>({
    defaultValues: { vendorId: '', challanNo: '', challanDate: today(), vehicleNo: '', transportName: '', transporter: '', loadingName: '', arrivalTime: '', notes: '', items: [{ ...EMPTY_LINE }] },
  })
  const { fields, append, remove } = useFieldArray({ control, name: 'items' })
  const lines = watch('items')

  const save = useMutation({
    mutationFn: (f: Form) => procurementApi.receiveDirectGRN({
      vendorId: f.vendorId,
      challanNo: f.challanNo,
      challanDate: f.challanDate,
      vehicleNo: f.vehicleNo || null,
      transportName: f.transportName || null, transporter: f.transporter || null,
      loadingName: f.loadingName || null, arrivalTime: f.arrivalTime || null,
      notes: f.notes || null,
      items: f.items.map((l) => ({
        ...(l.kind === 'ITEM' ? { itemId: l.itemId } : { materialId: l.materialId }),
        qtyReceived: l.qtyReceived,
        qtyRejected: l.qtyRejected || 0,
        rejectionReason: l.rejectionReason || null,
        supplierLotNo: l.supplierLotNo || null,
        storageLocation: l.storageLocation || null,
      })),
    }),
    onSuccess: (grn: any) => {
      for (const k of ['grns', 'stock', 'materials', 'lots']) qc.invalidateQueries({ queryKey: [k] })
      for (const k of ['item-lots', 'item-stock-ledger']) qc.invalidateQueries({ queryKey: [k] })
      toast({ title: `${grn.grnNo} booked`, description: 'Stock lots created from the challan: materials in Material Stock, items in Item Stock.' })
      navigate('/procurement/grn')
    },
    onError: (e: unknown) => toast({ title: 'Could not book receipt', description: apiMessage(e), variant: 'destructive' }),
  })

  const removeLine = (i: number) => {
    remove(i)
    // Picked units are keyed by line position: shift the ones after the removed line up by one
    setPicked((p) => Object.fromEntries(Object.entries(p).filter(([k]) => +k !== i).map(([k, v]) => [+k > i ? +k - 1 : +k, v])))
  }

  return (
    <FormPage
      title="Receive Without PO"
      description="Book raw material and bought items (castings, forgings, parts) that arrived on the vendor's challan without a PO. Stock is available as soon as you save."
      breadcrumbs={[{ label: 'Purchase' }, { label: 'Goods Receipt', href: '/procurement/grn' }, { label: 'Without PO' }]}
      backTo="/procurement/grn"
      onSubmit={handleSubmit((d) => save.mutate(d))}
      saving={save.isPending}
      submitLabel="Book Receipt"
    >
      <div className="space-y-6">
        {/* The GRN number and lot numbers this receipt will get (accepted = received − rejected) */}
        <ReceiptNumbersPreview vendorId={watch('vendorId')} challanNo={watch('challanNo')}
          qtys={(lines ?? []).filter((l) => (l.kind === 'ITEM' ? l.itemId : l.materialId)).map((l) => Number(l.qtyReceived || 0) - Number(l.qtyRejected || 0))} />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label="Vendor" required error={errors.vendorId?.message}>
            <Controller
              control={control}
              name="vendorId"
              rules={{ required: 'Select a vendor' }}
              render={({ field }) => <VendorCombobox value={field.value} onChange={field.onChange} addNew />}
            />
          </FormField>
          <FormField label="Challan No." required error={errors.challanNo?.message} hint="As written on the vendor's challan — it goes into the lot numbers">
            <Input {...register('challanNo', { required: 'Required', validate: (v) => v.trim() !== '' || 'Required' })} className="font-mono" />
          </FormField>
          <FormField label="Challan Date" required error={errors.challanDate?.message}>
            <Input type="date" max={today()} {...register('challanDate', { required: 'Required' })} />
          </FormField>
          <FormField label="Vehicle No.">
            <Input {...register('vehicleNo')} placeholder="GJ-03-AB-1234" className="font-mono" />
          </FormField>
          {/* Printed on the receipt note like the paper challan */}
          <FormField label="Transport Name"><Input {...register('transportName')} placeholder="Who brought it" /></FormField>
          <FormField label="Transport"><Input {...register('transporter')} placeholder="e.g. Activa, tempo, courier" /></FormField>
          <FormField label="Loading Name"><Input {...register('loadingName')} placeholder="Who unloaded it" /></FormField>
          <FormField label="Time"><Input type="time" {...register('arrivalTime')} /></FormField>
          <FormField label="Notes" className="md:col-span-2">
            <Textarea {...register('notes')} rows={2} placeholder="Anything the store should know about this delivery…" />
          </FormField>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium">Material and items on the challan</p>
            <Button type="button" size="sm" variant="outline" onClick={() => append({ ...EMPTY_LINE })}>
              <Plus className="mr-1 h-3.5 w-3.5" />Add line
            </Button>
          </div>

          {fields.map((field, i) => {
            const kind = lines?.[i]?.kind ?? 'MATERIAL'
            const unit = kind === 'ITEM' ? 'pcs' : picked[i]?.unit
            const whole = isPieceUnit(unit)
            const received = Number(lines?.[i]?.qtyReceived || 0)
            const rejected = Number(lines?.[i]?.qtyRejected || 0)
            const accepted = Math.max(received - rejected, 0)
            const step = whole ? 1 : 0.001
            const lineErr = errors.items?.[i]
            return (
              <div key={field.id} className="space-y-3 rounded-md border p-3">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1 space-y-2">
                    <Controller control={control} name={`items.${i}.kind`} render={({ field: k }) => (
                      <div className="inline-flex rounded-md border p-0.5" role="group" aria-label={`Line ${i + 1} type`}>
                        {([['ITEM', 'Item'], ['MATERIAL', 'Material']] as const).map(([v, l]) => (
                          <button key={v} type="button" aria-pressed={k.value === v}
                            onClick={() => { k.onChange(v); setValue(`items.${i}.materialId`, ''); setValue(`items.${i}.itemId`, '') }}
                            className={cn('rounded px-3 py-1 text-xs font-medium', k.value === v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}>
                            {l}
                          </button>
                        ))}
                      </div>
                    )} />
                    {kind === 'ITEM' ? (
                      <FormField label="Item" required hint="Goes into Stores → Stock → Items as a lot" error={lineErr?.itemId?.message}>
                        <Controller
                          control={control}
                          name={`items.${i}.itemId`}
                          rules={{ validate: (v, all) => all.items[i]?.kind !== 'ITEM' || !!v || 'Select an item' }}
                          render={({ field: f }) => <ItemCombobox addNew value={f.value} onChange={(id) => f.onChange(id)} />}
                        />
                      </FormField>
                    ) : (
                    <FormField label="Material" required error={lineErr?.materialId?.message}>
                      <Controller
                        control={control}
                        name={`items.${i}.materialId`}
                        rules={{ validate: (v, all) => all.items[i]?.kind === 'ITEM' || !!v || 'Select a material' }}
                        render={({ field: f }) => (
                          <MaterialCombobox
                  addNew
                            value={f.value}
                            onChange={(id, m) => {
                              f.onChange(id)
                              setPicked((p) => ({ ...p, [i]: m ? { unit: m.unit, weightPerPieceKg: m.weightPerPieceKg } : (undefined as never) }))
                            }}
                          />
                        )}
                      />
                    </FormField>
                    )}
                  </div>
                  {fields.length > 1 && (
                    <Button type="button" variant="ghost" size="sm" className="mt-6" onClick={() => removeLine(i)} title="Remove line">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  <FormField label={unit ? `Qty Received (${unit})` : 'Qty Received'} required error={lineErr?.qtyReceived?.message}>
                    <Input
                      type="number" step={step} min={step} placeholder={whole ? '0' : '0.000'}
                      {...register(`items.${i}.qtyReceived`, {
                        required: 'Required',
                        validate: (v) => Number(v) > 0 && (!whole || Number.isInteger(Number(v))) || (whole ? 'Whole number of pieces' : 'Must be greater than 0'),
                      })}
                    />
                  </FormField>
                  <FormField label={unit ? `Qty Rejected (${unit})` : 'Qty Rejected'} error={lineErr?.qtyRejected?.message}>
                    <Input
                      type="number" step={step} min={0} placeholder="0"
                      {...register(`items.${i}.qtyRejected`, {
                        validate: (v) => {
                          if (!v) return true
                          if (whole && !Number.isInteger(Number(v))) return 'Whole number of pieces'
                          return Number(v) <= received || 'More than received'
                        },
                      })}
                    />
                  </FormField>
                  <FormField label="Supplier Lot / Heat No.">
                    <Input {...register(`items.${i}.supplierLotNo`)} className="font-mono" />
                  </FormField>
                  <FormField label="Storage Location">
                    <Input {...register(`items.${i}.storageLocation`)} placeholder="e.g. Bar Rack A-1" />
                  </FormField>
                </div>

                {rejected > 0 && (
                  <FormField label="Rejection Reason" required error={lineErr?.rejectionReason?.message}>
                    <Input {...register(`items.${i}.rejectionReason`, { validate: (v) => rejected <= 0 || v.trim() !== '' || 'Say why it was rejected' })} />
                  </FormField>
                )}

                {unit && received > 0 && (
                  <p className="text-xs text-muted-foreground">
                    To stock: <span className="font-medium text-foreground">{formatQty(accepted, unit, picked[i]?.weightPerPieceKg)}</span>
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
