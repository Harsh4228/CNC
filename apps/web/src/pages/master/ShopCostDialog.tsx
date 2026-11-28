// Master → Machines → "Apply shop cost": the shop's fixed costs (Finance → Shop costs: salaries, rent, power…) become
// part of every machine hour rate — spread over the productive hours of all active machines, the hours that earn.
// Quotes then charge them through the machine time and add no separate overhead line. Can be switched off again.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { formatCurrency } from '@/lib/utils'

export function useMachineShopCost(enabled = true) {
  return useQuery({ queryKey: ['machine-shop-cost'], queryFn: masterApi.getMachineShopCost, enabled })
}

export function ShopCostDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const qc = useQueryClient()
  const { data: s, isLoading, error } = useMachineShopCost(open)
  const set = useMutation({
    mutationFn: (apply: boolean) => masterApi.setMachineShopCost(apply),
    onSuccess: (r) => {
      // Every machine rate, type rate and quote cost changes with it
      void qc.invalidateQueries()
      toast({ title: r.applied ? 'Shop cost is now in every machine hour rate' : 'Shop cost is charged separately on quotes again' })
      onOpenChange(false)
    },
    onError: (e) => toast({ title: 'Not changed', description: apiMessage(e), variant: 'destructive' }),
  })

  const nothing = !!s && (s.monthly <= 0 || s.perMachineHour == null)
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Shop cost in machine rates" size="md"
      footer={s && (s.applied
        ? <Button variant="outline" disabled={set.isPending} onClick={() => set.mutate(false)}>Stop applying</Button>
        : <Button disabled={set.isPending || nothing} onClick={() => set.mutate(true)}>Apply to machine rates</Button>)}>
      {isLoading ? <p className="py-6 text-center text-sm text-muted-foreground">Loading…</p>
        : error ? <p className="py-6 text-center text-sm text-destructive">{apiMessage(error)}</p>
        : s && (
          <div className="space-y-4 text-sm">
            <p className="text-muted-foreground">
              The shop&apos;s fixed costs are earned back through machine running time. Applied, each machine&apos;s hour rate
              carries its share — so the machine cost of every quote includes them, and quotes add no separate overhead.
            </p>
            <div className="grid grid-cols-2 gap-3 rounded-md bg-muted/40 p-3">
              <div><p className="text-xs text-muted-foreground">Shop costs a month</p><p className="font-semibold">{formatCurrency(s.monthly)}</p></div>
              <div><p className="text-xs text-muted-foreground">Productive machine hours a month</p><p className="font-semibold">{s.machineHoursPerMonth} h ({s.machineCount} machines)</p></div>
              <div className="col-span-2"><p className="text-xs text-muted-foreground">Added to every machine hour rate</p>
                <p className="text-lg font-bold">{s.perMachineHour != null ? `${formatCurrency(s.perMachineHour)} / hour` : '—'}</p></div>
            </div>
            {nothing && (
              <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800">
                Nothing to spread yet: enter the shop&apos;s costs in <Link to="/finance/shop-costs" className="underline">Finance → Shop costs</Link> and add active machines first.
              </p>
            )}
            {s.fixedRateMachines.length > 0 && (
              <p className="rounded-md border px-3 py-2 text-muted-foreground">
                {s.fixedRateMachines.join(', ')} {s.fixedRateMachines.length === 1 ? 'has' : 'have'} a fixed hourly rate: that rate is charged as typed,
                without the shop share. Clear it on the machine to use the computed rate.
              </p>
            )}
            {s.fixedRateTypes.length > 0 && (
              <p className="rounded-md border px-3 py-2 text-muted-foreground">
                Fixed quoting rate on {s.fixedRateTypes.join(', ')} (Machine Rates tab): quotes use that rate as typed, without the shop
                share. Clear it there to use the machines&apos; rates.
              </p>
            )}
            <p className={s.applied ? 'font-medium text-emerald-700' : 'text-muted-foreground'}>
              {s.applied ? 'Applied — the rates follow Shop costs and the machines automatically.' : 'Not applied — quotes add the shop cost as a separate overhead line.'}
            </p>
          </div>
        )}
    </Modal>
  )
}
