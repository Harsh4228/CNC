// One line of a new quotation (pages/sales/QuotationForm.tsx), drawn as the same card as the line dialog on a saved
// quotation (QuotationLineDialog): where the costs come from, the part and quantity, the cost to make one piece,
// rejection and NRE, the price to the customer, and the price build-up beside them. Costs come from the part's
// routing (GET /quotations/estimate); the price is the server's own formula (POST /quotations/calculate).
import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { FormField } from '@/components/shared/FormField'
import { RejectionInput } from '@/components/sales/RejectionInput'
import { CostInput, CostWarnings, LineSection, PriceBuildUp, QUOTE_DOT, UnitInput, quotePriceParts, type QuoteCalc } from '@/components/sales/QuoteLineParts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { salesApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { cn, formatCurrency } from '@/lib/utils'
import type { CostingSettings, ItemCostEstimate } from '@/types'

const COSTS = ['materialCost', 'machineCost', 'toolingCost', 'outsourcingCost'] as const
type CostKey = typeof COSTS[number]

export interface QuoteLine {
  key: string
  itemId: string
  itemName: string
  itemCode: string
  qty: string
  lotSize: string
  /** true = material, machining, tooling and outsourced from the part's routing; false = typed in */
  autoCost: boolean
  materialCost: string
  machineCost: string
  toolingCost: string
  outsourcingCost: string
  otherCost: string
  /** '' = item history / shop default */
  scrapPct: string
  nreCost: string
  /** '' = the header's value */
  marginPct: string
  packingPct: string
  /** '' = from the weight (₹/kg in Quote settings) or ex-works */
  freightCost: string
  /** '' = the calculated price */
  unitPrice: string
}

export const blankQuoteLine = (key: string): QuoteLine => ({
  key, itemId: '', itemName: '', itemCode: '', qty: '1', lotSize: '', autoCost: true,
  materialCost: '', machineCost: '', toolingCost: '', outsourcingCost: '', otherCost: '', scrapPct: '', nreCost: '',
  marginPct: '', packingPct: '', freightCost: '', unitPrice: '',
})

/** The body that adds this line to a saved quotation (POST /quotations/:id/items) */
export const quoteLinePayload = (l: QuoteLine, margin: string, packing: string) => ({
  itemId: l.itemId, qty: l.qty, lotSize: l.lotSize || undefined, autoCost: l.autoCost,
  ...(l.autoCost ? {} : Object.fromEntries(COSTS.map(k => [k, l[k] || '0']))),
  otherCost: l.otherCost || undefined, scrapPct: l.scrapPct || undefined, nreCost: l.nreCost || undefined,
  marginPct: l.marginPct || margin, packingPct: l.packingPct || packing, freightCost: l.freightCost || undefined,
  unitPrice: l.unitPrice || undefined,
  // Shop cost is in the machine hour rates: no separate overhead on a new line
  overheadPct: '0', overheadCost: '0',
})

/** What a line is worth, handed back for the totals */
export interface QuoteLinePrice { unit: number | undefined; total: number; warnings: string[] }

interface Calc extends QuoteCalc { baseCost: number; unitPrice: number; totalPrice: number }

export function QuoteLineRow({ line, index, headerMargin, headerPacking, settings, onChange, onRemove, onPriced }: {
  line: QuoteLine
  index: number
  /** The header's margin / packing (a line's own blank value takes these) */
  headerMargin: string
  headerPacking: string
  settings: CostingSettings | undefined
  onChange: (patch: Partial<QuoteLine>) => void
  onRemove: () => void
  onPriced: (key: string, price: QuoteLinePrice) => void
}) {
  const qty = Number(line.qty) || 0
  const lot = line.lotSize ? Number(line.lotSize) : undefined
  const marginPct = line.marginPct || headerMargin
  const packingPct = line.packingPct || headerPacking

  const { data: est, isFetching: costing, error: estError } = useQuery<ItemCostEstimate>({
    queryKey: ['quote-estimate', line.itemId, line.qty, line.lotSize],
    queryFn: () => salesApi.estimateItem({ itemId: line.itemId, qty: qty || 1, lotSize: lot }),
    enabled: !!line.itemId && qty > 0 && line.autoCost,
    retry: false,
    staleTime: 30_000,
    // Keep the last costing of this part on screen while a new qty is costed (no flashing)
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === line.itemId ? prev : undefined),
  })
  const fromRouting = line.itemId && line.autoCost && est ? est : null
  // A routing cost where the routing gives one, else what was typed in
  const routed = (k: CostKey) => (fromRouting ? Number(fromRouting[k]) || 0 : undefined)
  const cost = (k: CostKey) => routed(k) ?? (Number(line[k]) || 0)
  const handling = fromRouting?.handlingCost ?? 0
  const weightKg = est?.breakdown?.weightKg ?? null
  const autoFreight = settings?.freightPerKg && weightKg ? Math.round(settings.freightPerKg * weightKg * 100) / 100 : undefined

  const ready = !!line.itemId && (!line.autoCost || !!est)
  const input = ready ? {
    qty: qty || 1, materialCost: cost('materialCost'), machineCost: cost('machineCost'), toolingCost: cost('toolingCost'),
    outsourcingCost: cost('outsourcingCost'), handlingCost: handling, otherCost: line.otherCost || 0,
    scrapPct: line.scrapPct !== '' ? line.scrapPct : fromRouting?.scrapPct, nreCost: line.nreCost || 0,
    overheadPct: 0, overheadCost: 0, marginPct, packingPct,
    freightCost: line.freightCost !== '' ? line.freightCost : autoFreight,
  } : null
  const { data: calc } = useQuery<Calc>({
    queryKey: ['quotation-calc', input],
    queryFn: () => salesApi.calculateQuotationItem(input),
    enabled: !!input,
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  })

  const p = ready && calc ? calc : null
  const own = line.unitPrice !== ''
  const unit = own ? Number(line.unitPrice) : p ? p.unitPrice : undefined
  const total = unit === undefined ? undefined : own ? unit * qty : p?.totalPrice
  const warnings = (fromRouting && fromRouting.breakdown?.warnings) || []

  // Hand the line's worth to the page (only when it changes)
  useEffect(() => { onPriced(line.key, { unit, total: total ?? 0, warnings }) },
    [line.key, unit, total, warnings.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const parts = quotePriceParts({
    material: cost('materialCost'), machining: cost('machineCost'), tooling: cost('toolingCost'), outsourced: cost('outsourcingCost'),
    handling, other: Number(line.otherCost) || 0,
  }, p ?? undefined, marginPct)

  // A cost per piece: locked to the routing while the line is costed from it, else typed in
  const costInput = (k: CostKey, label: string, dot: string) => (
    <CostInput id={`${line.key}-${k}`} label={label} dot={dot} locked={line.autoCost} fromRouting={routed(k)}
      value={line[k]} onChange={(e) => onChange({ [k]: e.target.value } as Partial<QuoteLine>)} />
  )

  return (
    <section aria-label={`Line ${index + 1}`} className="overflow-hidden rounded-lg border border-primary/40 bg-card shadow-sm ring-1 ring-primary/10">
      <header className="flex items-start justify-between gap-3 border-b bg-primary/[0.04] px-4 py-2.5">
        <h3 className="text-sm font-semibold">Line {index + 1}</h3>
        <Button type="button" variant="ghost" size="icon" className="-mr-2 h-8 w-8 text-muted-foreground hover:text-destructive" onClick={onRemove}
          aria-label={`Remove line ${index + 1}`} title="Remove line">
          <Trash2 className="h-4 w-4" />
        </Button>
      </header>

      {/* Where the costs come from, and what the routing said */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/20 px-4 py-2.5 text-sm">
        <div className="min-w-0">
          {!line.autoCost ? <p className="text-muted-foreground">Costs are typed in per piece.</p>
            : !line.itemId ? <p className="text-muted-foreground">Pick a part — its costs fill in from the routing and BOM.</p>
              : costing && !est ? <p className="text-muted-foreground">Costing from routing…</p>
                : estError ? <p className="text-destructive">{apiMessage(estError) ?? 'Cannot cost this part'}</p>
                  : fromRouting ? (
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-medium">{fromRouting.routingId ? 'Priced from the routing' : 'This part has no routing'}</span>
                      {fromRouting.drawingNo && <span className="text-xs text-muted-foreground">Drawing {fromRouting.drawingNo}, rev {fromRouting.drawingRevision}</span>}
                      {fromRouting.isEstimate && <Badge variant="warning" className="text-2xs">Estimate — routing not approved</Badge>}
                      {handling > 0 && <span className="text-xs text-muted-foreground">Handling {formatCurrency(handling)}/pc is added (the customer supplies the material)</span>}
                    </p>
                  ) : null}
        </div>
        <div className="inline-flex rounded-md border bg-background p-0.5" role="group" aria-label={`Where the costs of line ${index + 1} come from`}>
          {([[true, 'From routing'], [false, 'Type in']] as const).map(([v, label]) => (
            <button key={label} type="button" aria-pressed={line.autoCost === v}
              onClick={() => onChange(v ? { autoCost: true } : {
                autoCost: false,
                // Start the typed costs from what the routing said
                ...(est ? Object.fromEntries(COSTS.map(k => [k, String(Number(est[k]) || 0)])) : {}),
              })}
              className={cn('rounded px-2.5 py-1 text-xs font-medium', line.autoCost === v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <CostWarnings warnings={warnings} />

      <div className="grid lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 divide-y">
          {/* What is being quoted */}
          <LineSection className="md:grid-cols-[minmax(0,1fr)_8rem_8rem]">
            <FormField label="Part / item" required className="col-span-2 md:col-span-1">
              <ItemCombobox addNew value={line.itemId} placeholder="Search part..."
                onChange={(id, row) => {
                  const r = row as { name?: string; code?: string } | undefined
                  onChange({ itemId: id, itemName: r?.name ?? '', itemCode: r?.code ?? '', unitPrice: '' })
                }} />
            </FormField>
            <FormField label="Quantity" required>
              <UnitInput unit="pcs"><Input type="number" min={1} step={1} value={line.qty} onChange={(e) => onChange({ qty: e.target.value })}
                aria-label={`Quantity of line ${index + 1}`} className="pr-10 text-right tabular-nums" /></UnitInput>
            </FormField>
            <FormField label="Lot size" hint="Pcs per setup">
              <UnitInput unit="pcs"><Input type="number" min={1} step={1} value={line.lotSize} placeholder={line.qty || '1'} onChange={(e) => onChange({ lotSize: e.target.value })}
                aria-label={`Lot size of line ${index + 1}`} className="pr-10 text-right tabular-nums" /></UnitInput>
            </FormField>
          </LineSection>

          {/* Cost to make one piece */}
          <LineSection title="Cost to make one piece"
            hint={line.autoCost && line.itemId ? 'Read from the routing and BOM — change qty or lot size and they follow.' : undefined}
            className="sm:grid-cols-3 xl:grid-cols-6">
            {costInput('materialCost', 'Material', QUOTE_DOT.material)}
            {costInput('machineCost', 'Machining', QUOTE_DOT.machining)}
            {costInput('toolingCost', 'Tooling', QUOTE_DOT.tooling)}
            {costInput('outsourcingCost', 'Outsourced', QUOTE_DOT.outsourced)}
            {handling > 0 && <CostInput id={`${line.key}-handling`} label="Handling" dot={QUOTE_DOT.other} locked fromRouting={handling} />}
            <CostInput id={`${line.key}-otherCost`} label="Other" dot={QUOTE_DOT.other} value={line.otherCost}
              onChange={(e) => onChange({ otherCost: e.target.value })} />
          </LineSection>

          {/* Losses and one-time cost */}
          <LineSection title="Losses and one-time cost" className="sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <FormField label="Rejection" hint="Empty = item history / shop default">
              <RejectionInput value={line.scrapPct} onChange={(v) => onChange({ scrapPct: v })}
                placeholderPct={fromRouting ? fromRouting.scrapPct : settings?.defaultScrapPercent ?? 0} />
            </FormField>
            <FormField label="NRE (one-time)" hint={`Fixture, CAM… spread over ${qty.toLocaleString('en-IN')} pcs`}>
              <UnitInput unit="₹"><Input type="number" step="0.01" min="0" value={line.nreCost} placeholder="0" onChange={(e) => onChange({ nreCost: e.target.value })}
                aria-label={`NRE of line ${index + 1}`} className="pr-8 text-right tabular-nums" /></UnitInput>
            </FormField>
          </LineSection>

          {/* What the customer pays on top */}
          <LineSection title="Price to the customer" className="sm:grid-cols-4">
            <FormField label="Margin">
              <UnitInput unit="%"><Input type="number" step="0.1" min="0" max="100" value={line.marginPct} placeholder={headerMargin}
                onChange={(e) => onChange({ marginPct: e.target.value })} aria-label={`Margin percent of line ${index + 1}`} className="pr-8 text-right tabular-nums" /></UnitInput>
            </FormField>
            <FormField label="Packing & fwd.">
              <UnitInput unit="%"><Input type="number" step="0.1" min="0" max="50" value={line.packingPct} placeholder={headerPacking}
                onChange={(e) => onChange({ packingPct: e.target.value })} aria-label={`Packing percent of line ${index + 1}`} className="pr-8 text-right tabular-nums" /></UnitInput>
            </FormField>
            <FormField label="Freight" hint={autoFreight !== undefined ? `Empty = ${settings?.freightPerKg}/kg × ${weightKg} kg` : 'Empty = ex-works'}>
              <UnitInput unit="₹/pc"><Input type="number" step="0.01" min="0" value={line.freightCost}
                placeholder={autoFreight !== undefined ? String(autoFreight) : '0'} onChange={(e) => onChange({ freightCost: e.target.value })}
                aria-label={`Freight of line ${index + 1}`} className="pr-12 text-right tabular-nums" /></UnitInput>
            </FormField>
            <FormField label="Your price" hint="Empty = calculated">
              <UnitInput unit="₹/pc"><Input type="number" step="0.01" min="0" value={line.unitPrice} placeholder={p ? String(p.unitPrice) : 'Auto'}
                onChange={(e) => onChange({ unitPrice: e.target.value })} aria-label={`Your price per piece, line ${index + 1}`}
                className={cn('pr-12 text-right tabular-nums', own && 'border-amber-400 bg-amber-50/60 dark:bg-amber-950/30')} /></UnitInput>
            </FormField>
          </LineSection>
        </div>

        <div className="min-w-0 border-t bg-muted/20 p-4 lg:border-l lg:border-t-0">
          <PriceBuildUp parts={parts} baseCost={p?.baseCost} calculated={p?.unitPrice} finalPrice={unit} overridden={own} qty={qty} lineTotal={total} />
        </div>
      </div>

      <footer className="flex items-center justify-between gap-3 border-t bg-muted/30 px-4 py-2.5 text-sm">
        <span className="text-muted-foreground">
          Line total <b className="ml-1 text-base tabular-nums text-foreground">{total === undefined ? '—' : formatCurrency(total)}</b>
        </span>
      </footer>
    </section>
  )
}
