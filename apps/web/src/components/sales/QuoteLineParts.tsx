// The parts of a quotation line that the new quotation form (QuoteLineRow) and the line dialog on a saved quotation
// (QuotationLineDialog) both draw, so the two look and work the same: unit-suffixed inputs, cost fields, the warning
// for missing routing costs, and the price build-up beside them. The amounts come from the server's own formula
// (POST /quotations/calculate); the colour of each part is the same wherever it appears.
import type { ComponentProps, ReactNode } from 'react'
import { AlertTriangle, Lock } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { cn, formatCurrency } from '@/lib/utils'

/** The colour of each part of a price: the dot beside a cost and the segment of the bar */
export const QUOTE_DOT = {
  material: 'bg-sky-600',
  machining: 'bg-sky-400',
  tooling: 'bg-cyan-300',
  outsourced: 'bg-indigo-400',
  other: 'bg-indigo-200',
  rejection: 'bg-amber-400',
  margin: 'bg-emerald-500',
  charges: 'bg-slate-400',
} as const

/** The amounts of a line's price the server works out, per piece (POST /quotations/calculate) */
export interface QuoteCalc {
  baseCost?: number
  scrapAmount?: number
  overheadAmount?: number
  marginAmount?: number
  packingAmount?: number
  freightCost?: number
  nrePerPiece?: number
  unitPrice?: number
}

export interface PricePart { key: string; label: string; value: number; color: string }

/** The cost to make one piece, in the parts the price is shown with (handling and other share one part) */
export interface QuoteCostValues { material: number; machining: number; tooling: number; outsourced: number; handling: number; other: number }

/** The eight parts of a line's price, in the order they are added up */
export function quotePriceParts(c: QuoteCostValues, calc: QuoteCalc | undefined, marginPct: string): PricePart[] {
  return [
    { key: 'mat', label: 'Material', value: c.material, color: QUOTE_DOT.material },
    { key: 'mach', label: 'Machining', value: c.machining, color: QUOTE_DOT.machining },
    { key: 'tool', label: 'Tooling', value: c.tooling, color: QUOTE_DOT.tooling },
    { key: 'out', label: 'Outsourced', value: c.outsourced, color: QUOTE_DOT.outsourced },
    { key: 'oth', label: c.handling > 0 ? 'Handling & other' : 'Other', value: c.handling + c.other, color: QUOTE_DOT.other },
    { key: 'rej', label: Number(calc?.overheadAmount) > 0 ? 'Rejection & overhead' : 'Rejection', value: Number(calc?.scrapAmount ?? 0) + Number(calc?.overheadAmount ?? 0), color: QUOTE_DOT.rejection },
    { key: 'mar', label: `Margin ${marginPct || 0}%`, value: Number(calc?.marginAmount ?? 0), color: QUOTE_DOT.margin },
    { key: 'chg', label: 'Packing, freight, NRE', value: Number(calc?.packingAmount ?? 0) + Number(calc?.freightCost ?? 0) + Number(calc?.nrePerPiece ?? 0), color: QUOTE_DOT.charges },
  ]
}

export const moneyOrDash = (v: number | undefined) => (v === undefined ? '—' : formatCurrency(v))

/** An input with its unit shown inside, at the right */
export function UnitInput({ unit, children }: { unit: string; children: ReactNode }) {
  return (
    <div className="relative">
      {children}
      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">{unit}</span>
    </div>
  )
}

/** One part of a line card: a small grey caption (optional), a hint, then the fields in a grid */
export function LineSection({ title, hint, className, children }: { title?: string; hint?: string; className?: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0 p-4">
      {title && <legend className="float-left mb-3 w-full text-xs font-medium text-muted-foreground">{title}</legend>}
      {hint && <p className="clear-both -mt-2 mb-3 text-xs text-muted-foreground">{hint}</p>}
      <div className={cn('clear-both grid grid-cols-2 gap-x-4 gap-y-3', className)}>{children}</div>
    </fieldset>
  )
}

/**
 * One cost per piece: typed in, or read from the routing. A routing cost is shown locked (read-only) with the value
 * from the routing (`fromRouting`), so it never looks editable.
 */
export function CostInput({ label, dot, locked, fromRouting, id, ...field }: {
  label: string
  dot: string
  locked?: boolean
  /** The cost the routing gives; shown while the field is locked */
  fromRouting?: number
  id?: string
} & ComponentProps<'input'>) {
  const inputId = id ?? `cost-${field.name}`
  return (
    <div className="min-w-0 space-y-1">
      <label htmlFor={inputId} className="flex items-center gap-1.5 text-sm font-medium">
        <span className={cn('h-2 w-2 shrink-0 rounded-full', dot)} aria-hidden />{label}
        {locked && <Lock className="h-3 w-3 text-muted-foreground" aria-label="from the routing" />}
      </label>
      <UnitInput unit="₹/pc">
        <Input id={inputId} {...field} type="number" step="0.01" min="0" placeholder="0" disabled={locked} readOnly={locked}
          {...(locked && fromRouting !== undefined ? { value: String(fromRouting) } : {})}
          className="pr-12 text-right tabular-nums disabled:opacity-100 disabled:bg-muted/50" />
      </UnitInput>
    </div>
  )
}

/** Cost inputs the routing lacks: the price is too low until they are filled in */
export function CostWarnings({ warnings }: { warnings: string[] }) {
  if (warnings.length === 0) return null
  const n = warnings.length
  return (
    <details className="group border-b border-amber-200 bg-amber-50/70 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2 [&::-webkit-details-marker]:hidden">
        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1"><b>{n} cost input{n === 1 ? '' : 's'} missing</b> — this price is too low until they are filled in</span>
        <span className="shrink-0 text-xs font-medium underline-offset-2 group-open:hidden hover:underline">Show</span>
        <span className="hidden shrink-0 text-xs font-medium underline-offset-2 group-open:inline hover:underline">Hide</span>
      </summary>
      <ul className="space-y-1 px-4 pb-2.5 pl-10 text-xs">
        {warnings.map((w, i) => <li key={i} className="list-disc">{w}</li>)}
      </ul>
    </details>
  )
}

/** The price of one line, built up: the bar, the parts, and the price per piece (the card's right-hand column) */
export function PriceBuildUp({ parts, baseCost, calculated, finalPrice, overridden, qty, lineTotal, className }: {
  parts: PricePart[]
  baseCost?: number
  /** The calculated price per piece (what the price would be without the user's own) */
  calculated?: number
  /** The price per piece in use: the user's own when overridden, else the calculated one */
  finalPrice?: number
  overridden: boolean
  qty: number
  lineTotal?: number
  className?: string
}) {
  const barTotal = parts.reduce((s, p) => s + p.value, 0)
  return (
    <div className={cn('overflow-hidden rounded-lg border bg-background', className)}>
      <div className="border-b px-4 pb-3 pt-3.5">
        <p className="text-xs text-muted-foreground">{overridden ? 'Your price per piece' : 'Price per piece'}</p>
        <p className="mt-0.5 text-3xl font-semibold tabular-nums tracking-tight">{moneyOrDash(finalPrice)}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          × {qty.toLocaleString('en-IN')} pcs = <span className="font-semibold tabular-nums text-foreground">{moneyOrDash(lineTotal)}</span>
        </p>
        {overridden && calculated !== undefined && finalPrice !== undefined && (
          <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">Calculated {formatCurrency(calculated)} — {finalPrice < calculated ? 'you are below it' : 'you are above it'}</p>
        )}
        {/* What the price is made of */}
        <div className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-muted" role="img" aria-label="What the price is made of">
          {barTotal > 0 && parts.filter(p => p.value > 0).map(p => (
            <span key={p.key} className={cn('h-full', p.color)} style={{ width: `${(p.value / barTotal) * 100}%` }} title={`${p.label}: ${formatCurrency(p.value)}`} />
          ))}
        </div>
      </div>
      <dl className="px-4 py-2.5 text-sm">
        {parts.slice(0, 5).map(p => <PricePartLine key={p.key} dot={p.color} label={p.label} value={p.value} />)}
        <PriceStep label="Cost to make" value={baseCost} />
        <PricePartLine dot={parts[5].color} label={parts[5].label} value={parts[5].value} plus />
        <PricePartLine dot={parts[6].color} label={parts[6].label} value={parts[6].value} plus />
        <PricePartLine dot={parts[7].color} label={parts[7].label} value={parts[7].value} plus />
        <PriceStep label="Calculated price" value={calculated} strong />
      </dl>
    </div>
  )
}

/** A part of the price in the build-up */
function PricePartLine({ dot, label, value, plus }: { dot: string; label: string; value: number; plus?: boolean }) {
  return (
    <div className={cn('flex items-center justify-between gap-3 py-0.5', !value && 'text-muted-foreground')}>
      <dt className="flex min-w-0 items-center gap-2"><span className={cn('h-2 w-2 shrink-0 rounded-full', dot)} aria-hidden />{label}</dt>
      <dd className="shrink-0 tabular-nums">{plus ? '+ ' : ''}{formatCurrency(value)}</dd>
    </div>
  )
}

/** A running total in the build-up */
function PriceStep({ label, value, strong }: { label: string; value: number | undefined; strong?: boolean }) {
  return (
    <div className={cn('my-1 flex items-center justify-between gap-3 border-t pt-1.5', strong ? 'font-semibold' : 'font-medium')}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{moneyOrDash(value)}</dd>
    </div>
  )
}
