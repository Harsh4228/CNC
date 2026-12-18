import { Fragment, useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2, Edit2, Check, X, Info, CalendarDays } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { FormField } from '@/components/shared/FormField'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { financeApi } from '@/lib/api'
import { formatCurrency } from '@/lib/utils'
import { usePermissions } from '@/hooks/usePermissions'
import type { ShopCost, ShopOverhead, ShopCostFrequency } from '@/types'
import { apiMessage } from '@/lib/errors'

export const SHOP_COST_CATEGORY_LABEL: Record<string, string> = {
  SALARY: 'Staff salary', RENT: 'Rent', ELECTRICITY: 'Electricity (office / common)', INTEREST: 'Loan interest',
  INSURANCE: 'Insurance', MAINTENANCE: 'Building / general maintenance', ADMIN: 'Office & admin',
  TRANSPORT: 'Transport & vehicle', OTHER: 'Other',
}
const FREQUENCY_LABEL: Record<ShopCostFrequency, string> = { DAILY: 'per day', MONTHLY: 'per month', YEARLY: 'per year' }

type Draft = { name: string; category: string; amount: string; frequency: ShopCostFrequency; notes: string; newCategory?: string }
const EMPTY: Draft = { name: '', category: 'SALARY', amount: '', frequency: 'MONTHLY', notes: '' }
/** The "+ Add new category" choice in the list: a box opens for the company's own name */
const NEW_CATEGORY = '__new__'

const selectCls = 'h-9 w-full rounded-md border bg-background px-2 text-sm'

/** The cost line as ₹ per month (same rule as the API). */
const perMonth = (c: { amount: string | number; frequency: string }, days: number) =>
  c.frequency === 'DAILY' ? Number(c.amount) * days : c.frequency === 'YEARLY' ? Number(c.amount) / 12 : Number(c.amount)

/**
 * Finance → Shop costs: salaries, rent, office power… — everything that runs the shop but no machine carries.
 * Shows what the shop costs per month / day / hour / minute and per machine hour (added to the hour rate of every machine that carries shop cost).
 */
export default function ShopCosts() {
  const qc = useQueryClient()
  const canEdit = usePermissions().can('finance.edit')
  const { data, isLoading } = useQuery<{ items: ShopCost[]; summary: ShopOverhead }>({
    queryKey: ['shop-costs'],
    queryFn: financeApi.getShopCosts,
  })
  const items = data?.items ?? []
  const s = data?.summary

  const [adding, setAdding] = useState<Draft | null>(null)
  const [editing, setEditing] = useState<{ id: string; draft: Draft } | null>(null)
  const [removing, setRemoving] = useState<ShopCost | null>(null)

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['shop-costs'] })
    void qc.invalidateQueries({ queryKey: ['shop-overhead'] })
    void qc.invalidateQueries({ queryKey: ['item-cost'] })
  }
  const errorToast = (e: unknown) => toast({ title: 'Could not save', description: apiMessage(e), variant: 'destructive' })
  const payload = ({ newCategory, ...d }: Draft) => ({
    ...d, category: d.category === NEW_CATEGORY ? (newCategory ?? '').trim() : d.category, notes: d.notes.trim() || null,
  })
  // The built-in categories, then the company's own ones already used on a cost line
  const ownCategories = [...new Set(items.map(c => c.category))].filter(c => !(c in SHOP_COST_CATEGORY_LABEL)).sort()

  const create = useMutation({
    mutationFn: (d: Draft) => financeApi.createShopCost(payload(d)),
    onSuccess: () => { refresh(); setAdding(null); toast({ title: 'Cost added' }) },
    onError: errorToast,
  })
  const update = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) => financeApi.updateShopCost(id, data),
    onSuccess: () => { refresh(); setEditing(null) },
    onError: errorToast,
  })
  const remove = useMutation({
    mutationFn: (id: string) => financeApi.deleteShopCost(id),
    onSuccess: () => { refresh(); setRemoving(null); toast({ title: 'Cost removed' }) },
    onError: errorToast,
  })

  const days = s?.workingDaysPerMonth ?? 26
  const valid = (d: Draft) => d.name.trim() && Number(d.amount) >= 0 && d.amount !== ''
    && (d.category !== NEW_CATEGORY || !!d.newCategory?.trim())

  const draftRow = (d: Draft, set: (d: Draft) => void, onSave: () => void, onCancel: () => void, saving: boolean) => (
    <tr className="bg-muted/30 align-top">
      <td className="p-2"><Input autoFocus value={d.name} onChange={e => set({ ...d, name: e.target.value })} placeholder="e.g. Supervisor & QC salaries" className="h-9" /></td>
      <td className="p-2">
        <select className={selectCls} value={d.category} onChange={e => set({ ...d, category: e.target.value })}>
          {Object.entries(SHOP_COST_CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          {ownCategories.map(c => <option key={c} value={c}>{c}</option>)}
          <option value={NEW_CATEGORY}>+ Add new category…</option>
        </select>
        {d.category === NEW_CATEGORY && (
          <Input autoFocus maxLength={30} value={d.newCategory ?? ''} onChange={e => set({ ...d, newCategory: e.target.value })}
            placeholder="New category, e.g. Security" className="mt-1 h-9" />
        )}
      </td>
      <td className="p-2">
        <div className="flex gap-1">
          <Input type="number" min="0" step="1" value={d.amount} onChange={e => set({ ...d, amount: e.target.value })} placeholder="₹" className="h-9 w-32" />
          <select className={`${selectCls} w-32`} value={d.frequency} onChange={e => set({ ...d, frequency: e.target.value as ShopCostFrequency })}>
            {(Object.keys(FREQUENCY_LABEL) as ShopCostFrequency[]).map(f => <option key={f} value={f}>{FREQUENCY_LABEL[f]}</option>)}
          </select>
        </div>
      </td>
      <td className="p-2 text-right text-muted-foreground">{d.amount ? formatCurrency(perMonth(d, days)) : '—'}</td>
      <td className="p-2"><Input value={d.notes} onChange={e => set({ ...d, notes: e.target.value })} placeholder="Notes" className="h-9" /></td>
      <td className="p-2">
        <div className="flex justify-end gap-1">
          <Button size="icon" className="h-8 w-8" title="Save" disabled={!valid(d) || saving} onClick={onSave}><Check className="h-4 w-4" /></Button>
          <Button size="icon" variant="ghost" className="h-8 w-8" title="Cancel" onClick={onCancel}><X className="h-4 w-4" /></Button>
        </div>
      </td>
    </tr>
  )

  return (
    <div className="space-y-4">
      <PageHeader
        title="Shop Costs"
        description="Salaries, rent, office power and every other cost of running the shop — and what that costs per day, hour and minute"
        breadcrumbs={[{ label: 'Finance' }, { label: 'Shop Costs' }]}
        actions={canEdit && <Button onClick={() => { setEditing(null); setAdding({ ...EMPTY }) }} disabled={!!adding}><Plus className="mr-2 h-4 w-4" />Add cost</Button>}
      />

      {s && <OverheadSummary s={s} />}
      {s && <CostCalculator s={s} />}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Costs</CardTitle>
          <CardDescription>
            Don't add machine operators' wages or machine power here when they are already in the machine costs (Master → Machines) — they would be counted twice.
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="p-2 font-medium">Cost</th>
                <th className="p-2 font-medium">Category</th>
                <th className="p-2 font-medium">Amount</th>
                <th className="p-2 text-right font-medium">Per month</th>
                <th className="p-2 font-medium">Notes</th>
                <th className="w-24 p-2" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {adding && draftRow(adding, setAdding, () => create.mutate(adding), () => setAdding(null), create.isPending)}
              {isLoading && <tr><td colSpan={6}><MachineLoader label="Loading shop costs..." size="sm" /></td></tr>}
              {!isLoading && !items.length && !adding && (
                <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">
                  No costs yet. {canEdit && 'Click "Add cost" — start with staff salaries and rent.'}
                </td></tr>
              )}
              {items.map(c => editing?.id === c.id
                ? <Fragment key={c.id}>{draftRow(editing.draft, (d) => setEditing({ id: c.id, draft: d }),
                    () => update.mutate({ id: c.id, data: payload(editing.draft) }), () => setEditing(null), update.isPending)}</Fragment>
                : (
                  <tr key={c.id} className={c.isActive ? '' : 'text-muted-foreground'}>
                    <td className="p-2 font-medium">{c.name}{!c.isActive && <Badge variant="outline" className="ml-2 text-2xs">Paused</Badge>}</td>
                    <td className="p-2">{SHOP_COST_CATEGORY_LABEL[c.category] ?? c.category}</td>
                    <td className="p-2 whitespace-nowrap">{formatCurrency(Number(c.amount))} <span className="text-muted-foreground">{FREQUENCY_LABEL[c.frequency]}</span></td>
                    <td className="p-2 text-right whitespace-nowrap">{c.isActive ? formatCurrency(perMonth(c, days)) : '—'}</td>
                    <td className="p-2 text-xs text-muted-foreground">{c.notes}</td>
                    <td className="p-2">
                      {canEdit && (
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="ghost" className="h-8 px-2 text-xs" title={c.isActive ? 'Leave out of the total for now' : 'Count it again'}
                            onClick={() => update.mutate({ id: c.id, data: { isActive: !c.isActive } })}>
                            {c.isActive ? 'Pause' : 'Resume'}
                          </Button>
                          <Button size="icon" variant="ghost" className="h-8 w-8" title="Edit"
                            onClick={() => { setAdding(null); setEditing({ id: c.id, draft: { name: c.name, category: c.category, amount: String(Number(c.amount)), frequency: c.frequency, notes: c.notes ?? '' } }) }}>
                            <Edit2 className="h-3.5 w-3.5" />
                          </Button>
                          <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" title="Remove" onClick={() => setRemoving(c)}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
            </tbody>
            {s && items.length > 0 && (
              <tfoot>
                <tr className="border-t font-semibold">
                  <td colSpan={3} className="p-2 text-right">Total per month</td>
                  <td className="p-2 text-right">{formatCurrency(s.monthly)}</td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            )}
          </table>
        </CardContent>
      </Card>

      {s && <CalendarCard s={s} canEdit={canEdit} onSaved={refresh} />}

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => { if (!o) setRemoving(null) }}
        title="Remove cost?"
        description={removing ? `"${removing.name}" will be removed from the shop costs. Use Pause instead to leave it out for now.` : ''}
        confirmLabel="Remove"
        variant="destructive"
        isLoading={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing.id)}
      />
    </div>
  )
}

/** What running the shop costs per month / day / hour / minute, and per machine hour (in the rate of every machine that carries shop cost). */
export function OverheadSummary({ s }: { s: ShopOverhead }) {
  const tile = (label: string, value: string, hint?: string, strong?: boolean) => (
    <div className={`rounded-lg border p-3 ${strong ? 'border-primary/40 bg-primary/5' : 'bg-card'}`}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 font-bold ${strong ? 'text-xl text-primary' : 'text-lg'}`}>{value}</p>
      {hint && <p className="mt-0.5 text-2xs text-muted-foreground">{hint}</p>}
    </div>
  )
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
        {tile('Per year', formatCurrency(s.yearly))}
        {tile('Per month', formatCurrency(s.monthly))}
        {tile('Per day', formatCurrency(s.perDay), `${s.workingDaysPerMonth} working days / month`)}
        {tile('Per hour', formatCurrency(s.perHour), `${s.hoursPerDay} h / day`)}
        {tile('Per minute', `₹${s.perMinute.toFixed(2)}`)}
        {tile('Per machine hour', s.perMachineHour !== null ? formatCurrency(s.perMachineHour) : '—',
          s.perMachineHour !== null ? `₹${s.perMachineMinute!.toFixed(2)}/min · in each machine's hour rate` : 'No machine carries shop cost', true)}
      </div>
      {s.perMachineHour !== null && s.monthly > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Your {s.machineCount} machines that carry shop cost give {s.machineHoursPerMonth.toLocaleString()} productive hours a month, so each machine hour carries{' '}
          {formatCurrency(s.monthly)} ÷ {s.machineHoursPerMonth.toLocaleString()} = {formatCurrency(s.perMachineHour)} of these costs.
          It is part of each such machine's hour rate, so quotes charge it through the part's machine time — no separate overhead.
        </p>
      )}
      {s.byCategory.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {s.byCategory.map(c => (
            <Badge key={c.category} variant="outline" className="font-normal">
              {SHOP_COST_CATEGORY_LABEL[c.category] ?? c.category}: <span className="ml-1 font-semibold">{formatCurrency(c.monthly)}</span>/month
              {s.monthly > 0 && <span className="ml-1 text-muted-foreground">({Math.round((c.monthly / s.monthly) * 100)}%)</span>}
            </Badge>
          ))}
        </div>
      )}
    </div>
  )
}

/** "What do 3 days / 45 minutes / 2 machine hours cost?" */
function CostCalculator({ s }: { s: ShopOverhead }) {
  const [qty, setQty] = useState('1')
  const [unit, setUnit] = useState<'day' | 'hour' | 'minute' | 'month' | 'machineHour' | 'machineMinute'>('day')
  const rate = { day: s.perDay, hour: s.perHour, minute: s.perMinute, month: s.monthly, machineHour: s.perMachineHour ?? 0, machineMinute: s.perMachineMinute ?? 0 }[unit]
  return (
    <Card>
      <CardContent className="flex flex-wrap items-center gap-2 p-3 text-sm">
        <span className="text-muted-foreground">Shop cost of</span>
        <Input className="h-9 w-24" type="number" min="0" step="any" value={qty} onChange={e => setQty(e.target.value)} />
        <select className={`${selectCls} w-40`} value={unit} onChange={e => setUnit(e.target.value as typeof unit)}>
          <option value="month">month(s)</option>
          <option value="day">working day(s)</option>
          <option value="hour">hour(s)</option>
          <option value="minute">minute(s)</option>
          <option value="machineHour">machine hour(s)</option>
          <option value="machineMinute">machine minute(s)</option>
        </select>
        <span className="text-muted-foreground">=</span>
        <span className="text-lg font-bold">{formatCurrency((Number(qty) || 0) * rate)}</span>
      </CardContent>
    </Card>
  )
}

/** Working days a month and hours a day — the per-day / per-hour figures use them. */
function CalendarCard({ s, canEdit, onSaved }: { s: ShopOverhead; canEdit: boolean; onSaved: () => void }) {
  const [days, setDays] = useState(String(s.workingDaysPerMonth))
  const [hours, setHours] = useState(String(s.hoursPerDay))
  useEffect(() => { setDays(String(s.workingDaysPerMonth)); setHours(String(s.hoursPerDay)) }, [s.workingDaysPerMonth, s.hoursPerDay])
  const save = useMutation({
    mutationFn: () => financeApi.updateShopCalendar({ shopWorkingDaysPerMonth: days, shopHoursPerDay: hours }),
    onSuccess: () => { onSaved(); toast({ title: 'Shop calendar saved' }) },
    onError: (e: unknown) => toast({ title: 'Could not save', description: apiMessage(e), variant: 'destructive' }),
  })
  const changed = days !== String(s.workingDaysPerMonth) || hours !== String(s.hoursPerDay)
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><CalendarDays className="h-4 w-4" />Shop calendar</CardTitle>
        <CardDescription>Used to turn the monthly total into per day, per hour and per minute.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-end gap-3">
        <FormField label="Working days a month"><Input className="w-32" type="number" min="1" max="31" value={days} disabled={!canEdit} onChange={e => setDays(e.target.value)} /></FormField>
        <FormField label="Hours a working day"><Input className="w-32" type="number" min="1" max="24" step="0.5" value={hours} disabled={!canEdit} onChange={e => setHours(e.target.value)} /></FormField>
        {canEdit && <Button disabled={!changed || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save'}</Button>}
      </CardContent>
    </Card>
  )
}
