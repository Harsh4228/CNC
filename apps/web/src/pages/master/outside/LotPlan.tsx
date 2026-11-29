// Master → Outside work → Plan a lot: one work order, every setup — what it takes in the shop for this lot (hours,
// cost, how busy that machine type is) beside each vendor's cost and days. The planner picks Shop or a vendor per
// setup; it applies to this lot only (the item's routing stays ideal). Locked once the setup has started.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Clock, Factory, Lightbulb, Lock, Truck } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { masterApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { cn, formatCurrency } from '@/lib/utils'

const errMsg = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? (e as Error)?.message ?? 'Try again'

interface Option { rateId: string | null; vendorId: string; vendorName: string; ratePerPiece: number; leadDays: number | null; notes: string | null; lotCost: number }
interface Step {
  jobCardId: string; sequence: number; operationName: string; kind: 'MACHINE' | 'MANUAL' | 'OUTSIDE'; outsideOnly: boolean
  machineType: string | null; started: boolean; status: string; decision: 'SHOP' | 'VENDOR'; vendorId: string | null; vendorName: string | null
  shop: { hours: number; cost: number | null; days: number; load: { machineType: string; machines: number; queuedHours: number; daysUntilFree: number | null } | null }
  options: Option[]; hints: string[]
}
interface Plan {
  workOrder: { id: string; woNo: string; lotNo: string | null; status: string; qty: number; itemCode: string; itemName: string }
  steps: Step[]
  totals: { shopCost: number; planCost: number; perPieceShop: number; perPiecePlan: number }
  costed: boolean
}

export function LotPlan({ woId, onGoToRates }: { woId: string; onGoToRates: (itemCode: string) => void }) {
  const qc = useQueryClient()
  const { can } = usePermissions()
  const mayDecide = can('production.edit')
  const seeCost = can('costing.view')
  const { data: plan, isLoading, isError, refetch } = useQuery<Plan>({ queryKey: ['outside-plan', woId], queryFn: () => masterApi.outsidePlan(woId) })
  const decide = useMutation({
    mutationFn: (v: { jobCardId: string; outside: boolean; vendorId?: string | null }) => masterApi.decideOutside(woId, v.jobCardId, { outside: v.outside, vendorId: v.vendorId ?? null }),
    onSuccess: (_r, v) => {
      void qc.invalidateQueries({ queryKey: ['outside-plan', woId] })
      toast({ title: v.outside ? 'Sent to the vendor for this lot' : 'Back in the shop for this lot' })
    },
    onError: (e) => toast({ title: 'Could not change it', description: errMsg(e), variant: 'destructive' }),
  })

  if (isLoading) return <LoadingSpinner />
  if (isError || !plan) return <div className="rounded-lg border border-destructive/40 p-4 text-sm text-destructive">Could not load the plan. <button className="underline" onClick={() => void refetch()}>Try again</button></div>
  const { workOrder: wo, steps, totals } = plan
  const diff = totals.shopCost - totals.planCost
  const atVendor = steps.filter(s => s.decision === 'VENDOR').length

  return (
    <div className="space-y-3">
      {/* The lot and what today's plan costs against all in the shop */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border bg-card p-4">
        <div>
          <p className="text-lg font-bold">{wo.woNo}{wo.lotNo ? <span className="ml-2 text-sm font-normal text-muted-foreground">Lot {wo.lotNo}</span> : null}</p>
          <p className="text-sm text-muted-foreground">{wo.itemCode} · {wo.itemName} · <b className="text-foreground">{wo.qty} pcs</b> · {wo.status.replace('_', ' ').toLowerCase()}</p>
        </div>
        <div className="text-sm"><span className="text-muted-foreground">Setups at a vendor </span><b>{atVendor} of {steps.length}</b></div>
        {seeCost && plan.costed && (
          <div className="ml-auto flex flex-wrap items-center gap-4 text-sm">
            <div><p className="text-xs text-muted-foreground">All in the shop</p><p className="font-semibold tabular-nums">{formatCurrency(totals.shopCost)} <span className="text-xs font-normal text-muted-foreground">({formatCurrency(totals.perPieceShop)}/pc)</span></p></div>
            <div><p className="text-xs text-muted-foreground">This plan</p><p className="font-semibold tabular-nums">{formatCurrency(totals.planCost)} <span className="text-xs font-normal text-muted-foreground">({formatCurrency(totals.perPiecePlan)}/pc)</span></p></div>
            {atVendor > 0 && <Badge variant={diff >= 0 ? 'success' : 'destructive'}>{diff >= 0 ? `saves ${formatCurrency(diff)}` : `costs ${formatCurrency(-diff)} more`}</Badge>}
          </div>
        )}
      </div>

      <div className="space-y-2">
        {steps.map(s => {
          const busy = decide.isPending && decide.variables?.jobCardId === s.jobCardId
          const locked = s.started || !mayDecide
          const atShop = s.decision === 'SHOP'
          return (
            <div key={s.jobCardId} className={cn('rounded-xl border bg-card p-3', !atShop && 'border-amber-300 bg-amber-50/40')}>
              <div className="flex flex-wrap items-start gap-3">
                {/* Setup */}
                <div className="min-w-[12rem] flex-1">
                  <p className="font-semibold">Op {s.sequence} · {s.operationName}</p>
                  <p className="text-xs text-muted-foreground">
                    {s.outsideOnly ? 'Outside-only operation' : s.kind === 'MANUAL' ? 'In-house hand work' : s.machineType ? `${s.machineType} machine` : 'Machine'}
                    {s.started && <span className="ml-2 inline-flex items-center gap-1 text-foreground"><Lock className="h-3 w-3" />started — stays as it is</span>}
                  </p>
                  <p className="mt-1">
                    {atShop
                      ? <Badge variant="outline" className="gap-1"><Factory className="h-3 w-3" />Shop</Badge>
                      : <Badge variant="warning" className="gap-1"><Truck className="h-3 w-3" />{s.vendorName ?? 'Vendor (not chosen)'}</Badge>}
                  </p>
                </div>

                {/* Shop */}
                {!s.outsideOnly && (
                  <div className={cn('w-56 rounded-lg border p-2 text-sm', atShop && 'ring-2 ring-primary/40')}>
                    <p className="flex items-center gap-1 text-xs font-semibold uppercase text-muted-foreground"><Factory className="h-3 w-3" />In the shop</p>
                    <p className="tabular-nums">{s.shop.hours} h of work{seeCost && s.shop.cost !== null ? <> · <b>{formatCurrency(s.shop.cost)}</b></> : null}</p>
                    {s.kind === 'MACHINE' && s.shop.load && (
                      s.shop.load.machines
                        ? <p className={cn('text-xs', (s.shop.load.daysUntilFree ?? 0) > 2 ? 'text-amber-700' : 'text-muted-foreground')}>
                            {s.shop.load.machines} {s.shop.load.machineType} · {s.shop.load.queuedHours} h queued · free in ~{s.shop.load.daysUntilFree} d
                          </p>
                        : <p className="flex items-center gap-1 text-xs text-red-600"><AlertTriangle className="h-3 w-3" />No active {s.shop.load.machineType} machine</p>
                    )}
                    <p className="flex items-center gap-1 text-xs text-muted-foreground"><Clock className="h-3 w-3" />done in ~{s.shop.days} d</p>
                    {!atShop && !locked && (
                      <Button size="sm" variant="outline" className="mt-1 h-7 w-full text-xs" disabled={busy} onClick={() => decide.mutate({ jobCardId: s.jobCardId, outside: false })}>Do it in the shop</Button>
                    )}
                  </div>
                )}

                {/* Vendors */}
                <div className="flex min-w-[16rem] flex-[2] flex-wrap gap-2">
                  {s.options.length === 0 && (
                    <div className="flex flex-1 flex-col justify-center rounded-lg border border-dashed p-2 text-xs text-muted-foreground">
                      No vendor rate for this setup yet.
                      <button type="button" className="self-start text-primary underline" onClick={() => onGoToRates(wo.itemCode)}>Add vendor rates</button>
                    </div>
                  )}
                  {s.options.map(o => {
                    const chosen = !atShop && s.vendorId === o.vendorId
                    const vsShop = seeCost && s.shop.cost !== null ? s.shop.cost - o.lotCost : null
                    return (
                      <div key={o.vendorId} className={cn('w-52 rounded-lg border p-2 text-sm', chosen && 'ring-2 ring-amber-400')}>
                        <p className="flex items-center gap-1 truncate font-semibold"><Truck className="h-3 w-3 shrink-0" />{o.vendorName}</p>
                        <p className="tabular-nums">{seeCost ? <>{formatCurrency(o.ratePerPiece)}/pc · <b>{formatCurrency(o.lotCost)}</b></> : `${o.leadDays ?? '—'} d`}</p>
                        <p className="text-xs text-muted-foreground">{o.leadDays != null ? `back in ${o.leadDays} d` : 'days not set'}{o.notes ? ` · ${o.notes}` : ''}</p>
                        {vsShop !== null && !s.outsideOnly && (
                          <p className={cn('text-xs font-semibold', vsShop >= 0 ? 'text-emerald-700' : 'text-red-600')}>{vsShop >= 0 ? `saves ${formatCurrency(vsShop)}` : `costs ${formatCurrency(-vsShop)} more`}</p>
                        )}
                        {!chosen && !locked && (
                          <Button size="sm" variant="outline" className="mt-1 h-7 w-full text-xs" disabled={busy} onClick={() => decide.mutate({ jobCardId: s.jobCardId, outside: true, vendorId: o.vendorId })}>
                            Send to {o.vendorName.split(' ')[0]}
                          </Button>
                        )}
                        {chosen && <p className="mt-1 text-center text-xs font-semibold text-amber-800">Chosen for this lot</p>}
                      </div>
                    )
                  })}
                </div>
              </div>
              {s.hints.length > 0 && (
                <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <Lightbulb className="h-3.5 w-3.5 text-amber-500" />{s.hints.map((h, i) => <span key={i}>{h}</span>)}
                </p>
              )}
            </div>
          )
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        Shop cost = machine time (with setup) + tools + other cost for this lot; "free in" = hours queued on that machine type ÷ its machines ÷ 8 h a day.
        A choice here is for this lot only; the item's routing stays as it is. A setup that has started stays where it is.
      </p>
    </div>
  )
}
