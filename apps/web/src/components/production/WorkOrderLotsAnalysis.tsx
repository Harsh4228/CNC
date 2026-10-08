import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Layers, Plus, Timer } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { toast } from '@/components/ui/use-toast'
import { productionApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { useLiveEvents } from '@/lib/live'
import { formatCurrency, formatDateTime } from '@/lib/utils'
import type { ProductionLot, TimeAnalysis } from '@/types'

const m = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v.toFixed(1)}`)
const errMsg = (e: any) => e?.response?.data?.message || 'Something went wrong'

/**
 * Work order → lots (pieces numbered 1…n) and the time analysis: per operation, actual setup and run time per
 * piece from the operators' activity timers against the routing plan, and — for roles that see costs — what
 * the time cost at the machine-type rate (actual cost per piece vs planned).
 */
export function WorkOrderLotsAnalysis({ woId, woQty, woStatus }: { woId: string; woQty: number; woStatus: string }) {
  const qc = useQueryClient()
  const { can } = usePermissions()
  const { data: lots = [] } = useQuery<ProductionLot[]>({ queryKey: ['wo-lots', woId], queryFn: () => productionApi.getLots(woId) })
  const { data: analysis } = useQuery<TimeAnalysis>({ queryKey: ['wo-time-analysis', woId], queryFn: () => productionApi.getTimeAnalysis(woId) })
  // Live: pieces and timers on this work order
  useLiveEvents(['piece-completed', 'lot-created', 'job-activity', 'job-completed'], (_e, d) => {
    if (d.woId !== woId) return
    void qc.invalidateQueries({ queryKey: ['wo-lots', woId] })
    void qc.invalidateQueries({ queryKey: ['wo-time-analysis', woId] })
    void qc.invalidateQueries({ queryKey: ['work-order', woId] })
  })
  const inLots = lots.reduce((s, l) => s + l.qty, 0)
  const mayCreate = can('production.edit') && ['RELEASED', 'IN_PROGRESS'].includes(woStatus) && inLots < woQty
  const [open, setOpen] = useState(false)
  const [qty, setQty] = useState('')
  const create = useMutation({
    mutationFn: () => productionApi.createLot(woId, { qty: Number(qty) }),
    onSuccess: (lot: any) => {
      toast({ title: `Lot ${lot?.lotNo} created`, description: `Pieces 1 to ${lot?.qty}` })
      setOpen(false)
      void qc.invalidateQueries({ queryKey: ['wo-lots', woId] })
    },
    onError: (e) => toast({ title: 'Cannot create the lot', description: errMsg(e), variant: 'destructive' }),
  })
  const ops = (analysis?.operations ?? []).filter((o) => !o.external && !o.isExternal)
  const showCost = ops.some((o) => o.ratePerHour !== undefined)

  return (
    <>
      <Card>
        <CardHeader className="flex-row items-start justify-between space-y-0">
          <div>
            <CardTitle className="flex items-center gap-2"><Layers className="h-5 w-5" />Lots</CardTitle>
            <CardDescription>{inLots} of {woQty} pieces are in lots. Each piece has a serial: lot no. + piece no.</CardDescription>
          </div>
          {mayCreate && (
            <Button size="sm" onClick={() => { setQty(String(woQty - inLots)); setOpen(true) }}><Plus className="mr-1 h-4 w-4" />New lot</Button>
          )}
        </CardHeader>
        <CardContent>
          {lots.length === 0 ? (
            <p className="text-sm text-muted-foreground">No lots yet — the operator or planner creates one when production starts.</p>
          ) : (
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-xs text-muted-foreground">
                <th className="pb-2 font-medium">Lot</th><th className="pb-2 font-medium">Pieces</th><th className="pb-2 font-medium">Status</th>
                <th className="pb-2 font-medium">Material lot</th><th className="pb-2 font-medium">Created</th>
              </tr></thead>
              <tbody className="divide-y">
                {lots.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2 font-mono">{l.lotNo}</td>
                    <td className="py-2">
                      {l.qty} · <span className="text-emerald-700">{l.pieceCounts.OK ?? 0} OK</span> · <span className="text-red-700">{l.pieceCounts.REJECTED ?? 0} rej</span>
                      {l.pieceCounts.IN_PROCESS ? <span className="text-muted-foreground"> · {l.pieceCounts.IN_PROCESS} in process</span> : null}
                    </td>
                    <td className="py-2"><Badge variant="outline">{l.status.replace('_', ' ')}</Badge></td>
                    <td className="py-2 font-mono text-xs">{l.materialLotNo ?? '—'}</td>
                    <td className="py-2 text-xs">{formatDateTime(l.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {lots.length > 0 && (
            <p className="mt-3 text-xs text-muted-foreground">Look up any piece in <Link className="text-primary hover:underline" to="/quality/pieces">Quality → Piece Records</Link>.</p>
          )}
        </CardContent>
      </Card>

      {analysis && !ops.some((o) => (o.actual?.totalMin ?? 0) > 0) && (
        <Card>
          <CardContent className="flex items-center gap-3 py-6 text-sm text-muted-foreground">
            <Timer className="h-5 w-5 shrink-0" />
            No time booked yet — setup and cycle times appear here once operators run their activity timers on this work order.
          </CardContent>
        </Card>
      )}

      {ops.some((o) => (o.actual?.totalMin ?? 0) > 0) && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Timer className="h-5 w-5" />Time analysis</CardTitle>
            <CardDescription>
              From the operators' activity timers, in minutes. Run per piece = loading + cycle + unloading + inspection + deburring.
              Losses = tool change, waiting and other.
            </CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm tabular-nums">
              <thead><tr className="border-b text-left text-xs text-muted-foreground">
                <th className="pb-2 font-medium">Step</th><th className="pb-2 font-medium">Operation</th>
                <th className="pb-2 text-right font-medium">Setup<br />actual / plan</th>
                <th className="pb-2 text-right font-medium">Cycle / pc<br />actual / plan</th>
                <th className="pb-2 text-right font-medium">Run / pc</th>
                <th className="pb-2 text-right font-medium">Load+unload / pc</th>
                <th className="pb-2 text-right font-medium">Losses</th>
                <th className="pb-2 text-right font-medium">Pieces</th>
                {showCost && <th className="pb-2 text-right font-medium">Cost / pc<br />actual / plan</th>}
              </tr></thead>
              <tbody className="divide-y">
                {ops.map((o) => {
                  const slowCycle = o.planned && o.actual?.cycleMinPerPiece != null && o.actual.cycleMinPerPiece > o.planned.cycleMin * 1.1
                  return (
                    <tr key={o.id}>
                      <td className="py-2">{o.sequence}</td>
                      <td className="py-2">{o.operationName}<span className="block font-mono text-xs text-muted-foreground">{o.jcNo}</span></td>
                      <td className="py-2 text-right">{m(o.actual?.setupMin)} / {m(o.planned?.setupMin)}</td>
                      <td className={`py-2 text-right ${slowCycle ? 'font-semibold text-destructive' : ''}`}>{m(o.actual?.cycleMinPerPiece)} / {m(o.planned?.cycleMin)}</td>
                      <td className="py-2 text-right">{m(o.actual?.runMinPerPiece)}</td>
                      <td className="py-2 text-right">{m(o.actual?.handlingMinPerPiece)}</td>
                      <td className="py-2 text-right">{m(o.actual?.lossMin)}</td>
                      <td className="py-2 text-right">{o.ok ?? 0} OK · {o.rejected ?? 0} rej</td>
                      {showCost && (
                        <td className="py-2 text-right">
                          {o.actualCostPerPiece != null ? formatCurrency(o.actualCostPerPiece) : '—'} / {o.plannedCostPerPiece != null ? formatCurrency(o.plannedCostPerPiece) : '—'}
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-muted-foreground">A cycle more than 10% slower than planned is marked red. These actuals also update the routing comparison in quotes and piece cost.</p>
          </CardContent>
        </Card>
      )}

      <Modal open={open} onOpenChange={setOpen} title="New production lot" size="sm"
        footer={<><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button disabled={!Number(qty) || create.isPending} onClick={() => create.mutate()}>Create lot</Button></>}>
        <FormField label="Number of pieces" hint={`${woQty - inLots} pieces of this work order are not in a lot yet`}>
          <Input type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} />
        </FormField>
      </Modal>
    </>
  )
}
