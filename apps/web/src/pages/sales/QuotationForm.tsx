// New quotation (/sales/quotations/new), laid out like Receive Goods: the header (customer, validity, the pricing
// defaults for every line) and an editable table of lines under it, saved together. Each row is priced as it is
// filled in — costs from the part's routing and BOM, then rejection, margin and packing, by the same formula the
// server saves with. The full cost sheet of a line (typed-in costs, NRE, freight) is on the quotation's own page.
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { AlertTriangle, FileText, Plus } from 'lucide-react'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { InfoHint } from '@/components/shared/InfoHint'
import { FormSection, FormSectionPart, LinesHeader } from '@/components/shared/FormSection'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { SectionToggle } from '@/components/shared/SectionToggle'
import { QuoteLineRow, blankQuoteLine, quoteLinePayload, type QuoteLine, type QuoteLinePrice } from '@/components/sales/QuoteLineRow'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { salesApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { formatCurrency } from '@/lib/utils'
import type { CostingSettings, QuoteTerms } from '@/types'
import { DateInput } from '@/components/ui/date-input'

type Header = {
  customerId: string; validUntil: string; notes: string; marginPct: string; packingPct: string
  discountPct: string; taxPct: string
  paymentTerms: string; deliveryTerms: string; freightTerms: string; otherTerms: string
}
/** GST when the quotation does not say (the API's default) */
const DEFAULT_TAX = 18
const round2 = (v: number) => Math.round(v * 100) / 100

let seq = 0
const blankLine = (): QuoteLine => blankQuoteLine(`l${++seq}`)

export default function QuotationForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { data: settings } = useQuery<CostingSettings>({ queryKey: ['costing-settings'], queryFn: salesApi.getCostingSettings, staleTime: 5 * 60_000 })

  const { register, handleSubmit, control, watch, reset, getValues, formState: { errors, dirtyFields } } = useForm<Header>({
    defaultValues: { customerId: '', validUntil: '', notes: '', marginPct: '', packingPct: '', discountPct: '', taxPct: '',
      paymentTerms: '', deliveryTerms: '', freightTerms: '', otherTerms: '' },
  })
  // The terms printed on the customer's copy start from Quote settings (only fields not typed in yet are filled)
  const { data: terms } = useQuery<QuoteTerms>({ queryKey: ['quote-terms'], queryFn: salesApi.getQuoteTerms, staleTime: 5 * 60_000 })
  useEffect(() => {
    if (!terms) return
    const now = getValues()
    const keys = ['paymentTerms', 'deliveryTerms', 'freightTerms', 'otherTerms'] as const
    reset({ ...now, ...Object.fromEntries(keys.filter(k => !dirtyFields[k]).map(k => [k, terms[k] ?? ''])) }, { keepDirty: true })
  }, [terms]) // eslint-disable-line react-hooks/exhaustive-deps
  const [termsOpen, setTermsOpen] = useState(false)
  const [lines, setLines] = useState<QuoteLine[]>([blankLine()])
  const [prices, setPrices] = useState<Record<string, QuoteLinePrice>>({})

  // Defaults every line takes unless the line says otherwise (blank = Quote settings)
  const defaultMargin = String(settings?.defaultMarginPercent ?? 20)
  const defaultPacking = String(settings?.packingPercent ?? 0)
  const headerMargin = watch('marginPct') || defaultMargin
  const headerPacking = watch('packingPct') || defaultPacking

  const setLine = (key: string, patch: Partial<QuoteLine>) => setLines(ls => ls.map(l => (l.key === key ? { ...l, ...patch } : l)))
  const removeLine = (key: string) => {
    setLines(ls => (ls.length === 1 ? [blankLine()] : ls.filter(l => l.key !== key)))
    setPrices(p => { const { [key]: _gone, ...rest } = p; return rest })
  }
  const onPriced = useCallback((key: string, price: QuoteLinePrice) => setPrices(p => ({ ...p, [key]: price })), [])

  const filled = lines.filter(l => l.itemId)

  const create = useMutation({
    mutationFn: async (h: Header) => {
      const bad = filled.find(l => !(Number(l.qty) > 0))
      if (bad) throw new Error(`Line ${lines.indexOf(bad) + 1}: enter the quantity`)
      const quot = await salesApi.createQuotation({
        customerId: h.customerId, validUntil: h.validUntil || undefined, notes: h.notes || undefined,
        discountPct: h.discountPct || undefined, taxPct: h.taxPct || undefined,
        paymentTerms: h.paymentTerms, deliveryTerms: h.deliveryTerms, freightTerms: h.freightTerms, otherTerms: h.otherTerms,
      }) as { id: string; quotNo?: string }
      // Then each line in order; a line that fails is reported and the quotation stays (add it on its page)
      const failed: string[] = []
      for (const l of filled) {
        try {
          await salesApi.addQuotationItem(quot.id, quoteLinePayload(l, headerMargin, headerPacking))
        } catch (e) { failed.push(`${l.itemCode || l.itemName}: ${apiMessage(e)}`) }
      }
      return { quot, failed }
    },
    onSuccess: ({ quot, failed }) => {
      qc.invalidateQueries({ queryKey: ['quotations'] })
      toast(failed.length
        ? { title: `Quotation ${quot.quotNo ?? ''} created — ${failed.length} line(s) not added`, description: failed.join(' · '), variant: 'destructive' }
        : { title: `Quotation ${quot.quotNo ?? ''} created`, description: filled.length ? `${filled.length} line(s) priced.` : 'Add its lines on the next page.' })
      navigate(`/sales/quotations/${quot.id}`)
    },
    onError: (err: unknown) => toast({ title: 'Could not create the quotation', description: apiMessage(err), variant: 'destructive' }),
  })

  const total = filled.reduce((s, l) => s + (prices[l.key]?.total ?? 0), 0)
  const pieces = filled.reduce((s, l) => s + (Number(l.qty) || 0), 0)
  const missing = filled.reduce((s, l) => s + (prices[l.key]?.warnings.length ?? 0), 0)
  // The amount, worked out the way the quotation's page shows it (subtotal − discount + GST)
  const discountPct = Number(watch('discountPct')) || 0
  const taxPct = watch('taxPct') === '' ? DEFAULT_TAX : Number(watch('taxPct')) || 0
  const discount = round2(total * discountPct / 100)
  const tax = round2((total - discount) * taxPct / 100)
  const grand = round2(total - discount + tax)

  return (
    <FormPage
      title="New Quotation"
      description="Pick the customer, then one row per part. Prices come from each part's routing as you fill them in."
      breadcrumbs={[{ label: 'Sales' }, { label: 'Quotations', href: '/sales/quotations' }, { label: 'New' }]}
      backTo="/sales/quotations"
      onSubmit={handleSubmit((h) => create.mutate(h))}
      saving={create.isPending}
      submitLabel="Create Quotation"
      actionsAt="top"
      card={false}
    >
      <div className="space-y-5">
        {/* ── Header: who it is for, how long it holds, the pricing every line takes — and the amount ── */}
        <div className="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <FormSection label="Quotation details">
          <FormSectionPart className="lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <FormField label="Customer" required error={errors.customerId?.message}>
              <Controller
                name="customerId"
                control={control}
                rules={{ required: 'Customer is required' }}
                render={({ field }) => <CustomerCombobox value={field.value} onChange={field.onChange} placeholder="Search customer..." addNew />}
              />
            </FormField>
            <FormField label="Valid until" labelAside={<InfoHint className="-my-px self-center" text={`Blank = ${settings?.quoteValidityDays ?? 30} days from today`} />}>
              <DateInput {...register('validUntil')} />
            </FormField>
            <FormField label="Margin %" labelAside={<InfoHint className="-my-px self-center" text="For every line; a line can change it" />}>
              <Input {...register('marginPct')} type="number" step="0.1" min="0" max="100" placeholder={defaultMargin} className="text-right tabular-nums" />
            </FormField>
            <FormField label="Packing %" labelAside={<InfoHint className="-my-px self-center" text="Packing & forwarding, for every line; a line can change it" />}>
              <Input {...register('packingPct')} type="number" step="0.1" min="0" max="50" placeholder={defaultPacking} className="text-right tabular-nums" />
            </FormField>
          </FormSectionPart>
          <FormSectionPart className="sm:grid-cols-1">
            <FormField label="Notes">
              <Textarea {...register('notes')} rows={1} className="min-h-9 resize-y" placeholder="Anything the customer should know about this quotation…" />
            </FormField>
          </FormSectionPart>
        </FormSection>

        <section aria-label="Amount" className="overflow-hidden rounded-lg border bg-card shadow-sm">
          <div className="border-b bg-muted/30 px-4 py-2.5">
            <p className="text-sm font-semibold">Amount</p>
            <p className="text-xs text-muted-foreground">Worked out from the lines below</p>
          </div>
          <dl className="space-y-2.5 p-4 text-sm">
            <div className="flex items-baseline justify-between gap-3"><dt className="text-muted-foreground">Subtotal</dt><dd className="tabular-nums">{formatCurrency(total)}</dd></div>
            <div className="grid grid-cols-[minmax(0,1fr)_7rem_auto] items-center gap-3">
              <dt className="text-muted-foreground">Discount</dt>
              <div className="relative">
                <Input {...register('discountPct')} type="number" step="0.1" min="0" max="100" placeholder="0" aria-label="Discount percent" className="h-9 pr-8 text-right tabular-nums" />
                <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">%</span>
              </div>
              <dd className="w-28 text-right tabular-nums text-destructive">- {formatCurrency(discount)}</dd>
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_7rem_auto] items-center gap-3">
              <dt className="text-muted-foreground">GST</dt>
              <div className="relative">
                <Input {...register('taxPct')} type="number" step="0.01" min="0" max="100" placeholder={String(DEFAULT_TAX)} aria-label="GST percent" className="h-9 pr-8 text-right tabular-nums" />
                <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">%</span>
              </div>
              <dd className="w-28 text-right tabular-nums">{formatCurrency(tax)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-3 border-t pt-2.5">
              <dt className="font-semibold">Grand total</dt>
              <dd className="text-lg font-bold tabular-nums">{formatCurrency(grand)}</dd>
            </div>
          </dl>
        </section>
        </div>

        {/* ── Lines ── */}
        <section aria-label="Lines of the quotation" className="space-y-2">
          <LinesHeader title="Parts quoted" hint="One row per part. Leave Your price blank to use the calculated price."
            action={<Button type="button" size="sm" variant="outline" onClick={() => setLines(ls => [...ls, blankLine()])}><Plus className="mr-1 h-3.5 w-3.5" />Add line</Button>} />

          <div className="space-y-4">
            {lines.map((l, i) => (
              <QuoteLineRow
                key={l.key}
                line={l}
                index={i}
                headerMargin={headerMargin}
                headerPacking={headerPacking}
                settings={settings}
                onChange={(patch) => setLine(l.key, patch)}
                onRemove={() => removeLine(l.key)}
                onPriced={onPriced}
              />
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-4 py-2.5 text-sm shadow-sm">
            <p>
              <span className="font-semibold">Total</span>
              <span className="ml-2 text-xs text-muted-foreground">{filled.length} line{filled.length === 1 ? '' : 's'}, {pieces.toLocaleString('en-IN')} pcs, before discount and tax</span>
              {missing > 0 && (
                <span className="ml-3 inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden />{missing} cost input{missing === 1 ? '' : 's'} missing
                </span>
              )}
            </p>
            <p className="text-base font-semibold tabular-nums">{formatCurrency(total)}</p>
          </div>
        </section>

        {/* ── Terms printed on the customer's quotation (from Quote settings; change them for this one) ── */}
        <FormSection label="Terms and conditions"
          strip={
            <div className="flex items-center justify-between gap-3">
              <p className="flex min-w-0 items-center gap-2 text-sm">
                <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="font-medium">Terms & conditions</span>
                <span className="text-xs text-muted-foreground">Printed on the customer's quotation. Filled from Quote settings.</span>
              </p>
              <SectionToggle open={termsOpen} onToggle={() => setTermsOpen(o => !o)} controls="new-quotation-terms" />
            </div>
          }>
          {termsOpen && (
            <div id="new-quotation-terms">
              <FormSectionPart>
                <FormField label="Payment"><Textarea {...register('paymentTerms')} rows={2} /></FormField>
                <FormField label="Delivery"><Textarea {...register('deliveryTerms')} rows={2} /></FormField>
                <FormField label="Freight"><Textarea {...register('freightTerms')} rows={2} /></FormField>
                <FormField label="Other terms (one per line)"><Textarea {...register('otherTerms')} rows={2} /></FormField>
              </FormSectionPart>
            </div>
          )}
        </FormSection>
      </div>
    </FormPage>
  )
}
