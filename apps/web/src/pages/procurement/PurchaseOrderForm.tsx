// New purchase order: same layout as Receive Goods and New Quotation.
//   Top: who it is for, what kind of PO, when it is due, notes — beside it the amount, worked out from the lines.
//   Below: one row per line (a bought item, a raw material, or a service typed in), saved together with the PO.
// Lines may also be left out and added on the PO's own page; a row with nothing filled in is skipped on save.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller, useFieldArray } from 'react-hook-form'
import { Plus, Trash2 } from 'lucide-react'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { FormSection, FormSectionPart, NextNumber, LinesHeader, linesTable } from '@/components/shared/FormSection'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { MaterialCombobox } from '@/components/shared/MaterialCombobox'
import { Input } from '@/components/ui/input'
import { DateInput } from '@/components/ui/date-input'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { procurementApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { cn, formatCurrency, formatQty, isPieceUnit } from '@/lib/utils'

/** What a line buys: a bought item (casting, forging, part), a raw material, or a service / anything else */
type LineKind = 'ITEM' | 'MATERIAL' | 'OTHER'

type Line = {
  kind: LineKind
  itemId: string
  materialId: string
  description: string
  qty: string
  unitPrice: string
  taxPct: string
  notes: string
}

type CreateForm = {
  vendorId: string
  poType: 'MATERIAL' | 'SERVICE' | 'SUBCONTRACT'
  expectedDelivery: string
  notes: string
  items: Line[]
}

const DEFAULT_TAX = '18'
const EMPTY_LINE: Line = { kind: 'ITEM', itemId: '', materialId: '', description: '', qty: '', unitPrice: '', taxPct: DEFAULT_TAX, notes: '' }
const KINDS = [['ITEM', 'Item', 'Casting, forging, bought part'], ['MATERIAL', 'Material', 'Bar, plate, consumables'], ['OTHER', 'Service', 'Job work, labour, other']] as const
const num = (v: unknown) => Number(v || 0) || 0
const round2 = (n: number) => Math.round(n * 100) / 100
/** A row nobody touched: skipped on save instead of refused */
const isBlank = (l?: Line) => !l || (!l.itemId && !l.materialId && !l.description.trim() && !l.qty && !l.unitPrice)
/** The picked material's unit (and weight of one piece): the quantity is in it; items are pcs, services have none */
type Picked = { unit: string; weightPerPieceKg?: string | null }

export default function PurchaseOrderForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  // Unit of each picked material, by the line's field id (survives removing a line above it)
  const [picked, setPicked] = useState<Record<string, Picked | undefined>>({})

  const { register, handleSubmit, control, watch, setValue, formState: { errors } } = useForm<CreateForm>({
    defaultValues: { vendorId: '', poType: 'MATERIAL', expectedDelivery: '', notes: '', items: [{ ...EMPTY_LINE }] },
  })
  const { fields, append, remove } = useFieldArray({ control, name: 'items' })
  const lines = watch('items')

  // The number this PO will get (given on save — someone saving first takes it, then this one gets the next)
  const nextNo = useQuery({ queryKey: ['next-number', 'PURCHASE_ORDER'], queryFn: () => procurementApi.getNextNumber('PURCHASE_ORDER'), refetchInterval: 30_000 })

  const createMutation = useMutation({
    mutationFn: (form: CreateForm) => procurementApi.createPurchaseOrder({
      vendorId: form.vendorId,
      poType: form.poType,
      expectedDelivery: form.expectedDelivery || null,
      notes: form.notes || null,
      items: form.items.filter((l) => !isBlank(l)).map((l) => ({
        itemId: l.kind === 'ITEM' ? l.itemId || null : null,
        materialId: l.kind === 'MATERIAL' ? l.materialId || null : null,
        description: l.description.trim() || null,
        qty: l.qty,
        unitPrice: l.unitPrice,
        taxPct: l.taxPct === '' ? DEFAULT_TAX : l.taxPct,
        notes: l.notes.trim() || null,
      })),
    }),
    onSuccess: (po: { id?: string; poNo?: string; items?: unknown[] }) => {
      qc.invalidateQueries({ queryKey: ['purchase-orders'] })
      const n = po.items?.length ?? 0
      toast({ title: `PO ${po.poNo} created`, description: n ? `${n} line${n === 1 ? '' : 's'} saved as a draft. Send it to the vendor from the PO page.` : 'Add its lines on the PO page.' })
      navigate(po?.id ? `/procurement/purchase-orders/${po.id}` : '/procurement/purchase-orders')
    },
    onError: (e: unknown) => toast({ title: 'Could not create the PO', description: apiMessage(e), variant: 'destructive' }),
  })

  const unitOf = (i: number): string | undefined => {
    const l = lines?.[i]
    if (l?.kind === 'ITEM') return 'pcs'
    if (l?.kind === 'MATERIAL') return picked[fields[i]?.id]?.unit
    return undefined
  }

  // ── The amount (worked out the way the PO page shows it: Σ qty × rate, GST per line) ──
  const amounts = (lines ?? []).map((l) => {
    const base = round2(num(l.qty) * num(l.unitPrice))
    const tax = round2(base * num(l.taxPct === '' ? DEFAULT_TAX : l.taxPct) / 100)
    return { base, tax }
  })
  const subtotal = round2(amounts.reduce((s, a) => s + a.base, 0))
  const gst = round2(amounts.reduce((s, a) => s + a.tax, 0))
  const grand = round2(subtotal + gst)
  const filledCount = (lines ?? []).filter((l) => !isBlank(l)).length

  const err = (m?: string) => (m ? <p role="alert" className="mt-1 text-xs text-destructive">{m}</p> : null)

  return (
    <FormPage
      title="New Purchase Order"
      description="Pick the vendor, then one row per item, material or service. You can also add lines later on the PO page."
      breadcrumbs={[{ label: 'Purchase' }, { label: 'Purchase Orders', href: '/procurement/purchase-orders' }, { label: 'New' }]}
      backTo="/procurement/purchase-orders"
      onSubmit={handleSubmit((d) => createMutation.mutate(d))}
      saving={createMutation.isPending}
      submitLabel="Create PO"
      actionsAt="top"
      card={false}
    >
      <div className="space-y-5">
        {/* ── Header: who it is for, what kind, when — and the amount beside it ── */}
        <div className="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <FormSection label="Purchase order details" strip={<NextNumber label="PO" value={nextNo.data?.next} loading={nextNo.isLoading} failed={nextNo.isError} />}>
            <FormSectionPart className="lg:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_minmax(0,1.2fr)]">
              <FormField label="Vendor" required error={errors.vendorId?.message}>
                <Controller
                  control={control}
                  name="vendorId"
                  rules={{ required: 'Select a vendor' }}
                  render={({ field }) => <VendorCombobox value={field.value} onChange={field.onChange} addNew />}
                />
              </FormField>
              <FormField label="PO type" required error={errors.poType?.message}>
                <Controller
                  control={control}
                  name="poType"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger aria-label="PO type"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="MATERIAL">Material — raw material / consumables</SelectItem>
                        <SelectItem value="SERVICE">Service — maintenance, calibration, repairs</SelectItem>
                        <SelectItem value="SUBCONTRACT">Subcontract — job work / outsourcing</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                />
              </FormField>
              <FormField label="Expected delivery">
                <DateInput {...register('expectedDelivery')} />
              </FormField>
            </FormSectionPart>
            <FormSectionPart className="sm:grid-cols-1">
              <FormField label="Notes" hint="Printed on the PO">
                <Textarea {...register('notes')} rows={1} className="min-h-9 resize-y" placeholder="Any special instructions for the vendor…" />
              </FormField>
            </FormSectionPart>
          </FormSection>

          <section aria-label="Amount" className="overflow-hidden rounded-lg border bg-card shadow-sm">
            <div className="border-b bg-muted/30 px-4 py-2.5">
              <p className="text-sm font-semibold">Amount</p>
              <p className="text-xs text-muted-foreground">Worked out from the lines below</p>
            </div>
            <dl className="space-y-2.5 p-4 text-sm" aria-live="polite">
              <div className="flex items-baseline justify-between gap-3"><dt className="text-muted-foreground">Lines</dt><dd className="tabular-nums">{filledCount}</dd></div>
              <div className="flex items-baseline justify-between gap-3"><dt className="text-muted-foreground">Subtotal</dt><dd className="tabular-nums">{formatCurrency(subtotal)}</dd></div>
              <div className="flex items-baseline justify-between gap-3"><dt className="text-muted-foreground">GST</dt><dd className="tabular-nums">{formatCurrency(gst)}</dd></div>
              <div className="flex items-baseline justify-between gap-3 border-t pt-2.5">
                <dt className="font-semibold">Total (incl. GST)</dt>
                <dd className="text-lg font-bold tabular-nums">{formatCurrency(grand)}</dd>
              </div>
            </dl>
          </section>
        </div>

        {/* ── Lines ── */}
        <section aria-label="Lines of the purchase order" className="space-y-2">
          <LinesHeader
            title="Lines"
            hint="One row per item, material or service. Amount = quantity × rate; GST is added per line."
            action={<Button type="button" size="sm" variant="outline" onClick={() => append({ ...EMPTY_LINE })}><Plus className="mr-1 h-3.5 w-3.5" />Add line</Button>}
          />

          <div className={linesTable.wrap}>
            <table className={cn(linesTable.table, 'min-w-[1080px]')}>
              <thead>
                <tr className={linesTable.headRow}>
                  <th className="w-10 px-3 py-2 font-medium">#</th>
                  <th className={cn(linesTable.th, 'w-56')}>Type</th>
                  <th className={linesTable.th}>Item / material / service <span className="text-destructive" aria-hidden>*</span></th>
                  <th className={cn(linesTable.th, 'w-32 text-right')}>Quantity <span className="text-destructive" aria-hidden>*</span></th>
                  <th className={cn(linesTable.th, 'w-32 text-right')}>Rate <span className="text-destructive" aria-hidden>*</span></th>
                  <th className={cn(linesTable.th, 'w-24 text-right')}>GST</th>
                  <th className={cn(linesTable.th, 'w-32 text-right')}>Amount</th>
                  <th className={cn(linesTable.th, 'w-44')}>Notes</th>
                  <th className="w-10 px-2 py-2"><span className="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {fields.map((field, i) => {
                  const l = lines?.[i]
                  const kind = l?.kind ?? 'ITEM'
                  const unit = unitOf(i)
                  const whole = isPieceUnit(unit)
                  const step = whole ? 1 : 0.001
                  const lineErr = errors.items?.[i]
                  const blank = isBlank(l)
                  const p = picked[field.id]
                  return (
                    <tr key={field.id} className="align-top">
                      <td className="px-3 py-2.5 text-xs font-medium tabular-nums text-muted-foreground">{i + 1}</td>
                      <td className={linesTable.td}>
                        <Controller control={control} name={`items.${i}.kind`} render={({ field: k }) => (
                          <div className="inline-flex rounded-md border bg-background p-0.5" role="group" aria-label={`Line ${i + 1} type`}>
                            {KINDS.map(([v, label, sub]) => (
                              <button key={v} type="button" aria-pressed={k.value === v} title={sub}
                                onClick={() => {
                                  k.onChange(v)
                                  setValue(`items.${i}.itemId`, '')
                                  setValue(`items.${i}.materialId`, '')
                                  setPicked((s) => ({ ...s, [field.id]: undefined }))
                                }}
                                className={cn('rounded px-2.5 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                  k.value === v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}>
                                {label}
                              </button>
                            ))}
                          </div>
                        )} />
                      </td>
                      <td className={cn(linesTable.td, 'min-w-[16rem] space-y-1.5')}>
                        {kind === 'ITEM' && (
                          <Controller
                            control={control}
                            name={`items.${i}.itemId`}
                            rules={{ validate: (v, all) => isBlank(all.items[i]) || all.items[i]?.kind !== 'ITEM' || !!v || 'Select an item' }}
                            render={({ field: f }) => <ItemCombobox addNew value={f.value} onChange={(id) => f.onChange(id)} />}
                          />
                        )}
                        {kind === 'MATERIAL' && (
                          <Controller
                            control={control}
                            name={`items.${i}.materialId`}
                            rules={{ validate: (v, all) => isBlank(all.items[i]) || all.items[i]?.kind !== 'MATERIAL' || !!v || 'Select a material' }}
                            render={({ field: f }) => (
                              <MaterialCombobox
                                addNew
                                ownerType="OWN"
                                value={f.value}
                                onChange={(id, m) => {
                                  f.onChange(id)
                                  setPicked((s) => ({ ...s, [field.id]: m ? { unit: m.unit, weightPerPieceKg: m.weightPerPieceKg } : undefined }))
                                  // The material's last cost as a starting rate, only when no rate is typed yet
                                  if (m && Number(m.unitCost) > 0 && !lines?.[i]?.unitPrice) setValue(`items.${i}.unitPrice`, String(Number(m.unitCost)))
                                }}
                              />
                            )}
                          />
                        )}
                        <Input
                          aria-label={`Line ${i + 1} description`}
                          placeholder={kind === 'OTHER' ? 'e.g. Turning job work, calibration of 10 gauges…' : 'Description (optional) — size, grade, drawing rev.'}
                          {...register(`items.${i}.description`, {
                            validate: (v, all) => isBlank(all.items[i]) || all.items[i]?.kind !== 'OTHER' || v.trim() !== '' || 'Say what is bought',
                          })}
                        />
                        {err(kind === 'ITEM' ? lineErr?.itemId?.message : kind === 'MATERIAL' ? lineErr?.materialId?.message : lineErr?.description?.message)}
                      </td>
                      <td className={linesTable.td}>
                        <div className="relative">
                          <Input aria-label={`Line ${i + 1} quantity`} className={cn('text-right tabular-nums', unit && 'pr-10')}
                            type="number" step={step} min={step} placeholder={whole ? '0' : '0.000'}
                            {...register(`items.${i}.qty`, {
                              validate: (v, all) => isBlank(all.items[i]) || (Number(v) > 0 && (!whole || Number.isInteger(Number(v)))) || (whole ? 'Whole number of pieces' : 'More than 0'),
                            })} />
                          {unit && <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{unit}</span>}
                        </div>
                        {whole && Number(p?.weightPerPieceKg) > 0 && num(l?.qty) > 0 && (
                          <p className="mt-1 text-right text-xs text-muted-foreground">{formatQty(l?.qty, unit, p?.weightPerPieceKg)}</p>
                        )}
                        {err(lineErr?.qty?.message)}
                      </td>
                      <td className={linesTable.td}>
                        <div className="relative">
                          <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">₹</span>
                          <Input aria-label={`Line ${i + 1} rate per ${unit ?? 'unit'}`} className="pl-6 text-right tabular-nums"
                            type="number" step="0.01" min={0} placeholder="0.00"
                            {...register(`items.${i}.unitPrice`, {
                              validate: (v, all) => isBlank(all.items[i]) || (v !== '' && Number(v) >= 0) || 'Enter the rate',
                            })} />
                        </div>
                        {unit && <p className="mt-1 text-right text-xs text-muted-foreground">per {unit}</p>}
                        {err(lineErr?.unitPrice?.message)}
                      </td>
                      <td className={linesTable.td}>
                        <div className="relative">
                          <Input aria-label={`Line ${i + 1} GST percent`} className="pr-7 text-right tabular-nums"
                            type="number" step="0.5" min={0} max={100} placeholder={DEFAULT_TAX}
                            {...register(`items.${i}.taxPct`, { validate: (v) => v === '' || (Number(v) >= 0 && Number(v) <= 100) || '0 to 100' })} />
                          <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">%</span>
                        </div>
                        {err(lineErr?.taxPct?.message)}
                      </td>
                      <td className="px-2 py-2.5 text-right">
                        {blank || !amounts[i]?.base
                          ? <span className="text-muted-foreground">—</span>
                          : (
                            <>
                              <span className="font-semibold tabular-nums">{formatCurrency(amounts[i].base)}</span>
                              <span className="block text-xs text-muted-foreground tabular-nums">+ GST {formatCurrency(amounts[i].tax)}</span>
                            </>
                          )}
                      </td>
                      <td className={linesTable.td}>
                        <Input aria-label={`Line ${i + 1} notes`} placeholder="Spec, finish…" {...register(`items.${i}.notes`)} />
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
                  <td colSpan={5} className={linesTable.ft}>
                    Total
                    <span className="ml-2 text-xs font-normal text-muted-foreground">{filledCount} line{filledCount === 1 ? '' : 's'}</span>
                  </td>
                  <td className={cn(linesTable.ft, 'text-right')}>
                    <span className="tabular-nums">{formatCurrency(subtotal)}</span>
                    <span className="block text-xs font-normal text-muted-foreground tabular-nums">+ GST {formatCurrency(gst)}</span>
                  </td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">The PO is saved as a draft. Lines can still be added or removed on the PO page until it is sent.</p>
        </section>
      </div>
    </FormPage>
  )
}
