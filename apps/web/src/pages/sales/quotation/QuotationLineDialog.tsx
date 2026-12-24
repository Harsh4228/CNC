// Quotation → add / edit a line, right on the quotation (not a popup): costs from the item's routing (or typed in), rejection, overhead, margin, packing,
// freight and a live price from the server (the same formula it saves with). The card's parts are shared with the
// new quotation's lines (components/sales/QuoteLineParts), so the two look and work the same.
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { FormField } from '@/components/shared/FormField'
import { LineEntryPanel } from '@/components/shared/LineEntryPanel'
import { RejectionInput } from '@/components/sales/RejectionInput'
import { CostInput, CostWarnings, LineSection, PriceBuildUp, QUOTE_DOT, UnitInput, moneyOrDash, quotePriceParts } from '@/components/sales/QuoteLineParts'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { salesApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'
import type { CostingSettings, ItemCostEstimate, QuotationItem } from '@/types'

type ItemFormData = {
  id?: string
  itemId: string
  qty: string
  lotSize: string
  materialCost: string
  machineCost: string
  toolingCost: string
  outsourcingCost: string
  handlingCost: string
  otherCost: string
  scrapPct: string
  nreCost: string
  overheadPct: string
  /** ₹/pc; blank on a routing line = from Shop costs × machine time */
  overheadCost: string
  marginPct: string
  packingPct: string
  freightCost: string
  unitPrice: string
}

/** Costs that come from the routing when a line is costed automatically */
const ROUTING_COSTS = ['materialCost', 'machineCost', 'toolingCost', 'outsourcingCost', 'handlingCost'] as const

export function QuotationLineDialog({ quotationId, line, items, settings, onClose }: {
  quotationId: string
  /** 'new' = add a line; a line = edit it; null = closed */
  line: QuotationItem | 'new' | null
  items: QuotationItem[]
  settings: CostingSettings | undefined
  showCosts: boolean
  onClose: () => void
}) {
  const qc = useQueryClient()
  const open = line !== null
  // Shop cost is in the machine hour rates (machines that carry it): a new line has no separate overhead
  const defaultOh = '0'
  const defaultMargin = String(settings?.defaultMarginPercent ?? 20)
  // Line form: costs from the routing (auto) vs typed in; recost = re-read the routing on save
  const [autoCost, setAutoCost] = useState(true)
  const [recost, setRecost] = useState(false)
  const [editingCosted, setEditingCosted] = useState(false)

  // ── Line form ──
  const emptyLine = (): ItemFormData => ({
    itemId: '', qty: '1', lotSize: '', materialCost: '', machineCost: '', toolingCost: '', outsourcingCost: '', handlingCost: '',
    otherCost: '', scrapPct: '', nreCost: '', overheadPct: defaultOh, overheadCost: '', marginPct: defaultMargin,
    packingPct: String(settings?.packingPercent ?? 0), freightCost: '', unitPrice: '',
  })
  const { control, register, watch, handleSubmit, reset: resetItem, formState: { errors: itemErrors, dirtyFields } } = useForm<ItemFormData>({
    defaultValues: emptyLine(),
  })
  const form = watch()
  const usesRouting = editingCosted || (!form.id && autoCost)

  // Routing build-up for the picked item (new line in auto mode, or recalculating an edited one)
  const wantEstimate = open && !!form.itemId && (form.id ? recost : autoCost)
  const { data: estimate, isFetching: estimating, error: estimateError } = useQuery<ItemCostEstimate>({
    queryKey: ['quote-estimate', form.itemId, form.qty, form.lotSize],
    queryFn: () => salesApi.estimateItem({ itemId: form.itemId, qty: Number(form.qty) || 1, lotSize: form.lotSize ? Number(form.lotSize) : undefined }),
    enabled: wantEstimate,
    retry: false,
    staleTime: 30_000,
    // Keep the last costing on screen while a new qty / lot size is costed (no flashing)
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === form.itemId ? prev : undefined),
  })
  const routingValues = wantEstimate && estimate ? estimate : null
  // Shop cost reaches a piece only through machine time (machine hour rates). A line saved before that may still
  // carry a separate overhead (₹/pc or %): it is shown so it can be kept or set to 0; new lines have none.
  const editingLine = form.id ? items.find(i => i.id === form.id) : undefined
  const legacyOverhead = !!editingLine && (Number(editingLine.overheadCost ?? 0) > 0
    || (editingLine.overheadCost == null && Number(editingLine.overheadPct ?? 0) > 0))
  const overheadInRupees = editingLine?.overheadCost != null
  // Freight from the finished weight when the shop quotes freight per kg (the server applies the same default)
  const weightKg = estimate?.breakdown?.weightKg ?? null
  const autoFreight = !form.id && settings?.freightPerKg && weightKg ? Math.round(settings.freightPerKg * weightKg * 100) / 100 : undefined

  // Live price preview from the server (same formula used when the line is saved)
  const previewInput = {
    qty: form.qty,
    materialCost: routingValues ? routingValues.materialCost : form.materialCost,
    machineCost: routingValues ? routingValues.machineCost : form.machineCost,
    toolingCost: routingValues ? routingValues.toolingCost : form.toolingCost,
    outsourcingCost: routingValues ? routingValues.outsourcingCost : form.outsourcingCost,
    handlingCost: routingValues ? routingValues.handlingCost : form.handlingCost,
    otherCost: form.otherCost,
    scrapPct: form.scrapPct !== '' ? form.scrapPct : routingValues?.scrapPct,
    nreCost: form.nreCost,
    overheadPct: form.overheadPct,
    overheadCost: !legacyOverhead ? 0 : !overheadInRupees ? undefined : form.overheadCost !== '' ? form.overheadCost : undefined,
    marginPct: form.marginPct,
    packingPct: form.packingPct,
    freightCost: form.freightCost !== '' ? form.freightCost : autoFreight,
  }
  const { data: preview } = useQuery({
    queryKey: ['quotation-calc', previewInput],
    queryFn: () => salesApi.calculateQuotationItem(previewInput),
    enabled: open,
    placeholderData: (prev) => prev,
    staleTime: 60_000,
  })
  const previewUnitPrice: number | undefined = preview?.unitPrice

  // Opening the dialog: a blank line, or the stored line's values
  useEffect(() => {
    if (line === 'new') {
      resetItem(emptyLine())
      setAutoCost(true)
      setRecost(false)
      setEditingCosted(false)
      return
    }
    if (!line) return
    const item = line
    const s = (v: unknown, fallback = '') => (v === null || v === undefined ? fallback : String(v))
    resetItem({
      id: item.id,
      itemId: item.itemId,
      qty: s(item.qty),
      lotSize: s(item.lotSize),
      materialCost: s(item.materialCost, '0'),
      machineCost: s(item.machineCost, '0'),
      toolingCost: s(item.toolingCost, '0'),
      outsourcingCost: s(item.outsourcingCost, '0'),
      handlingCost: s(item.handlingCost, '0'),
      otherCost: s(item.otherCost, '0'),
      scrapPct: s(item.scrapPct, '0'),
      nreCost: s(item.nreCost, '0'),
      overheadPct: s(item.overheadPct, defaultOh),
      overheadCost: s(item.overheadCost),
      marginPct: s(item.marginPct, defaultMargin),
      packingPct: s(item.packingPct, '0'),
      freightCost: s(item.freightCost, '0'),
      // The stored price is not kept as an override: leave blank to recalculate, type to override
      unitPrice: '',
    })
    setEditingCosted(!!item.costedAt)
    setRecost(false)
  }, [line]) // eslint-disable-line react-hooks/exhaustive-deps

  const upsertItemMutation = useMutation({
    mutationFn: (data: ItemFormData) => {
      if (data.id) {
        // Send what changed; the server merges it over the stored line (qty / lot size changes re-cost a routing line)
        const changed = Object.fromEntries(
          (Object.keys(dirtyFields) as (keyof ItemFormData)[])
            .filter(k => !(editingCosted && (ROUTING_COSTS as readonly string[]).includes(k)))
            .map(k => [k, data[k]]),
        )
        return salesApi.updateQuotationItem(quotationId, data.id, { ...changed, qty: data.qty, unitPrice: data.unitPrice, ...(recost && { recost: true }) })
      }
      const { id: _id, overheadCost: ohCost, ...rest } = data
      // New line: no separate overhead (0, so no % is added either)
      void ohCost
      const line = { ...rest, overheadPct: '0', overheadCost: '0' }
      const payload = autoCost
        ? { ...line, materialCost: undefined, machineCost: undefined, toolingCost: undefined, outsourcingCost: undefined, handlingCost: undefined, autoCost: true }
        : { ...line, autoCost: false }
      return salesApi.addQuotationItem(quotationId, payload)
    },
    onSuccess: (res: { warnings?: string[] } | undefined) => {
      qc.invalidateQueries({ queryKey: ['quotation', quotationId] })
      onClose()
      const warnings: string[] = res?.warnings ?? []
      toast({ title: 'Line item saved', description: warnings.length ? warnings.join(' · ') : undefined })
    },
    onError: (err) => toast({ title: 'Error', description: apiMessage(err), variant: 'destructive' }),
  })

  if (!open) return null
  const rejectionPlaceholder = routingValues ? routingValues.scrapPct : settings?.defaultScrapPercent ?? 0
  const qtyNum = Number(form.qty) || 0
  const overridden = form.unitPrice !== ''
  const finalPrice = overridden ? Number(form.unitPrice) : previewUnitPrice
  const lineTotal = finalPrice === undefined ? undefined : overridden ? finalPrice * qtyNum : preview?.totalPrice

  // A cost per piece: from the routing (locked) or typed in
  const locked = (fromRouting?: number) => usesRouting && fromRouting !== undefined
  const costOf = (name: keyof ItemFormData, fromRouting?: number) => (locked(fromRouting) && routingValues ? Number(fromRouting) : Number(form[name] || 0))
  const r = {
    materialCost: routingValues?.materialCost ?? (usesRouting ? Number(form.materialCost) : undefined),
    machineCost: routingValues?.machineCost ?? (usesRouting ? Number(form.machineCost) : undefined),
    toolingCost: routingValues?.toolingCost ?? (usesRouting ? Number(form.toolingCost) : undefined),
    outsourcingCost: routingValues?.outsourcingCost ?? (usesRouting ? Number(form.outsourcingCost) : undefined),
    handlingCost: routingValues?.handlingCost ?? (usesRouting ? Number(form.handlingCost) : undefined),
  }
  const showHandling = Number(routingValues?.handlingCost ?? form.handlingCost) > 0

  // What the price is made of, for the bar and the list beside it
  const parts = quotePriceParts({
    material: costOf('materialCost', r.materialCost), machining: costOf('machineCost', r.machineCost),
    tooling: costOf('toolingCost', r.toolingCost), outsourced: costOf('outsourcingCost', r.outsourcingCost),
    handling: showHandling ? costOf('handlingCost', r.handlingCost) : 0, other: Number(form.otherCost || 0),
  }, preview, form.marginPct)

  const summary = (
    <PriceBuildUp className="lg:sticky lg:top-36" parts={parts} baseCost={preview?.baseCost} calculated={previewUnitPrice}
      finalPrice={finalPrice} overridden={overridden} qty={qtyNum} lineTotal={lineTotal} />
  )

  return (
    <LineEntryPanel
      title={form.id ? `Edit line — ${editingLine?.item?.code ?? ''}` : `Add line ${items.length + 1}`}
      hint="Pick the part and quantity; the price on the right follows every change."
      onCancel={onClose}
      onSave={handleSubmit((d) => upsertItemMutation.mutate(d))}
      saving={upsertItemMutation.isPending}
      saveDisabled={wantEstimate && !!estimateError}
      saveLabel={form.id ? 'Save line' : 'Add line'}
      footerAside={<span className="text-muted-foreground">Line total <b className="ml-1 text-base tabular-nums text-foreground">{moneyOrDash(lineTotal)}</b></span>}
      aside={summary}
      flush
    >
      <section aria-label="Line details">
      {/* Where the costs come from, and what the routing said */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/20 px-4 py-2.5 text-sm">
        <div className="min-w-0">
          {!wantEstimate && <p className="text-muted-foreground">{usesRouting ? 'Pick a part — its costs fill in from the routing and BOM.' : 'Costs are typed in per piece.'}</p>}
          {wantEstimate && estimating && !estimate && <p className="text-muted-foreground">Costing from routing…</p>}
          {wantEstimate && estimateError && <p className="text-destructive">{apiMessage(estimateError) ?? 'Cannot cost this item'}</p>}
          {wantEstimate && estimate && !estimateError && (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-medium">{estimate.routingId ? 'Priced from the routing' : 'This item has no routing'}</span>
              {estimate.drawingNo && <span className="text-xs text-muted-foreground">Drawing {estimate.drawingNo}, rev {estimate.drawingRevision}</span>}
              {estimate.isEstimate && <Badge variant="warning" className="text-2xs">Estimate — routing not approved</Badge>}
            </p>
          )}
        </div>
        {!form.id ? (
          <div className="inline-flex rounded-md border bg-background p-0.5" role="group" aria-label="Where the costs come from">
            {([[true, 'From routing'], [false, 'Type in']] as const).map(([v, label]) => (
              <button key={label} type="button" aria-pressed={autoCost === v} onClick={() => setAutoCost(v)}
                className={cn('rounded px-2.5 py-1 text-xs font-medium', autoCost === v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}>
                {label}
              </button>
            ))}
          </div>
        ) : editingCosted ? (
          <label className="flex items-center gap-2 text-xs">
            <Checkbox checked={recost} onCheckedChange={v => setRecost(!!v)} />Recalculate from routing
          </label>
        ) : null}
      </div>
      {wantEstimate && !estimateError && <CostWarnings warnings={estimate?.breakdown?.warnings ?? []} />}
      <div className="divide-y">
      {/* What is being quoted */}
      <LineSection className="md:grid-cols-[minmax(0,1fr)_8rem_8rem]">
        <FormField label="Part / item" required error={itemErrors.itemId?.message} className="col-span-2 md:col-span-1">
          <Controller
            name="itemId"
            control={control}
            rules={{ required: 'Item is required' }}
            render={({ field }) => (
              <ItemCombobox value={field.value} onChange={field.onChange} placeholder="Search part..." addNew />
            )}
          />
        </FormField>
        <FormField label="Quantity" required error={itemErrors.qty?.message}>
          <UnitInput unit="pcs"><Input {...register('qty', { required: 'Qty required' })} type="number" min="1" className="pr-10 text-right tabular-nums" /></UnitInput>
        </FormField>
        <FormField label="Lot size" hint="Pcs per setup">
          <UnitInput unit="pcs"><Input {...register('lotSize')} type="number" min="1" className="pr-10 text-right tabular-nums" placeholder={form.qty || '1'} /></UnitInput>
        </FormField>
      </LineSection>

      {/* 1 · cost to make one piece */}
      <LineSection
        title="Cost to make one piece"
        hint={usesRouting && form.itemId ? 'Read from the routing and BOM — change qty or lot size and they follow.' : undefined}
        className="sm:grid-cols-3 xl:grid-cols-6"
      >
        <CostInput label="Material" dot={QUOTE_DOT.material} locked={locked(r.materialCost)} fromRouting={routingValues ? r.materialCost : undefined} {...register('materialCost')} />
        <CostInput label="Machining" dot={QUOTE_DOT.machining} locked={locked(r.machineCost)} fromRouting={routingValues ? r.machineCost : undefined} {...register('machineCost')} />
        <CostInput label="Tooling" dot={QUOTE_DOT.tooling} locked={locked(r.toolingCost)} fromRouting={routingValues ? r.toolingCost : undefined} {...register('toolingCost')} />
        <CostInput label="Outsourced" dot={QUOTE_DOT.outsourced} locked={locked(r.outsourcingCost)} fromRouting={routingValues ? r.outsourcingCost : undefined} {...register('outsourcingCost')} />
        {showHandling && <CostInput label="Handling" dot={QUOTE_DOT.other} locked={locked(r.handlingCost)} fromRouting={routingValues ? r.handlingCost : undefined} {...register('handlingCost')} />}
        <CostInput label="Other" dot={QUOTE_DOT.other} {...register('otherCost')} />
      </LineSection>

      {/* 2 · losses and one-time cost */}
      <LineSection title="Losses and one-time cost" className="sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <FormField label="Rejection" hint="Empty = item history / shop default">
          <Controller name="scrapPct" control={control} render={({ field }) => (
            <RejectionInput value={field.value ?? ''} onChange={field.onChange} placeholderPct={rejectionPlaceholder} />
          )} />
        </FormField>
        <FormField label="NRE (one-time)" hint={`Fixture, CAM… spread over ${qtyNum.toLocaleString('en-IN')} pcs`}>
          <UnitInput unit="₹"><Input {...register('nreCost')} type="number" step="0.01" min="0" placeholder="0" className="pr-8 text-right tabular-nums" /></UnitInput>
        </FormField>
        {legacyOverhead && (
          <FormField label={overheadInRupees ? 'Overhead' : 'Overhead %'} hint="Older line — shop cost is now in the machine rates; set 0 to drop it">
            {overheadInRupees
              ? <UnitInput unit="₹/pc"><Input {...register('overheadCost')} type="number" step="0.01" min="0" placeholder="0" className="pr-12 text-right tabular-nums" /></UnitInput>
              : <UnitInput unit="%"><Input {...register('overheadPct')} type="number" step="0.1" min="0" max="100" placeholder="0" className="pr-8 text-right tabular-nums" /></UnitInput>}
          </FormField>
        )}
      </LineSection>

      {/* 3 · what the customer pays on top */}
      <LineSection title="Price to the customer" className="sm:grid-cols-4">
        <FormField label="Margin">
          <UnitInput unit="%"><Input {...register('marginPct')} type="number" step="0.1" min="0" max="100" placeholder={defaultMargin} className="pr-8 text-right tabular-nums" /></UnitInput>
        </FormField>
        <FormField label="Packing & fwd.">
          <UnitInput unit="%"><Input {...register('packingPct')} type="number" step="0.1" min="0" max="50" placeholder={String(settings?.packingPercent ?? 0)} className="pr-8 text-right tabular-nums" /></UnitInput>
        </FormField>
        <FormField label="Freight" hint={autoFreight !== undefined ? `Empty = ${settings?.freightPerKg}/kg × ${weightKg} kg` : 'Empty = ex-works'}>
          <UnitInput unit="₹/pc"><Input {...register('freightCost')} type="number" step="0.01" min="0" placeholder={autoFreight !== undefined ? String(autoFreight) : '0'} className="pr-12 text-right tabular-nums" /></UnitInput>
        </FormField>
        <FormField label="Your price" hint="Empty = calculated">
          <UnitInput unit="₹/pc">
            <Input {...register('unitPrice')} type="number" step="0.01" min="0" placeholder={previewUnitPrice !== undefined ? String(previewUnitPrice) : 'Auto'}
              className={cn('pr-12 text-right tabular-nums', overridden && 'border-amber-400 bg-amber-50/60 dark:bg-amber-950/30')} />
          </UnitInput>
        </FormField>
      </LineSection>
      </div>
      </section>
    </LineEntryPanel>
  )
}
