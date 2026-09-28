import { AlertTriangle } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { Badge } from '@/components/ui/badge'
import { formatCurrency, formatDate } from '@/lib/utils'
import { enumLabel } from '@/lib/machineCost'
import type { CostBreakdown } from '@/types'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  breakdown: CostBreakdown | null | undefined
  costedAt?: string | null
}

const money = (v: number | null | undefined) => (v === null || v === undefined ? '—' : formatCurrency(v))
const mins = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v} min`)

/** Per-operation cost build-up of one quotation line (frozen when the line was costed). */
export function CostBreakdownModal({ open, onOpenChange, title, breakdown, costedAt }: Props) {
  const b = breakdown
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={title} size="xl"
      description={costedAt ? `Costed on ${formatDate(costedAt)} — per piece, lot size ${b?.lotSize ?? '—'}` : undefined}>
      {!b ? (
        <p className="py-6 text-center text-sm text-muted-foreground">This line was priced manually — no routing build-up.</p>
      ) : (
        <div className="max-h-[70vh] space-y-5 overflow-y-auto pr-1 text-sm">
          {b.warnings.length > 0 && (
            <div className="space-y-1 rounded-md border border-yellow-200 bg-yellow-50 p-3 text-yellow-900">
              {b.warnings.map((w, i) => (
                <p key={i} className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{w}</p>
              ))}
            </div>
          )}

          <div className="flex flex-wrap gap-2 text-xs">
            {b.routing
              ? <Badge variant={b.routing.status === 'APPROVED' ? 'success' : 'warning'}>Routing R{b.routing.revision} · {b.routing.status === 'APPROVED' ? 'Approved' : 'Draft (estimate)'}</Badge>
              : <Badge variant="error">No routing</Badge>}
            <Badge variant="outline">Qty {b.qty}</Badge>
            <Badge variant="outline">Lot size {b.lotSize}</Badge>
            {b.weightKg !== null && <Badge variant="outline">{b.weightKg} kg</Badge>}
            <Badge variant={b.scrap.source === 'HISTORY' ? 'info' : 'outline'}>
              Scrap {b.scrap.pct}% · {b.scrap.source === 'HISTORY' ? `from ${b.scrap.pieces} pcs made` : 'shop default'}
            </Badge>
          </div>

          <section>
            <h4 className="mb-2 font-semibold">Material</h4>
            {b.material.length === 0 ? <p className="text-muted-foreground">No BOM</p> : (
              <table className="w-full">
                <thead><tr className="border-b text-xs text-muted-foreground">
                  <th className="pb-1 text-left font-medium">Material</th>
                  <th className="pb-1 text-right font-medium">Qty / pc</th>
                  <th className="pb-1 text-right font-medium">Unit cost</th>
                  <th className="pb-1 text-right font-medium">Cost / pc</th>
                </tr></thead>
                <tbody className="divide-y">
                  {b.material.map(m => (
                    <tr key={m.materialId}>
                      <td className="py-1">{m.name} <span className="text-xs text-muted-foreground">{m.code}</span></td>
                      <td className="py-1 text-right">{m.qtyPerPiece} {m.unit}</td>
                      <td className="py-1 text-right">{money(m.unitCost)}</td>
                      <td className="py-1 text-right font-medium">{money(m.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section>
            <h4 className="mb-2 font-semibold">Operations</h4>
            {b.operations.length === 0 ? <p className="text-muted-foreground">No routing steps</p> : (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead><tr className="border-b text-xs text-muted-foreground">
                    <th className="pb-1 text-left font-medium">#</th>
                    <th className="pb-1 text-left font-medium">Operation</th>
                    <th className="pb-1 text-left font-medium">Machine type · rate</th>
                    <th className="pb-1 text-right font-medium">Setup</th>
                    <th className="pb-1 text-right font-medium">Cycle</th>
                    <th className="pb-1 text-right font-medium">Setup / pc</th>
                    <th className="pb-1 text-right font-medium">Cycle / pc</th>
                    <th className="pb-1 text-right font-medium">Tooling / pc</th>
                    <th className="pb-1 text-right font-medium">Outsourced / pc</th>
                    <th className="pb-1 text-right font-medium">Actual (shop floor)</th>
                  </tr></thead>
                  <tbody className="divide-y">
                    {b.operations.map(o => {
                      const cycleGap = o.actual?.cycleMin != null && o.cycleMin > 0 ? ((o.actual.cycleMin - o.cycleMin) / o.cycleMin) * 100 : null
                      return (
                        <tr key={o.routingOperationId} className="align-top">
                          <td className="py-1.5">{o.sequence}</td>
                          <td className="py-1.5">
                            {o.operationName}
                            {o.tools.length > 0 && (
                              <div className="mt-0.5 space-y-0.5 text-xs text-muted-foreground">
                                {o.tools.map(t => (
                                  <p key={t.toolId}>{t.code} × {t.quantity} · {money(t.costPerUnit)} / {t.lifePieces ?? '?'} pcs</p>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="py-1.5">
                            {o.isExternal
                              ? <span>Outsourced{o.vendorName ? ` · ${o.vendorName}` : ''}{o.externalRate !== null ? ` · ${money(o.externalRate)}/${o.externalRateUnit === 'KG' ? 'kg' : 'pc'}` : ''}</span>
                              : <span>{enumLabel(o.machineType)}{o.rate !== null ? ` · ${money(o.rate)}/h` : ''}
                                {o.rateSource && o.rateSource !== 'NONE' && <span className="ml-1 text-xs text-muted-foreground">({o.rateSource === 'FIXED' ? 'fixed' : 'avg'})</span>}
                              </span>}
                          </td>
                          <td className="py-1.5 text-right">{o.isExternal ? '—' : mins(o.setupMin)}</td>
                          <td className="py-1.5 text-right">{o.isExternal ? '—' : mins(o.cycleMin)}</td>
                          <td className="py-1.5 text-right">{money(o.setupCost)}</td>
                          <td className="py-1.5 text-right">{money(o.cycleCost)}</td>
                          <td className="py-1.5 text-right">{money(o.toolingCost)}</td>
                          <td className="py-1.5 text-right">{money(o.outsourcingCost)}</td>
                          <td className="py-1.5 text-right text-xs">
                            {o.actual ? (
                              <>
                                <p className={cycleGap !== null && cycleGap > 10 ? 'font-medium text-destructive' : ''}>
                                  {mins(o.actual.cycleMin)} / pc{cycleGap !== null ? ` (${cycleGap > 0 ? '+' : ''}${Math.round(cycleGap)}%)` : ''}
                                </p>
                                <p className="text-muted-foreground">setup {mins(o.actual.setupMin)} · {o.actual.jobs} jobs</p>
                              </>
                            ) : <span className="text-muted-foreground">no history</span>}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-2 text-xs text-muted-foreground">
              Machining uses the machine TYPE rate (the job runs on whichever machine is free). Setup is spread over the lot size.
              Actuals are shown for comparison only — a step running more than 10% slower than planned is marked red.
            </p>
          </section>
        </div>
      )}
    </Modal>
  )
}
