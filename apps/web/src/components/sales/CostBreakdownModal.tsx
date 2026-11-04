import { DataTable } from '@/components/shared/DataTable'
import { AlertTriangle } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { Badge } from '@/components/ui/badge'
import { formatCurrency, formatDate } from '@/lib/utils'
import { enumLabel } from '@/lib/machineCost'
import { rejectionText } from './RejectionInput'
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
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={title} size="xl"
      description={costedAt ? `Costed on ${formatDate(costedAt)} — per piece, lot size ${breakdown?.lotSize ?? '—'}` : undefined}>
      {!breakdown ? (
        <p className="py-6 text-center text-sm text-muted-foreground">This line was priced manually — no routing build-up.</p>
      ) : (
        <div className="max-h-[70vh] overflow-y-auto pr-1 md:max-h-none md:overflow-visible">
          <CostBreakdownView breakdown={breakdown} />
        </div>
      )}
    </Modal>
  )
}

const RATE_SOURCE: Record<string, string> = { FIXED: 'fixed', AVERAGE: 'avg', LABOUR: 'labour rate' }

/**
 * Cost build-up of one piece: what is missing (gaps — the price is too low until fixed), notes, material,
 * and every routing step with its time, rate and cost. Used in the quote line pop-up and on Item → Piece cost.
 */
export function CostBreakdownView({ breakdown: b }: { breakdown: CostBreakdown }) {
  const gaps = b.gaps ?? []
  const notes = b.warnings.filter((w) => !gaps.includes(w))
  return (
        <div className="space-y-5 text-sm">
          {gaps.length > 0 && (
            <div className="space-y-1 rounded-md border border-red-200 bg-red-50 p-3 text-red-900">
              <p className="font-medium">Missing — the price is too low until these are fixed:</p>
              {gaps.map((w, i) => (
                <p key={i} className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{w}</p>
              ))}
            </div>
          )}
          {notes.length > 0 && (
            <div className="space-y-1 rounded-md border border-yellow-200 bg-yellow-50 p-3 text-yellow-900">
              {notes.map((w, i) => (
                <p key={i} className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{w}</p>
              ))}
            </div>
          )}

          <div className="flex flex-wrap gap-2 text-xs">
            {b.routing
              ? <Badge variant={b.routing.status === 'APPROVED' ? 'success' : 'warning'}>Routing · {b.routing.status === 'APPROVED' ? 'Approved' : 'Draft (estimate)'}</Badge>
              : <Badge variant="error">No routing</Badge>}
            <Badge variant="outline">Qty {b.qty}</Badge>
            <Badge variant="outline">Lot size {b.lotSize}</Badge>
            {b.weightKg !== null && <Badge variant="outline">Finish {b.weightKg} kg</Badge>}
            {b.overhead && (
              <Badge variant="outline">Overhead {money(b.overhead.cost)}/pc · {b.overhead.minutesPerPiece} min × {money(b.overhead.perMachineHour)}/hr</Badge>
            )}
            <Badge variant={b.scrap.source === 'HISTORY' ? 'info' : 'outline'}>
              Rejection {rejectionText(b.scrap.pct)} · {b.scrap.source === 'HISTORY' ? `from ${b.scrap.pieces} pcs made` : 'shop default'}
            </Badge>
          </div>

          {b.jobWork && (
            <section>
              <h4 className="mb-2 font-semibold">Handling charge</h4>
              <p className="rounded-md border bg-muted/30 px-3 py-2">
                Job work: the customer supplies the material, so it is not priced. Handling charge{' '}
                <b>{b.jobWork.handlingCharge === null ? 'not set' : money(b.jobWork.handlingCharge)}</b>{b.jobWork.handlingCharge === null ? '' : ' / pc'}.
              </p>
            </section>
          )}

          <section>
            <h4 className="mb-2 font-semibold">Material</h4>
            {b.material.length === 0 ? <p className="text-muted-foreground">{b.jobWork ? "No material cost — the customer supplies the material" : 'No raw material'}</p> : (
              <DataTable<NonNullable<NonNullable<typeof b>['material']>[number], unknown> tableId="components-sales-cost-breakdown-modal-detail-1" data={b.material ?? []} columns={[
                  {
                      id: 'name', header: "Material", accessorFn: (m, index) => [m?.name, m?.code]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row }) => {
                          const m = row.original;
                          return <div className="py-1">{m.name}<span className="text-xs text-muted-foreground">{m.code}</span>{m.fromItemWeight && <span className="ml-1 text-xs text-muted-foreground">· input weight</span>}</div>;
                      }
                  },
                  {
                      id: 'qtyPerPiece', header: "Qty / pc", accessorFn: (m, index) => m?.qtyPerPiece, meta: { filterType: 'number' }, cell: ({ row }) => {
                          const m = row.original;
                          return <div className="py-1 text-right">{m.qtyPerPiece}{m.unit}</div>;
                      }
                  },
                  {
                      id: 'unitCost', header: "Unit cost", accessorFn: (m, index) => m?.unitCost, meta: { filterType: 'number' }, cell: ({ row }) => {
                          const m = row.original;
                          return <div className="py-1 text-right">{money(m.unitCost)}</div>;
                      }
                  },
                  {
                      id: 'cost', header: "Cost / pc", accessorFn: (m, index) => m?.cost, meta: { filterType: 'number' }, cell: ({ row }) => {
                          const m = row.original;
                          return <div className="py-1 text-right font-medium">{money(m.cost)}</div>;
                      }
                  }
              ]} />
            )}
            {b.metalScrap && (
              <p className="mt-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                Machining scrap {b.metalScrap.scrapKg} kg/pc ({b.metalScrap.inputKg} → {b.metalScrap.finishKg} kg, {b.metalScrap.scrapPct}%)
                {b.metalScrap.scrapValue !== null && <> sells for <b>{money(b.metalScrap.scrapValue)}</b>/pc at {money(b.metalScrap.scrapRate)}/kg</>}
                {' '}— your income, not taken off the price.
              </p>
            )}
          </section>

          <section>
            <h4 className="mb-2 font-semibold">Operations</h4>
            {b.operations.length === 0 ? <p className="text-muted-foreground">No routing steps</p> : (
              <div className="overflow-x-auto">
                <DataTable<NonNullable<NonNullable<typeof b>['operations']>[number], unknown> tableId="components-sales-cost-breakdown-modal-detail-b-operations" data={b.operations ?? []} columns={[
                    {
                        id: 'sequence', header: "#", accessorFn: (o, index) => o?.sequence, cell: ({ row: tableRow }) => {
                            const o = tableRow.original;
                            return <div className="py-1.5">{o.sequence}</div>;
                        }
                    },
                    {
                        id: 'operationName', header: "Operation", accessorFn: (o, index) => o?.operationName, cell: ({ row: tableRow }) => {
                            const o = tableRow.original;
                            return <div className="py-1.5">{o.operationName}{o.tools.length > 0 && (<div className="mt-0.5 space-y-0.5 text-xs text-muted-foreground">
                                                {o.tools.map(t => (<p key={t.toolId}>
                                                    {t.code}{t.quantity > 1 ? ` × ${t.quantity}` : ''}:{' '}
                                                    {t.source === 'DIRECT' ? <>typed {money(t.costPerPiece)}/pc</>
                                            : t.source === 'HOLDER' ? <>holder — not charged</>
                                                : t.source === 'MISSING' ? <span className="text-destructive">{t.insert && t.insert.piecesPerEdge === null ? 'no pieces per edge' : t.insert && t.insert.price === null ? 'no insert price' : t.costPerUnit === null ? 'no price' : 'no tool life'} — not costed</span>
                                                : t.source === 'INSERT' && t.insert ? <>insert {t.insert.code}: {money(t.insert.price)} ÷ {t.insert.edges} edge{t.insert.edges === 1 ? '' : 's'} = {money(t.insert.costPerEdge)}/edge ÷ {t.insert.piecesPerEdge} pcs · line <b>{money(t.costPerPiece)}/pc</b></>
                                                    : t.cuttingEdges !== undefined
                                                        ? <>{money(t.costPerUnit)} ÷ {t.cuttingEdges} edge{t.cuttingEdges === 1 ? '' : 's'} = {money(t.costPerEdge)}/edge ÷ {t.lifePieces} pcs = <b>{money(t.costPerPiece)}/pc</b></>
                                                        : <>{money(t.costPerUnit)} / {t.lifePieces ?? '?'} pcs = {money(t.costPerPiece)}/pc</>}
                                                  </p>))}
                                              </div>)}</div>;
                        }
                    },
                    {
                        id: 'isExternal', header: "Machine type · rate", accessorFn: (o, index) => ` · ${o?.vendorName}`, meta: { filterType: 'number' }, cell: ({ row: tableRow }) => {
                            const o = tableRow.original;
                            return <div className="py-1.5">{o.isExternal
                                    ? <span>Outsourced{o.vendorName ? ` · ${o.vendorName}` : ''}{o.externalRate !== null ? ` · ${money(o.externalRate)}/${o.externalRateUnit === 'KG' ? 'kg' : 'pc'}` : ''}</span>
                                    : <span>{enumLabel(o.machineType)}{o.rate !== null ? ` · ${money(o.rate)}/h` : ''}
                                                {o.setupRate != null && <span className="block text-xs text-muted-foreground">setup {money(o.setupRate)}/h</span>}
                                                {o.rateSource && RATE_SOURCE[o.rateSource] && <span className="ml-1 text-xs text-muted-foreground">({RATE_SOURCE[o.rateSource]})</span>}
                                                {!o.isExternal && o.rate === null && (o.setupMin > 0 || o.cycleMin > 0) && <span className="ml-1 text-xs font-medium text-destructive">no rate</span>}
                                              </span>}</div>;
                        }
                    },
                    {
                        id: 'isExternal3', header: "Setup", accessorFn: (o, index) => o?.isExternal ? '—' : mins(o?.setupMin), cell: ({ row: tableRow }) => {
                            const o = tableRow.original;
                            return <div className="py-1.5 text-right">{o.isExternal ? '—' : mins(o.setupMin)}</div>;
                        }, meta: { filterType: 'number' }
                    },
                    {
                        id: 'isExternal4', header: "Cycle", accessorFn: (o, index) => o?.isExternal ? '—' : mins(o?.cycleMin), cell: ({ row: tableRow }) => {
                            const o = tableRow.original;
                            return <div className="py-1.5 text-right">{o.isExternal ? '—' : mins(o.cycleMin)}{!o.isExternal && !!o.loadUnloadMin && <span className="block text-xs text-muted-foreground">+ {mins(o.loadUnloadMin)} load &amp; unload</span>}</div>;
                        }, meta: { filterType: 'number' }
                    },
                    {
                        id: 'setupCost', header: "Setup / pc", accessorFn: (o, index) => o?.setupCost, cell: ({ row: tableRow }) => {
                            const o = tableRow.original;
                            return <div className="py-1.5 text-right">{money(o.setupCost)}</div>;
                        }, meta: { filterType: 'number' }
                    },
                    {
                        id: 'cycleCost', header: "Cycle / pc", accessorFn: (o, index) => o?.cycleCost, cell: ({ row: tableRow }) => {
                            const o = tableRow.original;
                            return <div className="py-1.5 text-right">{money(o.cycleCost)}</div>;
                        }, meta: { filterType: 'number' }
                    },
                    {
                        id: 'toolingCost', header: "Tooling / pc", accessorFn: (o, index) => o?.toolingCost, cell: ({ row: tableRow }) => {
                            const o = tableRow.original;
                            return <div className="py-1.5 text-right">{money(o.toolingCost)}</div>;
                        }
                    },
                    {
                        id: 'outsourcingCost', header: "Outsourced / pc", accessorFn: (o, index) => o?.outsourcingCost, cell: ({ row: tableRow }) => {
                            const o = tableRow.original;
                            return <div className="py-1.5 text-right">{money(o.outsourcingCost)}</div>;
                        }
                    },
                    {
                        id: 'actual', header: "Actual (shop floor)", accessorFn: (o, index) => o?.actual?.cycleMin, cell: ({ row: tableRow }) => {
                            const o = tableRow.original;
                            const cycleGap = o.actual?.cycleMin != null && o.cycleMin > 0 ? ((o.actual.cycleMin - o.cycleMin) / o.cycleMin) * 100 : null;
                            return <div className="py-1.5 text-right text-xs">{o.actual ? (<>
                                                <p className={cycleGap !== null && cycleGap > 10 ? 'font-medium text-destructive' : ''}>
                                                  {mins(o.actual.cycleMin)} / pc{cycleGap !== null ? ` (${cycleGap > 0 ? '+' : ''}${Math.round(cycleGap)}%)` : ''}
                                                </p>
                                                <p className="text-muted-foreground">setup {mins(o.actual.setupMin)} · {o.actual.jobs} jobs</p>
                                              </>) : <span className="text-muted-foreground">no history</span>}</div>;
                        }, meta: { filterType: 'number' }
                    }
                ]} />
              </div>
            )}
            <p className="mt-2 text-xs text-muted-foreground">
              Machining uses the machine TYPE rate (the job runs on whichever machine is free); hand work (inspection, deburring)
              uses the shop labour rate. Setup is spread over the lot size.
              Actuals are shown for comparison only — a step running more than 10% slower than planned is marked red.
            </p>
          </section>
        </div>
  )
}
