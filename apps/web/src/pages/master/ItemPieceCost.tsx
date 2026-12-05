import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { AlertTriangle, Calculator, Info } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import { CostBreakdownView } from '@/components/sales/CostBreakdownModal'
import { rejectionText } from '@/components/sales/RejectionInput'
import { ScrapPriceInline } from './ItemExtraFields'
import { salesApi } from '@/lib/api'
import { formatCurrency } from '@/lib/utils'
import type { PieceCost } from '@/types'

const money = (v: number) => formatCurrency(v)

/** Waits until typing stops before re-costing */
function useDebounced<T>(value: T, ms = 400) {
  const [v, setV] = useState(value)
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t) }, [value, ms])
  return v
}

/**
 * Item → Piece cost: what one piece costs to make from the routing (machine time × machine-type rate, hand work
 * at the labour rate, material on the input weight + BOM, tooling wear, outsourced steps, rejection) and the price a new quote
 * line would get with the shop defaults (overhead, margin, packing & forwarding, freight). Same calculation as
 * the quotation, so what you see here is what the customer is quoted.
 */
export function ItemPieceCost({ itemId, onGoToTab }: { itemId: string; onGoToTab: (tab: string) => void }) {
  const [qty, setQty] = useState('1')
  const q = useDebounced(Math.max(Number(qty) || 1, 1))
  // A drawing revision's own routing (each revision keeps its own); none picked = the current one
  const [revisionId, setRevisionId] = useState<string | undefined>()

  const { data, isFetching, error } = useQuery<PieceCost>({
    queryKey: ['item-cost', itemId, q, revisionId ?? 'current'],
    queryFn: () => salesApi.itemCost(itemId, { qty: q, revisionId }),
    placeholderData: (prev) => prev,
  })
  const revisions = data?.revisions ?? []
  const shownRevision = revisions.find((r) => r.id === data?.drawingRevisionId)

  const p = data?.price
  const b = data?.breakdown
  const gaps = b?.gaps ?? []
  const manufacturingCost = p ? p.baseCost + p.scrapAmount + p.overheadAmount : 0
  const machining = b ? b.operations.reduce((s, o) => s + o.setupCost + o.cycleCost, 0) : 0
  // Other cost typed on the steps (₹ / pc): in the direct cost, shown on its own line with what it is for
  const otherSteps = b ? b.operations.filter((o) => (o.otherCost ?? 0) > 0) : []
  const otherTotal = otherSteps.reduce((s, o) => s + (o.otherCost ?? 0), 0)

  // Margin and packing & forwarding: the shop default %, or your own — as % or as ₹ per piece (to try a price here;
  // a quotation line keeps its own)
  const [marginMode, setMarginMode] = useState<'%' | '₹'>('%')
  const [marginVal, setMarginVal] = useState<string | null>(null)
  const [packMode, setPackMode] = useState<'%' | '₹'>('%')
  const [packVal, setPackVal] = useState<string | null>(null)
  const marginInput = marginVal ?? (p ? String(marginMode === '%' ? p.marginPct : Math.round((p.exWorksPrice - manufacturingCost) * 100) / 100) : '')
  const packInput = packVal ?? (p ? String(packMode === '%' ? p.packingPct : Math.round(p.packingAmount * 100) / 100) : '')
  const marginRs = p ? (marginMode === '%' ? manufacturingCost * (Number(marginInput) || 0) / 100 : Number(marginInput) || 0) : 0
  const exWorks = manufacturingCost + marginRs
  const packRs = p ? (packMode === '%' ? exWorks * (Number(packInput) || 0) / 100 : Number(packInput) || 0) : 0
  // Tooling charges spread over the quantity (NRE), as the server priced them
  const nrePerPiece = p ? Math.max(0, p.unitPrice - p.exWorksPrice - p.packingAmount - p.freightCost) : 0
  const unitPrice = p ? exWorks + packRs + p.freightCost + nrePerPiece : 0
  const changed = marginVal !== null || packVal !== null

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2"><Calculator className="h-5 w-5" />Piece cost</CardTitle>
              <CardDescription>
                Cost of one piece from the routing, and the price a new quotation line gets.
                {data?.drawingNo && <> Drawing <span className="font-mono">{data.drawingNo}</span> rev {data.drawingRevision}.</>}
              </CardDescription>
            </div>
            <div className="flex items-end gap-3">
              <FormField label="Quantity (pcs)" className="w-32">
                <Input type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} />
              </FormField>
              
            </div>
          </div>
          {revisions.length > 1 && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted-foreground">Cost of drawing revision:</span>
              {revisions.map((r) => {
                const on = revisionId ? r.id === revisionId : r.isCurrent
                return (
                  <Button key={r.id} type="button" size="sm" variant={on ? 'default' : 'outline'} aria-pressed={on}
                    onClick={() => setRevisionId(r.isCurrent ? undefined : r.id)}>
                    Rev {r.revision}{r.isCurrent ? ' (current)' : ''}{!r.approved ? ' · draft' : ''}
                  </Button>
                )
              })}
            </div>
          )}
          {shownRevision && !shownRevision.isCurrent && (
            <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Rev {shownRevision.revision}: its own setups, times, tools and outside work. Material, weights and rates are today's.
            </p>
          )}
        </CardHeader>
        <CardContent>
          {error ? (
            <p className="flex items-center gap-2 text-sm text-destructive">
              <AlertTriangle className="h-4 w-4" />{(error as any)?.response?.data?.message ?? 'Could not cost this item'}
            </p>
          ) : !p || !b ? (
            <p className="text-sm text-muted-foreground">Calculating…</p>
          ) : (
            <div className={`space-y-4 ${isFetching ? 'opacity-60' : ''}`}>
              <div className="flex flex-wrap gap-2 text-xs">
                {b.routing
                  ? <Badge variant={b.routing.status === 'APPROVED' ? 'success' : 'warning'}>Routing {b.routing.status === 'APPROVED' ? 'approved' : 'draft — estimate'}</Badge>
                  : <Badge variant="error">No routing</Badge>}
                <Badge variant="outline">Setup time not in the cost</Badge>
                {gaps.length > 0 && <Badge variant="error">{gaps.length} missing input{gaps.length === 1 ? '' : 's'}</Badge>}
              </div>

              {/* Cost ladder: what makes up one piece, then what the customer pays */}
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="rounded-lg border p-4">
                  <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Cost to make one piece</p>
                  <Row label="Material (input weight × price)" value={p.materialCost} missing={b.material.length === 0} />
                  <Row label="Machining & hand work" value={machining} hint={`${b.operations.filter((o) => !o.isExternal).length} steps · machine rates include shop cost`} />
                  <Row label="Tooling wear" value={p.toolingCost} />
                  <Row label="Outsourced processes" value={p.outsourcingCost} />
                  {otherTotal > 0 && (
                    <Row label="Other costs (on the steps)" value={otherTotal}
                      hint={otherSteps.map((o) => `${o.operationName ?? `Step ${o.sequence}`}${o.otherCostNote ? `: ${o.otherCostNote}` : ''}`).join(' · ')} />
                  )}
                  <Row label="Direct cost" value={p.baseCost} strong />
                  <Row label={`Rejection allowance (${rejectionText(p.scrapPct)}${b.scrap.source === 'HISTORY' ? `, from ${b.scrap.pieces} pcs made` : ', shop default'})`} value={p.scrapAmount} />
                  {/* Shop costs are in the machine hour rates (machines that carry shop cost) — no separate overhead */}
                  {p.overheadAmount > 0 && <Row label="Overhead" value={p.overheadAmount} />}
                  <Row label="Cost per piece" value={manufacturingCost} strong big />
                  {b.metalScrap && (
                    <div className="mt-3 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                      <p className="font-medium">Machining scrap — your extra income (not in the price)</p>
                      <p className="mt-0.5">
                        {b.metalScrap.inputKg} kg in → {b.metalScrap.finishKg} kg finished = <b>{b.metalScrap.scrapKg} kg/pc</b> ({b.metalScrap.scrapPct}%)
                        {b.metalScrap.scrapValue !== null
                          ? <>{b.metalScrap.scrapRate !== null && <> · scrap price <b>{money(b.metalScrap.scrapRate)}</b>/kg</>} · sells for <b>{money(b.metalScrap.scrapValue)}</b>/pc, <b>{money(b.metalScrap.scrapValue * p.qty)}</b> for {p.qty} pcs</>
                          : b.metalScrap.materialId
                            ? <span className="mt-1 block"><ScrapPriceInline materialName={b.metalScrap.materialName} /></span>
                            : <> · set a scrap price on the material to see its value</>}
                      </p>
                    </div>
                  )}
                </div>
                <div className="rounded-lg border bg-muted/30 p-4">
                  <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Price for the customer (shop defaults)</p>
                  <Row label="Cost per piece" value={manufacturingCost} />
                  <EditRow label="Margin" mode={marginMode} value={marginInput} amount={marginRs}
                    onMode={(m) => { setMarginMode(m); setMarginVal(null) }} onValue={setMarginVal} />
                  <Row label="Ex-works price" value={exWorks} strong />
                  <EditRow label="Packing & forwarding" mode={packMode} value={packInput} amount={packRs}
                    onMode={(m) => { setPackMode(m); setPackVal(null) }} onValue={setPackVal} />
                  <Row label="Freight" value={p.freightCost} hint={p.freightCost ? undefined : 'ex-works'} />
                  {nrePerPiece > 0.0049 && <Row label="Tooling charges (spread)" value={nrePerPiece} />}
                  <Row label="Price per piece" value={unitPrice} strong big />
                  <Row label={`Total for ${p.qty} pcs (before GST)`} value={unitPrice * p.qty} />
                  {changed && (
                    <button type="button" className="mt-1 text-xs text-primary underline" onClick={() => { setMarginVal(null); setPackVal(null); setMarginMode('%'); setPackMode('%') }}>
                      Back to the shop defaults
                    </button>
                  )}
                  <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    Margin and packing start at the shop defaults (Sales → Quotations → Quote settings); change them here as % or ₹ per piece to try a price. Each quotation line keeps its own.
                  </p>
                </div>
              </div>

              {gaps.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {gaps.some((g) => g.includes('raw material') || g.includes('input weight') || g.includes('purchase price')) && <Button size="sm" variant="outline" onClick={() => onGoToTab('details')}>Set material &amp; weights</Button>}
                  {gaps.some((g) => g.includes('hour rate') || g.includes('machine and no fixed rate')) && (
                    <Button size="sm" variant="outline" asChild><Link to="/master/machines">Enter machine costs</Link></Button>
                  )}
                  {gaps.some((g) => g.includes('vendor rate') || g.includes('Routing has no steps') || g.includes('No routing')) && (
                    <Button size="sm" variant="outline" onClick={() => onGoToTab('routing')}>Open the routing</Button>
                  )}
                  {gaps.some((g) => g.includes('Shop costs')) && (
                    <Button size="sm" variant="outline" asChild><Link to="/finance/shop-costs">Enter shop costs</Link></Button>
                  )}
                  {gaps.some((g) => g.includes('Materials')) && (
                    <Button size="sm" variant="outline" asChild><Link to="/master/materials">Set material prices</Link></Button>
                  )}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {b && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Build-up per step</CardTitle>
            <CardDescription>Every routing step with its setup and cycle time, the rate used and its cost per piece.</CardDescription>
          </CardHeader>
          <CardContent><CostBreakdownView breakdown={b} /></CardContent>
        </Card>
      )}
    </div>
  )
}

/** A price line you can change: % of the amount above, or ₹ per piece */
function EditRow({ label, mode, value, amount, onMode, onValue }: {
  label: string; mode: '%' | '₹'; value: string; amount: number; onMode: (m: '%' | '₹') => void; onValue: (v: string) => void
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-1 text-sm">
      <span className="flex items-center gap-2 text-muted-foreground">
        {label}
        <span className="inline-flex rounded-md border bg-background p-0.5 text-xs" role="group" aria-label={`${label} as`}>
          {(['%', '₹'] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => onMode(m)}
              className={`rounded px-2 py-0.5 ${mode === m ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}>{m === '%' ? '%' : '₹ / pc'}</button>
          ))}
        </span>
        <Input type="number" min={0} step="0.01" value={value} onChange={(e) => onValue(e.target.value)} className="h-8 w-24" aria-label={`${label} ${mode === '%' ? 'percent' : 'rupees per piece'}`} />
      </span>
      <span className="tabular-nums">{money(amount)}</span>
    </div>
  )
}

function Row({ label, value, hint, strong, big, missing }: {
  label: string; value: number; hint?: string; strong?: boolean; big?: boolean; missing?: boolean
}) {
  return (
    <div className={`flex items-baseline justify-between gap-3 py-1 ${strong ? 'mt-1 border-t pt-2 font-semibold' : ''} ${big ? 'text-lg' : 'text-sm'}`}>
      <span className={strong ? '' : 'text-muted-foreground'}>
        {label}{hint && <span className="ml-1 text-xs">({hint})</span>}
        {missing && <span className="ml-1 text-xs font-medium text-destructive">missing</span>}
      </span>
      <span className="tabular-nums">{money(value)}</span>
    </div>
  )
}
