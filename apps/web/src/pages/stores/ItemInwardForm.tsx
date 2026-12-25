import { Fragment, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller, useFieldArray } from 'react-hook-form'
import { Plus, Trash2 } from 'lucide-react'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { FormSection, FormSectionPart, LinesHeader, linesTable } from '@/components/shared/FormSection'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { productionApi, storesApi } from '@/lib/api'
import { cn, formatQty, isPieceUnit } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'
import { todayISO } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

type Line = { itemId: string; qtyOnChallan: string; qtyReceived: string; qtyRejected: string; rejectionReason: string; storageLocation: string; supplierLotNo: string }
type Form = {
  source: 'VENDOR' | 'CUSTOMER'
  vendorId: string
  customerId: string
  challanNo: string
  challanDate: string
  vehicleNo: string
  notes: string
  /** Pieces sent to make up for ones we returned to this customer (our return challan) */
  replacementForReturnId: string
  items: Line[]
}

const EMPTY_LINE: Line = { itemId: '', qtyOnChallan: '', qtyReceived: '', qtyRejected: '', rejectionReason: '', storageLocation: '', supplierLotNo: '' }
const today = () => todayISO()
const NOT_REPLACEMENT = 'NONE'

/** Items arriving on a challan: from a vendor (your own stock) or from a customer (job work, the customer's stock). */
export default function ItemInwardForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  // Type / unit of each picked item, by line position (the combobox hands the row back when one is picked)
  const [picked, setPicked] = useState<Record<number, { unit: string; itemType: string; customerId?: string | null }>>({})

  const { register, handleSubmit, control, watch, setValue, formState: { errors } } = useForm<Form>({
    defaultValues: { source: 'CUSTOMER', vendorId: '', customerId: '', challanNo: '', challanDate: today(), vehicleNo: '', notes: '', replacementForReturnId: '', items: [{ ...EMPTY_LINE }] },
  })
  const { fields, append, remove } = useFieldArray({ control, name: 'items' })
  const source = watch('source')
  const customerId = watch('customerId')
  const lines = watch('items')
  const fromCustomer = source === 'CUSTOMER'
  // Our return challans to this customer: the pieces they send may replace ones we sent back
  const { data: returnsToCustomer } = useQuery({
    queryKey: ['material-returns', 'to-customer', customerId],
    enabled: fromCustomer && !!customerId,
    queryFn: () => productionApi.getMaterialReturns({ customerId, returnType: 'CUSTOMER' }),
  })

  const save = useMutation({
    mutationFn: (f: Form) => storesApi.receiveItems({
      source: f.source,
      vendorId: fromCustomer ? undefined : f.vendorId,
      customerId: fromCustomer ? f.customerId : undefined,
      challanNo: f.challanNo,
      challanDate: f.challanDate,
      vehicleNo: f.vehicleNo || null,
      notes: f.notes || null,
      replacementForReturnId: fromCustomer && f.replacementForReturnId ? f.replacementForReturnId : null,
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
      actionsAt="top"
      card={false}
    >
      <div className="space-y-5">
        <FormSection label="Challan details">
          <FormSectionPart className="lg:grid-cols-[minmax(0,1.2fr)_minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1fr)]">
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
            <FormField label="Challan no." required error={errors.challanNo?.message}>
              <Input {...register('challanNo', { required: 'Required', validate: (v) => v.trim() !== '' || 'Required' })} className="font-mono" />
            </FormField>
            <FormField label="Challan date" required error={errors.challanDate?.message}>
              <DateInput max={today()} {...register('challanDate', { required: 'Required' })} />
            </FormField>
          </FormSectionPart>
          <FormSectionPart title="How it came" className="lg:grid-cols-[minmax(0,1fr)_minmax(0,4fr)]">
            <FormField label="Vehicle no.">
              <Input {...register('vehicleNo')} placeholder="GJ-03-AB-1234" className="font-mono" />
            </FormField>
            <FormField label="Notes">
              <Textarea {...register('notes')} rows={1} className="min-h-9 resize-y" placeholder="Anything the store should know about this delivery…" />
            </FormField>
            {fromCustomer && !!returnsToCustomer?.length && (
              <FormField label="Replacement for" className="lg:col-span-2" hint="Optional: these pieces make up for ones we sent back. They still get their own lot (own challan and heat).">
                <Controller control={control} name="replacementForReturnId" render={({ field }) => (
                  <Select value={field.value || NOT_REPLACEMENT} onValueChange={(v) => field.onChange(v === NOT_REPLACEMENT ? '' : v)}>
                    <SelectTrigger aria-label="Replacement for"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NOT_REPLACEMENT}>Not a replacement</SelectItem>
                      {returnsToCustomer.map((r) => <SelectItem key={r.id} value={r.id}>{r.returnNo} · {r.itemCode} · {r.qty} pcs · {r.reason}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )} />
              </FormField>
            )}
          </FormSectionPart>
        </FormSection>

        <section aria-label="Items on the challan" className="space-y-2">
          <LinesHeader title="On the challan" hint="One row per item. Accepted = received − rejected goes to stock."
            action={<Button type="button" size="sm" variant="outline" onClick={() => append({ ...EMPTY_LINE })}><Plus className="mr-1 h-3.5 w-3.5" />Add line</Button>} />

          <div className={linesTable.wrap}>
            <table className={cn(linesTable.table, 'min-w-[1040px]')}>
              <thead>
                <tr className={linesTable.headRow}>
                  <th className="w-10 px-3 py-2 font-medium">#</th>
                  <th className={linesTable.th}>Item <span className="text-destructive" aria-hidden>*</span></th>
                  <th className={cn(linesTable.th, 'w-28 text-right')}>On their challan</th>
                  <th className={cn(linesTable.th, 'w-32 text-right')}>Received <span className="text-destructive" aria-hidden>*</span></th>
                  <th className={cn(linesTable.th, 'w-28 text-right')}>Rejected</th>
                  <th className={cn(linesTable.th, 'w-28 text-right')}>To stock</th>
                  <th className={cn(linesTable.th, 'w-40')}>Supplier lot / heat no.</th>
                  <th className={cn(linesTable.th, 'w-36')}>Storage location</th>
                  <th className="w-10 px-2 py-2"><span className="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {fields.map((field, i) => {
                  const unit = picked[i]?.unit
                  const whole = isPieceUnit(unit)
                  const received = Number(lines?.[i]?.qtyReceived || 0)
                  const rejected = Number(lines?.[i]?.qtyRejected || 0)
                  const onChallan = lines?.[i]?.qtyOnChallan === '' || lines?.[i]?.qtyOnChallan === undefined ? null : Number(lines[i].qtyOnChallan)
                  const gap = onChallan === null || !received ? 0 : Math.round((onChallan - received) * 1000) / 1000
                  const step = whole ? 1 : 0.001
                  const lineErr = errors.items?.[i]
                  const wrongType = picked[i] && (fromCustomer ? picked[i].itemType !== 'JOB_WORK' : picked[i].itemType !== 'IN_HOUSE')
                  const otherCustomer = picked[i] && fromCustomer && picked[i].customerId && customerId && picked[i].customerId !== customerId
                  return (
                    <Fragment key={field.id}>
                      <tr className={cn((rejected > 0 || gap !== 0) && '[&>td]:pb-1')}>
                        <td className="px-3 py-2 align-top text-xs text-muted-foreground"><span className="inline-block pt-2.5">{i + 1}</span></td>
                        <td className={linesTable.td}>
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
                          {lineErr?.itemId?.message && <p className="mt-1 text-xs text-destructive">{lineErr.itemId.message}</p>}
                          {wrongType && (
                            <p className="mt-1 text-xs text-destructive">
                              {fromCustomer ? 'This is an in-house item — it is bought from a vendor.' : 'This is a job-work item — it comes from the customer.'}
                            </p>
                          )}
                          {otherCustomer && <p className="mt-1 text-xs text-destructive">This item belongs to a different customer.</p>}
                        </td>
                        <td className={linesTable.td}>
                          <Input type="number" step={step} min={0} placeholder="Same" title="Blank = same as received" className="h-9 text-right tabular-nums"
                            aria-label={`Qty on their challan, line ${i + 1}`} {...register(`items.${i}.qtyOnChallan`)} />
                        </td>
                        <td className={linesTable.td}>
                          <div className="relative">
                            <Input type="number" step={step} min={step} placeholder={whole ? '0' : '0.000'} aria-label={`Qty received, line ${i + 1}`}
                              className={cn('h-9 text-right tabular-nums', unit && 'pr-11')}
                              {...register(`items.${i}.qtyReceived`, {
                                required: 'Required',
                                validate: (v) => (Number(v) > 0 && (!whole || Number.isInteger(Number(v)))) || (whole ? 'Whole number of pieces' : 'Must be greater than 0'),
                              })} />
                            {unit && <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">{unit}</span>}
                          </div>
                          {lineErr?.qtyReceived?.message && <p className="mt-1 text-xs text-destructive">{lineErr.qtyReceived.message}</p>}
                        </td>
                        <td className={linesTable.td}>
                          <Input type="number" step={step} min={0} placeholder="0" aria-label={`Qty rejected, line ${i + 1}`} className="h-9 text-right tabular-nums"
                            {...register(`items.${i}.qtyRejected`, {
                              validate: (v) => {
                                if (!v) return true
                                if (whole && !Number.isInteger(Number(v))) return 'Whole number of pieces'
                                return Number(v) <= received || 'More than received'
                              },
                            })} />
                          {lineErr?.qtyRejected?.message && <p className="mt-1 text-xs text-destructive">{lineErr.qtyRejected.message}</p>}
                        </td>
                        <td className={cn(linesTable.td, 'text-right tabular-nums')}>
                          <span className={cn('inline-block pt-2 font-medium', received > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground')}>
                            {unit && received > 0 ? formatQty(Math.max(received - rejected, 0), unit) : '—'}
                          </span>
                        </td>
                        <td className={linesTable.td}><Input {...register(`items.${i}.supplierLotNo`)} className="h-9 font-mono" aria-label={`Supplier lot, line ${i + 1}`} /></td>
                        <td className={linesTable.td}><Input {...register(`items.${i}.storageLocation`)} className="h-9" placeholder="Bar Rack A-1" aria-label={`Storage location, line ${i + 1}`} /></td>
                        <td className={linesTable.td}>
                          {fields.length > 1 && (
                            <Button type="button" variant="ghost" size="icon" className="h-9 w-9" onClick={() => removeLine(i)} aria-label={`Remove line ${i + 1}`}>
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </td>
                      </tr>
                      {(rejected > 0 || gap !== 0) && (
                        <tr className="!border-t-0">
                          <td />
                          <td colSpan={8} className="px-2 pb-3">
                            <div className="flex flex-wrap items-start gap-3">
                              {rejected > 0 && (
                                <div className="w-full max-w-md">
                                  <Input placeholder="Why rejected (required)" aria-label={`Rejection reason, line ${i + 1}`} className="h-9"
                                    {...register(`items.${i}.rejectionReason`, { validate: (v) => rejected <= 0 || v.trim() !== '' || 'Say why it was rejected' })} />
                                  {lineErr?.rejectionReason?.message && <p className="mt-1 text-xs text-destructive">{lineErr.rejectionReason.message}</p>}
                                </div>
                              )}
                              {gap !== 0 && (
                                <p className={gap > 0 ? 'rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100' : 'rounded-md border border-blue-300 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-100'}>
                                  {gap > 0 ? `Short ${formatQty(gap, unit)} against their challan — it is recorded on the receipt` : `${formatQty(-gap, unit)} more than their challan says — recorded as excess`}
                                </p>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
              {/* Totals of all lines, per unit (pieces and kg are never added together) */}
              {(() => {
                const byUnit = new Map<string, { received: number; rejected: number }>()
                fields.forEach((_, i) => {
                  const unit = picked[i]?.unit
                  if (!unit) return
                  const t = byUnit.get(unit) ?? { received: 0, rejected: 0 }
                  t.received += Number(lines?.[i]?.qtyReceived || 0)
                  t.rejected += Number(lines?.[i]?.qtyRejected || 0)
                  byUnit.set(unit, t)
                })
                const totals = [...byUnit.entries()]
                const cell = (pick: (t: { received: number; rejected: number }) => number, tone = '') => totals.length
                  ? <div className="space-y-0.5">{totals.map(([u, t]) => <div key={u} className={cn('tabular-nums', tone)}>{formatQty(pick(t), u)}</div>)}</div>
                  : <span className="text-muted-foreground">—</span>
                return (
                  <tfoot>
                    <tr className={linesTable.footRow}>
                      <td className="px-3 py-2.5" />
                      <td colSpan={2} className={linesTable.ft}>
                        Total
                        <span className="ml-2 text-xs font-normal text-muted-foreground">{fields.length} line{fields.length === 1 ? '' : 's'}</span>
                      </td>
                      <td className={cn(linesTable.ft, 'text-right')}>{cell(t => t.received)}</td>
                      <td className={cn(linesTable.ft, 'text-right')}>{cell(t => t.rejected, 'text-red-700 dark:text-red-400')}</td>
                      <td className={cn(linesTable.ft, 'text-right')}>{cell(t => Math.max(t.received - t.rejected, 0), 'text-emerald-700 dark:text-emerald-400')}</td>
                      <td colSpan={3} />
                    </tr>
                  </tfoot>
                )
              })()}
            </table>
          </div>
          <p className="text-xs text-muted-foreground">Add a lot's certificate later under Stores → Stock → Items.</p>
        </section>
      </div>
    </FormPage>
  )
}
