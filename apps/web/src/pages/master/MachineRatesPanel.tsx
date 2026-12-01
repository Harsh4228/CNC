import { Fragment, useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ChevronDown, ChevronRight, Save } from 'lucide-react'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { masterApi } from '@/lib/api'
import { COST_BASIS_LABEL, enumLabel } from '@/lib/machineCost'
import { formatCurrency } from '@/lib/utils'
import type { MachineTypeRate } from '@/types'

/**
 * What quotes charge per hour for each machine type. Blank fixed rate = the average of the type's machines; blank setup
 * rate = setup runs at the same rate. One editable row per type (not a data table: it is a small settings grid).
 */
export function MachineRatesPanel() {
  const { data, isLoading, isError, refetch } = useQuery<MachineTypeRate[]>({
    queryKey: ['machine-type-rates'],
    queryFn: () => masterApi.getMachineTypeRates(),
  })
  const canEdit = usePermissions().can('costing.edit')
  if (isLoading) return <MachineLoader label="Loading machine rates..." />
  if (isError || !data) {
    return (
      <div role="alert" className="space-y-3 p-4 text-sm">
        <p className="text-destructive">Unable to load the machine rates.</p>
        <Button variant="outline" onClick={() => refetch()}>Try again</Button>
      </div>
    )
  }
  // Types nobody uses stay out of the way until a machine or a rate exists for them
  const rows = data.filter((r) => r.machineCount > 0 || r.fixedRate !== null || r.setupRate !== null)
  return (
    <div className="mt-2 space-y-3">
      <p className="text-sm text-muted-foreground">
        What quotes charge per hour for each machine type. Leave <b>Fixed run rate</b> blank to use the average of the machines, and <b>Setup rate</b> blank to charge setup at the run rate. Saved quotes keep their prices.
      </p>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[52rem] text-sm">
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Machine type</th>
              <th className="px-3 py-2 font-medium">Machines</th>
              <th className="px-3 py-2 text-right font-medium">Average</th>
              <th className="w-36 px-3 py-2 font-medium">Fixed run rate (₹/h)</th>
              <th className="w-36 px-3 py-2 font-medium">Setup rate (₹/h)</th>
              <th className="px-3 py-2 text-right font-medium">Quotes use</th>
              {canEdit && <th className="w-24 px-3 py-2" />}
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r) => <RateRow key={r.machineType} rate={r} canEdit={canEdit} />)}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">Types with no machines yet appear here once you add a machine of that type.</p>
      <MachineBreakdown rows={rows} />
    </div>
  )
}

/** Every machine: what its hour rate is made of; open a row for its cost heads one by one */
function MachineBreakdown({ rows }: { rows: MachineTypeRate[] }) {
  const [open, setOpen] = useState<string | null>(null)
  const list = rows.flatMap((r) => r.machines.map((m) => ({ ...m, type: r.machineType })))
  if (!list.length) return null
  const money = (v: number | null | undefined) => (v ? formatCurrency(v) : '—')
  return (
    <div className="space-y-2 pt-4">
      <h3 className="text-sm font-semibold">Per machine — what each hour rate is made of</h3>
      <p className="text-xs text-muted-foreground">
        Hour rate = its cost heads (running) + depreciation (purchase + installation − salvage, over its life) + its share of Finance → Shop costs,
        all per productive hour. A machine's own fixed hourly rate wins over this. Open a row to see every cost head.
      </p>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[56rem] text-sm">
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="w-8 px-2 py-2" />
              <th className="px-3 py-2 font-medium">Machine</th>
              <th className="px-3 py-2 font-medium">Type</th>
              <th className="px-3 py-2 text-right font-medium">Cost heads / h</th>
              <th className="px-3 py-2 text-right font-medium">Depreciation / h</th>
              <th className="px-3 py-2 text-right font-medium">Shop costs / h</th>
              <th className="px-3 py-2 text-right font-medium">Computed / h</th>
              <th className="px-3 py-2 text-right font-medium">Rate used / h</th>
              <th className="px-3 py-2 text-right font-medium">Productive h / month</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {list.map((m) => {
              const b = m.breakdown
              const isOpen = open === m.id
              return (
                <Fragment key={m.id}>
                  <tr className="cursor-pointer hover:bg-muted/30" onClick={() => setOpen(isOpen ? null : m.id)}>
                    <td className="px-2 py-2 text-muted-foreground">{isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</td>
                    <td className="px-3 py-2"><span className="font-mono font-semibold">{m.code}</span> <span className="text-muted-foreground">{m.name}</span></td>
                    <td className="px-3 py-2">{enumLabel(m.type)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(b?.running)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(b?.depreciation)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(b?.shopOverhead)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(b?.computed)}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">
                      {formatCurrency(m.rate)}{b?.fixedRate != null && <span className="ml-1 text-xs font-normal text-muted-foreground">(own fixed)</span>}
                      {m.setupRate != null && <span className="block text-xs font-normal text-muted-foreground">setup {formatCurrency(m.setupRate)}</span>}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{b ? `${b.productiveHoursPerMonth} h (${b.utilizationPercent}%)` : '—'}</td>
                  </tr>
                  {isOpen && b && (
                    <tr className="bg-muted/20">
                      <td />
                      <td colSpan={8} className="px-3 py-3">
                        {b.costs.length ? (
                          <table className="w-full max-w-2xl text-xs">
                            <thead className="text-left text-muted-foreground"><tr><th className="py-1 font-medium">Cost head</th><th className="py-1 font-medium">Entered</th><th className="py-1 text-right font-medium">₹ / productive hour</th></tr></thead>
                            <tbody>
                              {b.costs.map((c, i) => (
                                <tr key={i} className="border-t">
                                  <td className="py-1">{c.name} <span className="text-muted-foreground">({c.code})</span></td>
                                  <td className="py-1">{formatCurrency(c.amount)} {COST_BASIS_LABEL[c.basis as keyof typeof COST_BASIS_LABEL]?.replace('₹ ', '') ?? c.basis}</td>
                                  <td className="py-1 text-right tabular-nums">{formatCurrency(c.perHour)}</td>
                                </tr>
                              ))}
                              <tr className="border-t font-semibold"><td className="py-1" colSpan={2}>Cost heads total</td><td className="py-1 text-right tabular-nums">{formatCurrency(b.running)}</td></tr>
                            </tbody>
                          </table>
                        ) : <p className="text-xs text-muted-foreground">No cost heads on this machine yet — add them on the machine: Edit → Costs.</p>}
                        <p className="mt-2 text-xs text-muted-foreground">
                          + depreciation {formatCurrency(b.depreciation)} + shop costs {formatCurrency(b.shopOverhead)} = <b className="text-foreground">{formatCurrency(b.computed)} / h</b>
                          {b.fixedRate != null && <> · its own fixed rate {formatCurrency(b.fixedRate)} / h is used instead</>}
                        </p>
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

const text = (v: number | null) => (v === null ? '' : String(v))

function RateRow({ rate, canEdit }: { rate: MachineTypeRate; canEdit: boolean }) {
  const qc = useQueryClient()
  const [fixed, setFixed] = useState(text(rate.fixedRate))
  const [setup, setSetup] = useState(text(rate.setupRate))
  useEffect(() => { setFixed(text(rate.fixedRate)); setSetup(text(rate.setupRate)) }, [rate.fixedRate, rate.setupRate])
  const dirty = fixed !== text(rate.fixedRate) || setup !== text(rate.setupRate)
  const label = enumLabel(rate.machineType)

  const save = useMutation({
    mutationFn: () => masterApi.setMachineTypeRate(rate.machineType, fixed === '' ? null : Number(fixed), setup === '' ? null : Number(setup)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['machine-type-rates'] })
      toast({ title: `${label} rate saved`, description: 'New quotes use it. Saved quotes keep their prices.' })
    },
    onError: (err: { response?: { data?: { message?: string } } }) =>
      toast({ title: 'Rate not saved', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  const valid = (fixed === '' || Number(fixed) >= 0) && (setup === '' || Number(setup) > 0)
  // A rate far under any real machine means its costs were never properly entered
  const looksLow = rate.source !== 'FIXED' && rate.rate !== null && rate.rate < 50
  return (
    <tr className="align-top">
      <td className="px-3 py-2 font-medium">{label}</td>
      <td className="px-3 py-2 text-xs text-muted-foreground">
        {rate.machines.length ? rate.machines.map((m) => <span key={m.id} className="mr-2 inline-block">{m.code} {formatCurrency(m.rate)}</span>) : 'None'}
        {rate.unratedCount > 0 && <span className="block text-amber-700">{rate.unratedCount} with no cost data</span>}
      </td>
      <td className="px-3 py-2 text-right tabular-nums">{rate.averageRate !== null ? formatCurrency(rate.averageRate) : '—'}</td>
      <td className="px-3 py-2"><Input type="number" min="0" step="0.01" aria-label={`Fixed run rate of ${label}`} className="h-9" value={fixed} disabled={!canEdit} placeholder="Average" onChange={(e) => setFixed(e.target.value)} /></td>
      <td className="px-3 py-2"><Input type="number" min="0" step="0.01" aria-label={`Setup rate of ${label}`} className="h-9" value={setup} disabled={!canEdit} placeholder="Run rate" onChange={(e) => setSetup(e.target.value)} /></td>
      <td className="px-3 py-2 text-right tabular-nums">
        <span className="font-semibold">{rate.rate !== null ? `${formatCurrency(rate.rate)}/h` : 'No rate'}</span>
        <span className="ml-1 text-xs text-muted-foreground">{rate.source === 'FIXED' ? '(fixed)' : rate.source === 'AVERAGE' ? '(avg)' : ''}</span>
        {rate.setupRate !== null && <span className="block text-xs text-muted-foreground">setup {formatCurrency(rate.setupRate)}/h</span>}
        {looksLow && <span className="mt-1 flex items-center justify-end gap-1 text-xs text-amber-700"><AlertTriangle className="h-3 w-3" />Very low: check the machine's costs</span>}
      </td>
      {canEdit && (
        <td className="px-3 py-2 text-right">
          {dirty && (
            <Button type="button" size="sm" disabled={save.isPending || !valid} aria-label={`Save the ${label} rate`} onClick={() => save.mutate()}>
              <Save className="mr-1 h-3.5 w-3.5" />Save
            </Button>
          )}
        </td>
      )}
    </tr>
  )
}
