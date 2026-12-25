// New sales order: same layout as New Quotation and Receive Goods.
//   Top: the customer, their PO number, dates and notes — beside it the order value worked out from the lines.
//   Below: one row per part (qty, agreed price, drawing rev, delivery date), saved together with the order.
// Lines may also be left out and added on the order's own page; a row with nothing filled in is skipped on save.
import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller, useFieldArray } from 'react-hook-form'
import { Plus, Trash2 } from 'lucide-react'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { FormSection, FormSectionPart, LinesHeader, linesTable } from '@/components/shared/FormSection'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { Input } from '@/components/ui/input'
import { DateInput } from '@/components/ui/date-input'
import { todayISO } from '@/lib/dates'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { salesApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { cn, formatCurrency } from '@/lib/utils'

type Line = { itemId: string; qty: string; unitPrice: string; drawingRev: string; deliveryDate: string }
type FormData = {
  customerId: string
  customerPoNo: string
  soDate: string
  deliveryDate: string
  notes: string
  items: Line[]
}

const EMPTY_LINE: Line = { itemId: '', qty: '', unitPrice: '', drawingRev: '', deliveryDate: '' }
const num = (v: unknown) => Number(v || 0) || 0
const round2 = (n: number) => Math.round(n * 100) / 100
/** A row nobody touched: skipped on save instead of refused */
const isBlank = (l?: Line) => !l || (!l.itemId && !l.qty && !l.unitPrice && !l.drawingRev.trim() && !l.deliveryDate)

export default function SalesOrderForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { register, handleSubmit, control, watch, formState: { errors } } = useForm<FormData>({
    defaultValues: { customerId: '', customerPoNo: '', soDate: todayISO(), deliveryDate: '', notes: '', items: [{ ...EMPTY_LINE }] },
  })
  const { fields, append, remove } = useFieldArray({ control, name: 'items' })
  const lines = watch('items')
  const orderDelivery = watch('deliveryDate')

  const mutation = useMutation({
    mutationFn: (f: FormData) => salesApi.createOrder({
      customerId: f.customerId,
      customerPoNo: f.customerPoNo.trim() || undefined,
      soDate: f.soDate,
      deliveryDate: f.deliveryDate || undefined,
      notes: f.notes.trim() || undefined,
      items: f.items.filter((l) => !isBlank(l)).map((l) => ({
        itemId: l.itemId,
        qty: l.qty,
        unitPrice: l.unitPrice,
        drawingRev: l.drawingRev.trim() || undefined,
        // Blank: the order's delivery date
        deliveryDate: l.deliveryDate || f.deliveryDate || undefined,
      })),
    }),
    onSuccess: (created: { id?: string; soNo?: string }, f) => {
      qc.invalidateQueries({ queryKey: ['sales-orders'] })
      const n = f.items.filter((l) => !isBlank(l)).length
      toast({ title: `Sales order ${created?.soNo ?? ''} created`.trim(), description: n ? `${n} line${n === 1 ? '' : 's'} saved.` : 'Add its lines on the order page.' })
      navigate(created?.id ? `/sales/orders/${created.id}` : '/sales/orders')
    },
    onError: (err: unknown) => toast({ title: 'Could not create the sales order', description: apiMessage(err), variant: 'destructive' }),
  })

  const amounts = (lines ?? []).map((l) => round2(num(l.qty) * num(l.unitPrice)))
  const total = round2(amounts.reduce((s, a) => s + a, 0))
  const filled = (lines ?? []).filter((l) => !isBlank(l))
  const pieces = filled.reduce((s, l) => s + num(l.qty), 0)
  const err = (m?: string) => (m ? <p role="alert" className="mt-1 text-xs text-destructive">{m}</p> : null)

  return (
    <FormPage
      title="New Sales Order"
      description="Pick the customer, then one row per part with the agreed price. You can also add lines later on the order page."
      breadcrumbs={[{ label: 'Sales' }, { label: 'Sales Orders', href: '/sales/orders' }, { label: 'New' }]}
      backTo="/sales/orders"
      onSubmit={handleSubmit((d) => mutation.mutate(d))}
      saving={mutation.isPending}
      submitLabel="Create SO"
      actionsAt="top"
      card={false}
    >
      <div className="space-y-5">
        {/* ── Header: who ordered, their reference, the dates — and the order value beside it ── */}
        <div className="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <FormSection label="Sales order details">
            <FormSectionPart className="lg:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)]">
              <FormField label="Customer" required error={errors.customerId?.message}>
                <Controller
                  name="customerId"
                  control={control}
                  rules={{ required: 'Customer is required' }}
                  render={({ field }) => <CustomerCombobox value={field.value} onChange={field.onChange} placeholder="Search customer..." addNew />}
                />
              </FormField>
              <FormField label="Customer PO no.">
                <Input {...register('customerPoNo')} placeholder="Their purchase order reference" className="font-mono" />
              </FormField>
              <FormField label="SO date" required error={errors.soDate?.message}>
                <DateInput {...register('soDate', { required: 'SO date is required' })} />
              </FormField>
              <FormField label="Delivery date" hint="Lines without their own date take this">
                <DateInput {...register('deliveryDate')} />
              </FormField>
            </FormSectionPart>
            <FormSectionPart className="sm:grid-cols-1">
              <FormField label="Notes">
                <Textarea {...register('notes')} rows={1} className="min-h-9 resize-y" placeholder="Special delivery instructions or remarks…" />
              </FormField>
            </FormSectionPart>
          </FormSection>

          <section aria-label="Order value" className="overflow-hidden rounded-lg border bg-card shadow-sm">
            <div className="border-b bg-muted/30 px-4 py-2.5">
              <p className="text-sm font-semibold">Order value</p>
              <p className="text-xs text-muted-foreground">Worked out from the lines below, before GST</p>
            </div>
            <dl className="space-y-2.5 p-4 text-sm" aria-live="polite">
              <div className="flex items-baseline justify-between gap-3"><dt className="text-muted-foreground">Lines</dt><dd className="tabular-nums">{filled.length}</dd></div>
              <div className="flex items-baseline justify-between gap-3"><dt className="text-muted-foreground">Pieces</dt><dd className="tabular-nums">{pieces.toLocaleString('en-IN')} pcs</dd></div>
              <div className="flex items-baseline justify-between gap-3 border-t pt-2.5">
                <dt className="font-semibold">Total</dt>
                <dd className="text-lg font-bold tabular-nums">{formatCurrency(total)}</dd>
              </div>
            </dl>
          </section>
        </div>

        {/* ── Lines ── */}
        <section aria-label="Lines of the sales order" className="space-y-2">
          <LinesHeader
            title="Parts ordered"
            hint="One row per part. Price is per piece as agreed with the customer."
            action={<Button type="button" size="sm" variant="outline" onClick={() => append({ ...EMPTY_LINE })}><Plus className="mr-1 h-3.5 w-3.5" />Add line</Button>}
          />
          <div className={linesTable.wrap}>
            <table className={cn(linesTable.table, 'min-w-[960px]')}>
              <thead>
                <tr className={linesTable.headRow}>
                  <th className="w-10 px-3 py-2 font-medium">#</th>
                  <th className={linesTable.th}>Part / item <span className="text-destructive" aria-hidden>*</span></th>
                  <th className={cn(linesTable.th, 'w-32 text-right')}>Quantity <span className="text-destructive" aria-hidden>*</span></th>
                  <th className={cn(linesTable.th, 'w-36 text-right')}>Price <span className="text-destructive" aria-hidden>*</span></th>
                  <th className={cn(linesTable.th, 'w-28')}>Drawing rev</th>
                  <th className={cn(linesTable.th, 'w-40')}>Delivery date</th>
                  <th className={cn(linesTable.th, 'w-32 text-right')}>Amount</th>
                  <th className="w-10 px-2 py-2"><span className="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {fields.map((field, i) => {
                  const lineErr = errors.items?.[i]
                  const blank = isBlank(lines?.[i])
                  return (
                    <tr key={field.id} className="align-top">
                      <td className="px-3 py-2.5 text-xs font-medium tabular-nums text-muted-foreground">{i + 1}</td>
                      <td className={cn(linesTable.td, 'min-w-[16rem]')}>
                        <Controller
                          control={control}
                          name={`items.${i}.itemId`}
                          rules={{ validate: (v, all) => isBlank(all.items[i]) || !!v || 'Select a part' }}
                          render={({ field: f }) => <ItemCombobox addNew value={f.value} onChange={(id) => f.onChange(id)} placeholder="Search part..." />}
                        />
                        {err(lineErr?.itemId?.message)}
                      </td>
                      <td className={linesTable.td}>
                        <div className="relative">
                          <Input aria-label={`Line ${i + 1} quantity`} className="pr-10 text-right tabular-nums" type="number" step={1} min={1} placeholder="0"
                            {...register(`items.${i}.qty`, { validate: (v, all) => isBlank(all.items[i]) || (Number(v) > 0 && Number.isInteger(Number(v))) || 'Whole number of pieces' })} />
                          <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">pcs</span>
                        </div>
                        {err(lineErr?.qty?.message)}
                      </td>
                      <td className={linesTable.td}>
                        <div className="relative">
                          <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">₹</span>
                          <Input aria-label={`Line ${i + 1} price per piece`} className="pl-6 pr-10 text-right tabular-nums" type="number" step="0.01" min={0} placeholder="0.00"
                            {...register(`items.${i}.unitPrice`, { validate: (v, all) => isBlank(all.items[i]) || (v !== '' && Number(v) >= 0) || 'Enter the price' })} />
                          <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">/pc</span>
                        </div>
                        {err(lineErr?.unitPrice?.message)}
                      </td>
                      <td className={linesTable.td}>
                        <Input aria-label={`Line ${i + 1} drawing revision`} placeholder="Rev A" className="font-mono" {...register(`items.${i}.drawingRev`)} />
                      </td>
                      <td className={linesTable.td}>
                        <DateInput aria-label={`Line ${i + 1} delivery date`} {...register(`items.${i}.deliveryDate`)} />
                        {!lines?.[i]?.deliveryDate && orderDelivery && !blank && <p className="mt-1 text-xs text-muted-foreground">Order's date</p>}
                      </td>
                      <td className="px-2 py-2.5 text-right">
                        {blank || !amounts[i] ? <span className="text-muted-foreground">—</span> : <span className="font-semibold tabular-nums">{formatCurrency(amounts[i])}</span>}
                      </td>
                      <td className="px-2 py-2 text-right">
                        {fields.length > 1 && (
                          <Button type="button" variant="ghost" size="icon" className="h-9 w-9 text-muted-foreground hover:text-destructive"
                            onClick={() => remove(i)} aria-label={`Remove line ${i + 1}`} title="Remove line">
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr className={linesTable.footRow}>
                  <td className="px-3 py-2.5" />
                  <td className={linesTable.ft}>
                    Total
                    <span className="ml-2 text-xs font-normal text-muted-foreground">{filled.length} line{filled.length === 1 ? '' : 's'}</span>
                  </td>
                  <td className={cn(linesTable.ft, 'text-right tabular-nums')}>{pieces.toLocaleString('en-IN')} pcs</td>
                  <td colSpan={3} />
                  <td className={cn(linesTable.ft, 'text-right tabular-nums')}>{formatCurrency(total)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      </div>
    </FormPage>
  )
}
