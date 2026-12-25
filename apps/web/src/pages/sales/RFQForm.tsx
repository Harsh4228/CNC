// New RFQ from a customer: same layout as New Quotation and Receive Goods.
//   Top: the customer, when it came, when they need the price, notes.
//   Below: one row per part asked for (qty, lot size, drawing no., notes), saved together with the RFQ.
// Lines may also be left out and added on the RFQ's own page; a row with nothing filled in is skipped on save.
import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller, useFieldArray } from 'react-hook-form'
import { AlertTriangle, Plus, Trash2 } from 'lucide-react'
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
import { cn } from '@/lib/utils'

type Line = {
  itemId: string; qty: string; lotSize: string; drawingNo: string; notes: string
  /** Shown only: the picked item's customer and status, to warn before quoting the wrong part */
  itemCustomerId: string; itemCustomerName: string; itemStatus: string
}
type FormData = { customerId: string; receivedDate: string; requiredBy: string; notes: string; items: Line[] }

const EMPTY_LINE: Line = { itemId: '', qty: '', lotSize: '', drawingNo: '', notes: '', itemCustomerId: '', itemCustomerName: '', itemStatus: '' }
const num = (v: unknown) => Number(v || 0) || 0
/** A row nobody touched: skipped on save instead of refused */
const isBlank = (l?: Line) => !l || (!l.itemId && !l.qty && !l.lotSize && !l.drawingNo.trim() && !l.notes.trim())

export default function RFQForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { register, handleSubmit, control, watch, setValue, formState: { errors } } = useForm<FormData>({
    defaultValues: { customerId: '', receivedDate: todayISO(), requiredBy: '', notes: '', items: [{ ...EMPTY_LINE }] },
  })
  const { fields, append, remove } = useFieldArray({ control, name: 'items' })
  const lines = watch('items')
  const customerId = watch('customerId')

  const mutation = useMutation({
    mutationFn: (f: FormData) => salesApi.createRFQ({
      customerId: f.customerId,
      receivedDate: f.receivedDate,
      requiredBy: f.requiredBy || undefined,
      notes: f.notes.trim() || undefined,
      rfqItems: f.items.filter((l) => !isBlank(l)).map((l) => ({
        itemId: l.itemId,
        qty: l.qty,
        lotSize: l.lotSize || undefined,
        drawingNo: l.drawingNo.trim() || undefined,
        notes: l.notes.trim() || undefined,
      })),
    }),
    onSuccess: (created: { id?: string; rfqNo?: string }, f) => {
      qc.invalidateQueries({ queryKey: ['rfqs'] })
      const n = f.items.filter((l) => !isBlank(l)).length
      toast({ title: `RFQ ${created?.rfqNo ?? ''} created`.trim(), description: n ? `${n} part${n === 1 ? '' : 's'} saved. Make the quotation from the RFQ page.` : 'Add the parts on the RFQ page.' })
      navigate(created?.id ? `/sales/rfq/${created.id}` : '/sales/rfq')
    },
    onError: (err: unknown) => toast({ title: 'Could not create the RFQ', description: apiMessage(err), variant: 'destructive' }),
  })

  const filled = (lines ?? []).filter((l) => !isBlank(l))
  const pieces = filled.reduce((s, l) => s + num(l.qty), 0)
  const err = (m?: string) => (m ? <p role="alert" className="mt-1 text-xs text-destructive">{m}</p> : null)

  return (
    <FormPage
      title="New RFQ"
      description="Pick the customer, then one row per part they asked a price for. You can also add parts later on the RFQ page."
      breadcrumbs={[{ label: 'Sales' }, { label: 'RFQ', href: '/sales/rfq' }, { label: 'New' }]}
      backTo="/sales/rfq"
      onSubmit={handleSubmit((d) => mutation.mutate(d))}
      saving={mutation.isPending}
      submitLabel="Create RFQ"
      actionsAt="top"
      card={false}
    >
      <div className="space-y-5">
        <FormSection label="RFQ details">
          <FormSectionPart className="lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <FormField label="Customer" required error={errors.customerId?.message}>
              <Controller
                name="customerId"
                control={control}
                rules={{ required: 'Customer is required' }}
                render={({ field }) => <CustomerCombobox value={field.value} onChange={field.onChange} placeholder="Search customer..." addNew />}
              />
            </FormField>
            <FormField label="Received date" required error={errors.receivedDate?.message}>
              <DateInput {...register('receivedDate', { required: 'Received date is required' })} />
            </FormField>
            <FormField label="Price needed by" error={errors.requiredBy?.message}>
              <DateInput {...register('requiredBy')} />
            </FormField>
          </FormSectionPart>
          <FormSectionPart className="sm:grid-cols-1">
            <FormField label="Notes">
              <Textarea {...register('notes')} rows={1} className="min-h-9 resize-y" placeholder="Any special requirements or remarks…" />
            </FormField>
          </FormSectionPart>
        </FormSection>

        <section aria-label="Parts asked for" className="space-y-2">
          <LinesHeader
            title="Parts asked for"
            hint="One row per part. The part's primary drawing fills in; lot size blank = the whole quantity in one setup."
            action={<Button type="button" size="sm" variant="outline" onClick={() => append({ ...EMPTY_LINE })}><Plus className="mr-1 h-3.5 w-3.5" />Add line</Button>}
          />
          <div className={linesTable.wrap}>
            <table className={cn(linesTable.table, 'min-w-[900px]')}>
              <thead>
                <tr className={linesTable.headRow}>
                  <th className="w-10 px-3 py-2 font-medium">#</th>
                  <th className={linesTable.th}>Part / item <span className="text-destructive" aria-hidden>*</span></th>
                  <th className={cn(linesTable.th, 'w-32 text-right')}>Quantity <span className="text-destructive" aria-hidden>*</span></th>
                  <th className={cn(linesTable.th, 'w-32 text-right')}>Lot size</th>
                  <th className={cn(linesTable.th, 'w-40')}>Drawing no.</th>
                  <th className={cn(linesTable.th, 'w-52')}>Notes</th>
                  <th className="w-10 px-2 py-2"><span className="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {fields.map((field, i) => {
                  const l = lines?.[i]
                  const lineErr = errors.items?.[i]
                  const otherCustomer = !!l?.itemCustomerId && !!customerId && l.itemCustomerId !== customerId
                  const notReleased = !!l?.itemId && !!l.itemStatus && l.itemStatus !== 'RELEASED'
                  return (
                    <tr key={field.id} className="align-top">
                      <td className="px-3 py-2.5 text-xs font-medium tabular-nums text-muted-foreground">{i + 1}</td>
                      <td className={cn(linesTable.td, 'min-w-[16rem]')}>
                        <Controller
                          control={control}
                          name={`items.${i}.itemId`}
                          rules={{ validate: (v, all) => isBlank(all.items[i]) || !!v || 'Select a part' }}
                          render={({ field: f }) => (
                            <ItemCombobox addNew value={f.value} placeholder="Search part..."
                              onChange={(id, row) => {
                                f.onChange(id)
                                const r = row as { drawingNo?: string | null; customerId?: string | null; customer?: { name?: string } | null; status?: string | null } | undefined
                                setValue(`items.${i}.drawingNo`, r?.drawingNo ?? '')
                                setValue(`items.${i}.itemCustomerId`, r?.customerId ?? '')
                                setValue(`items.${i}.itemCustomerName`, r?.customer?.name ?? '')
                                setValue(`items.${i}.itemStatus`, r?.status ?? '')
                              }} />
                          )}
                        />
                        {err(lineErr?.itemId?.message)}
                        {notReleased && (
                          <p className="mt-1 flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400"><AlertTriangle className="h-3 w-3 shrink-0" aria-hidden />Still Draft — release it (approved drawing + routing) before quoting</p>
                        )}
                        {otherCustomer && (
                          <p className="mt-1 flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400"><AlertTriangle className="h-3 w-3 shrink-0" aria-hidden />Belongs to another customer{l?.itemCustomerName ? ` (${l.itemCustomerName})` : ''}</p>
                        )}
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
                          <Input aria-label={`Line ${i + 1} lot size`} className="pr-10 text-right tabular-nums" type="number" step={1} min={1} placeholder="= qty"
                            {...register(`items.${i}.lotSize`, { validate: (v) => !v || (Number(v) >= 1 && Number.isInteger(Number(v))) || 'Whole number' })} />
                          <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">pcs</span>
                        </div>
                        <p className="mt-1 text-right text-xs text-muted-foreground">per setup</p>
                        {err(lineErr?.lotSize?.message)}
                      </td>
                      <td className={linesTable.td}>
                        <Input aria-label={`Line ${i + 1} drawing number`} className="font-mono" {...register(`items.${i}.drawingNo`)} />
                      </td>
                      <td className={linesTable.td}>
                        <Input aria-label={`Line ${i + 1} notes`} placeholder="Special requirements…" {...register(`items.${i}.notes`)} />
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
                    <span className="ml-2 text-xs font-normal text-muted-foreground">{filled.length} part{filled.length === 1 ? '' : 's'}</span>
                  </td>
                  <td className={cn(linesTable.ft, 'text-right tabular-nums')}>{pieces.toLocaleString('en-IN')} pcs</td>
                  <td colSpan={4} />
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      </div>
    </FormPage>
  )
}
