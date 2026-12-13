/** Put the setups into the item's route: a new step each, or the time of a step that is already there. */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { useMachineTypes } from '@/hooks/useMachineTypes'
import { camApi, masterApi, type CamRouteStep } from '@/lib/api'
import { apiMessage } from '@/lib/errors'

export interface CamSetupRow { key: string; label: string; minutes: number; lathe: boolean }
interface Choice { use: boolean; stepId: string; operationId: string; machineType: string; minutes: string }
interface Operation { id: string; name: string; operationType: string }

const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm'

export function CamRoute({ revId, rows, route }: { revId: string; rows: CamSetupRow[]; route: CamRouteStep[] }) {
  const qc = useQueryClient()
  const { types, label } = useMachineTypes()
  const [choices, setChoices] = useState<Record<string, Partial<Choice>>>({})
  const { data: operations = [], isLoading, error } = useQuery({
    queryKey: ['operations-all'],
    queryFn: () => masterApi.getOperations({ pageSize: 200 }).then((r: { items?: Operation[] }) => r?.items ?? []),
  })
  const machining = operations.filter(o => o.operationType === 'MACHINING')

  const defaultType = (lathe: boolean) => (lathe ? ['LATHE', 'TURNING_CENTER'] : ['VMC']).find(c => types.some(t => t.code === c)) ?? ''
  const of = (row: CamSetupRow): Choice => ({
    use: true, stepId: '', operationId: '', machineType: defaultType(row.lathe), minutes: String(row.minutes), ...choices[row.key],
  })
  const set = (key: string, patch: Partial<Choice>) => setChoices(c => ({ ...c, [key]: { ...c[key], ...patch } }))
  const chosen = rows.filter(r => of(r).use)
  const missing = chosen.some(r => !of(r).stepId && !of(r).operationId) || chosen.some(r => !(Number(of(r).minutes) >= 0) || of(r).minutes === '')

  const update = useMutation({
    mutationFn: () => camApi.addToRoute(revId, {
      steps: chosen.map(r => {
        const c = of(r)
        return c.stepId
          ? { stepId: c.stepId, cycleTimeMin: Number(c.minutes) }
          : { operationId: c.operationId, machineType: c.machineType || null, cycleTimeMin: Number(c.minutes), notes: `${r.label} — from CAM` }
      }),
    }),
    onSuccess: () => {
      // Every row now exists in the route: untick them so a second click does not add them again
      setChoices(c => Object.fromEntries(rows.map(r => [r.key, { ...c[r.key], use: false }])))
      qc.invalidateQueries({ queryKey: ['cam-model', revId] })
      qc.invalidateQueries({ queryKey: ['routings'] })
      qc.invalidateQueries({ queryKey: ['routing'] })
      toast({ title: 'Route updated', description: 'It is back in Draft — approve it again under Master → Routings.' })
    },
    onError: (e) => toast({ title: 'Route not updated', description: apiMessage(e), variant: 'destructive' }),
  })

  const machineSteps = route.filter(s => s.workType !== 'MANUAL' && s.workType !== 'OUTSIDE' && !s.isExternal)

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-sm font-semibold">Route now</h3>
        {route.length === 0
          ? <p className="text-sm text-muted-foreground">This item has no route steps yet.</p>
          : (
            <ol className="text-sm">
              {route.map(s => <li key={s.id}>{s.sequence}. {s.operationName ?? 'Step'} {s.machineType && <span className="text-muted-foreground">· {label(s.machineType)}</span>} {s.cycleTimeMin !== null && <span className="text-muted-foreground">· {Number(s.cycleTimeMin)} min</span>}</li>)}
            </ol>
          )}
      </div>
      {!isLoading && (error
        ? <p className="text-sm text-destructive">Operations could not be loaded: {apiMessage(error)}</p>
        : machining.length === 0 && <p className="text-sm text-amber-700">To add a new step, first make a machining operation under Master → Operations.</p>)}
      <div className="space-y-3">
        {rows.map(r => {
          const c = of(r)
          return (
            <div key={r.key} className="rounded-md border p-3">
              <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={c.use} onChange={e => set(r.key, { use: e.target.checked })} /> {r.label}</label>
              {c.use && (
                <div className="mt-2 grid gap-2 sm:grid-cols-4">
                  <select aria-label={`${r.label}: route step`} className={selectClass} value={c.stepId} onChange={e => set(r.key, { stepId: e.target.value })}>
                    <option value="">Add as a new step</option>
                    {machineSteps.map(s => <option key={s.id} value={s.id}>Set time of {s.sequence}. {s.operationName ?? 'Step'}</option>)}
                  </select>
                  {!c.stepId && (
                    <>
                      <select aria-label={`${r.label}: operation`} className={selectClass} value={c.operationId} onChange={e => set(r.key, { operationId: e.target.value })}>
                        <option value="">Operation…</option>
                        {machining.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
                      </select>
                      <select aria-label={`${r.label}: machine type`} className={selectClass} value={c.machineType} onChange={e => set(r.key, { machineType: e.target.value })}>
                        <option value="">Any machine</option>
                        {types.map(t => <option key={t.code} value={t.code}>{t.name}</option>)}
                      </select>
                    </>
                  )}
                  <div className="flex items-center gap-2">
                    <Input aria-label={`${r.label}: machining minutes`} className="h-9" type="number" step="any" min={0} value={c.minutes} onChange={e => set(r.key, { minutes: e.target.value })} />
                    <span className="text-sm text-muted-foreground">min</span>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">Other steps are not changed. New steps go before the inspection step. The times are estimates of cutting only.</p>
        <Button disabled={!chosen.length || missing || update.isPending} onClick={() => update.mutate()}>{update.isPending ? 'Updating…' : 'Update route'}</Button>
      </div>
    </div>
  )
}
