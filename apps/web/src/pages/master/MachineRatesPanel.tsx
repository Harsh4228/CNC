import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Save } from 'lucide-react'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { masterApi } from '@/lib/api'
import { enumLabel } from '@/lib/machineCost'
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
