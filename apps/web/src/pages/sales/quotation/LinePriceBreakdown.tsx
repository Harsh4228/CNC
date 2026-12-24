import { type ReactNode } from 'react'
import { rejectionText } from '@/components/sales/RejectionInput'
import { formatCurrency } from '@/lib/utils'
import type { QuotationItem } from '@/types'

/**
 * A line's price per piece, built up the same way the API prices it (sales/quotationLine.ts):
 * direct cost → + rejection → + overhead → + margin = ex-works → + packing & forwarding + freight + one-time ÷ qty.
 */
export function LinePriceBreakdown({ item }: { item: QuotationItem }) {
  const n = (v: unknown) => Number(v ?? 0) || 0
  const qty = n(item.qty) || 1
  const direct = n(item.materialCost) + n(item.machineCost) + n(item.toolingCost) + n(item.outsourcingCost) + n(item.handlingCost) + n(item.otherCost)
  const rejPct = Math.min(n(item.scrapPct), 50)
  const rejection = direct * (rejPct / (100 - rejPct))
  const ohRupees = item.overheadCost !== null && item.overheadCost !== undefined
  const overhead = ohRupees ? n(item.overheadCost) : (direct + rejection) * (n(item.overheadPct) / 100)
  const ohInfo = item.costBreakdown?.overhead
  const cost = direct + rejection + overhead
  const margin = cost * (n(item.marginPct) / 100)
  const exWorks = cost + margin
  const packing = exWorks * (n(item.packingPct) / 100)
  const freight = n(item.freightCost)
  const nrePerPc = n(item.nreCost) / qty
  const calculated = exWorks + packing + freight + nrePerPc
  const unitPrice = n(item.unitPrice)
  const setByHand = Math.abs(unitPrice - calculated) > 0.01

  const row = (label: ReactNode, value: number, opts: { strong?: boolean; muted?: boolean; sign?: string } = {}) => (
    <div className={`flex items-baseline justify-between gap-4 py-1 ${opts.strong ? 'mt-1 border-t pt-2 font-semibold' : ''} ${opts.muted ? 'text-muted-foreground' : ''}`}>
      <span className="min-w-0">{label}</span>
      <span className="shrink-0 whitespace-nowrap tabular-nums">{opts.sign ?? ''}{formatCurrency(value)}</span>
    </div>
  )
  return (
    <div className="grid gap-3 pt-1 text-sm lg:grid-cols-2">
      <div className="rounded-md border bg-background p-3">
        <p className="mb-1 text-xs font-medium text-muted-foreground">Cost to make one piece</p>
        {row('Material', n(item.materialCost))}
        {row('Machining & hand work', n(item.machineCost))}
        {row('Tooling', n(item.toolingCost))}
        {row('Outsourced', n(item.outsourcingCost))}
        {n(item.handlingCost) > 0 && row('Handling charge (customer supplies the material)', n(item.handlingCost))}
        {n(item.otherCost) > 0 && row('Other', n(item.otherCost))}
        {row('Direct cost', direct, { strong: true })}
        {row(`Rejection allowance (${rejectionText(item.scrapPct)})`, rejection, { sign: '+ ' })}
        {/* Shop cost is in the machine rates; only older lines still carry a separate overhead */}
        {overhead > 0 && row(ohRupees
          ? `Shop overhead${ohInfo ? ` (${ohInfo.minutesPerPiece} machine min × ₹${ohInfo.perMachineHour}/hr)` : ''}`
          : `Overhead (${n(item.overheadPct)}%)`, overhead, { sign: '+ ' })}
        {row('Cost per piece', cost, { strong: true })}
      </div>
      <div className="rounded-md border bg-background p-3">
        <p className="mb-1 text-xs font-medium text-muted-foreground">Price for the customer</p>
        {row('Cost per piece', cost)}
        {row(`Margin (${n(item.marginPct)}%)`, margin, { sign: '+ ' })}
        {row('Ex-works price', exWorks, { strong: true })}
        {row(`Packing & forwarding (${n(item.packingPct)}%)`, packing, { sign: '+ ' })}
        {row('Freight', freight, { sign: '+ ' })}
        {n(item.nreCost) > 0 && row(`One-time cost ${formatCurrency(n(item.nreCost))} ÷ ${qty.toLocaleString()} pcs`, nrePerPc, { sign: '+ ' })}
        {setByHand && row('Calculated price', calculated, { strong: true, muted: true })}
        {row(setByHand ? 'Price per piece (set by hand)' : 'Price per piece', unitPrice, { strong: true })}
        {row(`Total for ${qty.toLocaleString()} pcs`, n(item.totalPrice), { muted: true })}
      </div>
    </div>
  )
}
