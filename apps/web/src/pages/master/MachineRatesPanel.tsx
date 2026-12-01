import { Fragment, useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, Save } from 'lucide-react'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { masterApi } from '@/lib/api'
import { COST_BASIS_LABEL, enumLabel } from '@/lib/machineCost'
import { formatCurrency } from '@/lib/utils'
import type { MachineTypeRate } from '@/types'

type Machine = MachineTypeRate['machines'][number] & { type: string }

/**
 * Machines → Machine Rates. Per machine: what one hour costs (its cost heads + depreciation + its share of the shop
 * costs), and — optional — a fixed run rate and a setup rate of its own that quotes charge instead. A routing setup
 * that runs on one exact machine uses that machine's rates; one that can run on any machine of a type uses the type
 * summary below (the average of its machines).
 */
export function MachineRatesPanel() {
  const { data, isLoading, isError, refetch } = useQuery<MachineTypeRate[]>({
    queryKey: ['machine-type-rates'],
    queryFn: () => masterApi.getMachineTypeRates(),
  })
  const canEdit = usePermissions().can('costing.edit')
  const [open, setOpen] = useState<string | null>(null)
  if (isLoading) return <MachineLoader label="Loading machine rates..." />
  if (isError || !data) {
    return (
      <div role="alert" className="space-y-3 p-4 text-sm">
        <p className="text-destructive">Unable to load the machine rates.</p>
        <Button variant="outline" onClick={() => refetch()}>Try again</Button>
      </div>
    )
  }
  const types = data.filter((r) => r.machineCount > 0 || r.fixedRate !== null || r.setupRate !== null)
  const list: Machine[] = types.flatMap((r) => r.machines.map((m) => ({ ...m, type: r.machineType })))

  return (
    <div className="mt-2 space-y-6">
      <section className="space-y-2">
        <p className="text-sm text-muted-foreground">
          <b>Cost / hour</b> is what one hour of the machine costs you: its cost heads + depreciation + its share of Finance → Shop costs.
          Quotes charge that, unless you type a <b>fixed run rate</b> for the machine. <b>Setup rate</b> blank = setup is charged at the run rate.
          Open a row to see every cost. Saved quotes keep their prices.
        </p>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[58rem] text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="w-8 px-2 py-2" />
                <th className="px-3 py-2 font-medium">Machine</th>
                <th className="px-3 py-2 font-medium">Type</th>
                <th className="px-3 py-2 text-right font-medium">Cost / hour</th>
                <th className="w-36 px-3 py-2 font-medium">Fixed run rate (₹/h)</th>
                <th className="w-36 px-3 py-2 font-medium">Setup rate (₹/h)</th>
                <th className="px-3 py-2 text-right font-medium">Quotes charge</th>
                {canEdit && <th className="w-24 px-3 py-2" />}
              </tr>
            </thead>
            <tbody className="divide-y">
              {list.map((m) => (
                <MachineRow key={m.id} m={m} canEdit={canEdit} open={open === m.id} onToggle={() => setOpen(open === m.id ? null : m.id)} />
              ))}
              {!list.length && <tr><td colSpan={8} className="px-3 py-6 text-center text-muted-foreground">No active machine yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <TypeSummary types={types} canEdit={canEdit} />
    </div>
  )
}

const text = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v))

function MachineRow({ m, canEdit, open, onToggle }: { m: Machine; canEdit: boolean; open: boolean; onToggle: () => void }) {
  const qc = useQueryClient()
  const b = m.breakdown
  const ownRun = b?.fixedRate ?? null
  const [run, setRun] = useState(text(ownRun))
  const [setup, setSetup] = useState(text(m.setupRate))
  useEffect(() => { setRun(text(ownRun)); setSetup(text(m.setupRate)) }, [ownRun, m.setupRate])
  const dirty = run !== text(ownRun) || setup !== text(m.setupRate)
  const valid = (run === '' || Number(run) >= 0) && (setup === '' || Number(setup) > 0)
  const save = useMutation({
    mutationFn: () => masterApi.setMachineRates(m.id, run === '' ? null : Number(run), setup === '' ? null : Number(setup)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['machine-type-rates'] })
      void qc.invalidateQueries({ queryKey: ['machines'] })
      toast({ title: `${m.code} rates saved`, description: 'New quotes use them. Saved quotes keep their prices.' })
    },
    onError: (err: { response?: { data?: { message?: string } } }) => toast({ title: 'Not saved', description: err?.response?.data?.message, variant: 'destructive' }),
  })
  const chargeRun = run !== '' ? Number(run) : (b?.computed ?? m.rate)
  const chargeSetup = setup !== '' ? Number(setup) : chargeRun
  return (
    <Fragment>
      <tr className="align-top">
        <td className="px-2 py-2.5">
          <button type="button" aria-label={open ? 'Hide costs' : 'Show costs'} onClick={onToggle} className="text-muted-foreground hover:text-foreground">
            {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
        </td>
        <td className="px-3 py-2"><span className="font-mono font-semibold">{m.code}</span> <span className="text-muted-foreground">{m.name}</span></td>
        <td className="px-3 py-2">{enumLabel(m.type)}</td>
        <td className="px-3 py-2 text-right tabular-nums">
          <button type="button" className="underline decoration-dotted underline-offset-2" onClick={onToggle}>{formatCurrency(b?.computed ?? 0)}</button>
        </td>
        <td className="px-3 py-2"><Input type="number" min="0" step="0.01" aria-label={`Fixed run rate of ${m.code}`} className="h-9" value={run} disabled={!canEdit} placeholder="Cost / hour" onChange={(e) => setRun(e.target.value)} /></td>
        <td className="px-3 py-2"><Input type="number" min="0" step="0.01" aria-label={`Setup rate of ${m.code}`} className="h-9" value={setup} disabled={!canEdit} placeholder="Run rate" onChange={(e) => setSetup(e.target.value)} /></td>
        <td className="px-3 py-2 text-right tabular-nums">
          <span className="font-semibold">{formatCurrency(chargeRun)}/h</span>
          <span className="ml-1 text-xs text-muted-foreground">{run !== '' ? '(fixed)' : '(cost)'}</span>
          <span className="block text-xs text-muted-foreground">setup {formatCurrency(chargeSetup)}/h</span>
        </td>
        {canEdit && (
          <td className="px-3 py-2 text-right">
            {dirty && (
              <Button type="button" size="sm" disabled={save.isPending || !valid} onClick={() => save.mutate()}>
                <Save className="mr-1 h-3.5 w-3.5" />Save
              </Button>
            )}
          </td>
        )}
      </tr>
      {open && b && (
        <tr className="bg-muted/20">
          <td />
          <td colSpan={canEdit ? 7 : 6} className="px-3 py-3">
            <table className="w-full max-w-2xl text-xs">
              <thead className="text-left text-muted-foreground"><tr><th className="py-1 font-medium">What it costs</th><th className="py-1 font-medium">Entered</th><th className="py-1 text-right font-medium">₹ / productive hour</th></tr></thead>
              <tbody>
                {b.costs.map((c, i) => (
                  <tr key={i} className="border-t">
                    <td className="py-1">{c.name} <span className="text-muted-foreground">({c.code})</span></td>
                    <td className="py-1">{formatCurrency(c.amount)} {COST_BASIS_LABEL[c.basis as keyof typeof COST_BASIS_LABEL]?.replace('₹ ', '') ?? c.basis}</td>
                    <td className="py-1 text-right tabular-nums">{formatCurrency(c.perHour)}</td>
                  </tr>
                ))}
                {!b.costs.length && <tr className="border-t"><td className="py-1 text-muted-foreground" colSpan={3}>No cost heads on this machine — add them on the machine: Edit → Costs.</td></tr>}
                <tr className="border-t"><td className="py-1">Depreciation (purchase + installation − salvage, over its life)</td><td /><td className="py-1 text-right tabular-nums">{formatCurrency(b.depreciation)}</td></tr>
                <tr className="border-t"><td className="py-1">Share of Finance → Shop costs</td><td /><td className="py-1 text-right tabular-nums">{formatCurrency(b.shopOverhead)}</td></tr>
                <tr className="border-t font-semibold"><td className="py-1" colSpan={2}>Cost / hour</td><td className="py-1 text-right tabular-nums">{formatCurrency(b.computed)}</td></tr>
              </tbody>
            </table>
            <p className="mt-2 text-xs text-muted-foreground">Spread over {b.productiveHoursPerMonth} productive hours a month ({b.utilizationPercent}% of its shift hours).</p>
          </td>
        </tr>
      )}
    </Fragment>
  )
}

/**
 * By type: for routing setups that can run on any machine of the type (the job goes to whichever is free) — the
 * average of its machines' rates. A rate once fixed on the type itself still wins; it can be cleared here.
 */
function TypeSummary({ types, canEdit }: { types: MachineTypeRate[]; canEdit: boolean }) {
  const qc = useQueryClient()
  const clear = useMutation({
    mutationFn: (type: string) => masterApi.setMachineTypeRate(type, null, null),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['machine-type-rates'] }) },
  })
  if (!types.length) return null
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">By machine type</h3>
      <p className="text-xs text-muted-foreground">
        A routing setup set to <b>Runs on</b> one machine uses that machine's rates above. A setup that can run on <b>any machine of the type</b> uses the type's rate here: the average of its machines.
      </p>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[40rem] text-sm">
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Machine type</th>
              <th className="px-3 py-2 font-medium">Machines</th>
              <th className="px-3 py-2 text-right font-medium">Quotes charge</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {types.map((t) => {
              const typeFixed = t.fixedRate !== null
              return (
                <tr key={t.machineType}>
                  <td className="px-3 py-2 font-medium">{enumLabel(t.machineType)}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{t.machines.map((m) => m.code).join(', ') || 'None'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    <span className="font-semibold">{t.rate !== null ? `${formatCurrency(t.rate)}/h` : 'No rate'}</span>
                    <span className="ml-1 text-xs text-muted-foreground">{typeFixed ? '(fixed on the type)' : '(average)'}</span>
                    {t.setupRate !== null && <span className="block text-xs text-muted-foreground">setup {formatCurrency(t.setupRate)}/h</span>}
                    {typeFixed && canEdit && (
                      <button type="button" className="block w-full text-right text-xs text-primary underline" disabled={clear.isPending} onClick={() => clear.mutate(t.machineType)}>
                        use the machines' average instead
                      </button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}
