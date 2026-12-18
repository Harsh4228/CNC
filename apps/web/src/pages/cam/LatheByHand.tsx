/**
 * Operations step, lathe: per end, choose which tool steps to make, put them in order and give each its tool word and speed.
 * The server refuses an order that would crash (finishing before roughing, grooving before the diameter is finished).
 * Part-off, live tooling and the other lathe options are in the Setup step (the same `extra` is shared); the code made
 * here is shown in the Code step. Saved lists work for the lathe too: the plan and the options are kept together.
 */
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Play } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { camApi, type CamResult, type CamStepPlan } from '@/lib/api'
import type { CamSettings } from '@/lib/camSettings'
import { applyPlan, planOf } from '@/lib/camWorkspace'
import { apiMessage } from '@/lib/errors'
import { Fold, Help, Hint, Panel } from './CamUi'
import type { LatheExtra } from './LatheOptions'
import { OperationLists } from './OperationLists'

interface Row { key: string; title: string; on: boolean; tool: string; speed: string }
type LathePayload = CamSettings & { plan: CamStepPlan }

export function LatheByHand({ revId, settings: base, extra, onExtra, onMade, onReset }: {
  revId: string; settings: CamSettings; extra: LatheExtra; onExtra: (e: LatheExtra) => void
  /** The code made, and "the code on screen is out of date" */
  onMade: (r: CamResult) => void; onReset: () => void
}) {
  const settings: CamSettings = { ...base, lathe: { ...base.lathe, ...extra } }
  // The steps each end can make, with the tool words of the settings
  const lathe = JSON.stringify(settings.lathe)
  const { data, isLoading, error } = useQuery({
    queryKey: ['cam-lathe-steps', revId, lathe, settings.useDrawingTolerance],
    queryFn: () => camApi.latheByHand(revId, settings, {}),
  })
  const [rows, setRows] = useState<Record<'A' | 'B', Row[]>>({ A: [], B: [] })
  const [end, setEnd] = useState<'A' | 'B'>('A')
  // A loaded list whose options differ is applied once the steps are read again with those options
  const pending = useRef<CamStepPlan | null>(null)
  useEffect(() => {
    if (!data) return
    const of = (e: 'A' | 'B') => (data.setups.find(s => s.end === e)?.steps ?? []).map(s => ({ key: s.key, title: s.title, on: true, tool: s.tool, speed: '' }))
    const plan = pending.current
    pending.current = null
    setRows({ A: applyPlan(of('A'), plan?.A), B: applyPlan(of('B'), plan?.B) })
  }, [data])

  const make = useMutation({
    mutationFn: () => camApi.latheByHand(revId, settings, planOf(rows)),
    onSuccess: onMade,
    onError: (e) => toast({ title: 'Could not make the code', description: apiMessage(e), variant: 'destructive' }),
  })
  const touched = () => { make.reset(); onReset() }
  const update = (i: number, patch: Partial<Row>) => { setRows(r => ({ ...r, [end]: r[end].map((x, j) => (j === i ? { ...x, ...patch } : x)) })); touched() }
  const move = (i: number, by: number) => {
    setRows((r) => { const list = [...r[end]]; list.splice(i + by, 0, ...list.splice(i, 1)); return { ...r, [end]: list } })
    touched()
  }

  const load = (p: unknown) => {
    const saved = p as Partial<LathePayload>
    const next: LatheExtra = {
      partOff: { ...extra.partOff, ...saved.lathe?.partOff }, live: { ...extra.live, ...saved.lathe?.live }, liveMill: { ...extra.liveMill, ...saved.lathe?.liveMill }, faceMill: { ...extra.faceMill, ...saved.lathe?.faceMill }, liveTap: { ...extra.liveTap, ...saved.lathe?.liveTap }, barFeed: { ...extra.barFeed, ...saved.lathe?.barFeed }, subSpindle: { ...extra.subSpindle, ...saved.lathe?.subSpindle }, drill: { ...extra.drill, ...saved.lathe?.drill },
      faceGroove: { ...extra.faceGroove, ...saved.lathe?.faceGroove }, profileGroove: { ...extra.profileGroove, ...saved.lathe?.profileGroove },
      zero: { A: { ...extra.zero.A, ...saved.lathe?.zero?.A }, B: { ...extra.zero.B, ...saved.lathe?.zero?.B } },
    }
    const plan = saved.plan ?? {}
    const changed = JSON.stringify({ ...base.lathe, ...next }) !== lathe
    if (changed) pending.current = plan
    setRows(r => ({ A: applyPlan(r.A, plan.A), B: applyPlan(r.B, plan.B) }))
    if (changed) onExtra(next)
    touched()
  }

  const lists = (
    <OperationLists revId={revId} kind="LATHE" current={data && rows.A.concat(rows.B).some(r => r.on) ? { ...settings, plan: planOf(rows) } satisfies LathePayload : null} onLoad={load} />
  )
  if (isLoading) return <LoadingSpinner />
  if (error || !data) return <Alert variant="destructive"><AlertDescription>{apiMessage(error)}</AlertDescription></Alert>

  const list = rows[end]
  return (
    <div className="min-w-0 space-y-4">
      <Panel title="Lathe steps" help="Per end of the part: which cuts to make, in which order, with which tool and speed. Depth, feed and stock come from Setup."
        aside={<div role="group" aria-label="End of the part" className="flex rounded-md border p-0.5">
          {(['A', 'B'] as const).map(e => (
            <button key={e} type="button" aria-pressed={end === e} onClick={() => setEnd(e)}
              className={`min-h-9 rounded px-3 text-sm font-medium ${end === e ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}>End {e} ({rows[e].filter(r => r.on).length})</button>
          ))}
        </div>}>
        {list.length === 0 ? <Hint>Nothing to cut at end {end}.</Hint> : (
          <ol className="space-y-2">
            {list.map((r, i) => (
              <li key={r.key} className={`rounded-md border bg-background p-2 text-sm ${r.on ? '' : 'opacity-60'}`}>
                <div className="flex items-center gap-2">
                  <label className="flex min-h-9 min-w-0 flex-1 items-center gap-2 font-medium"><input type="checkbox" checked={r.on} onChange={e => update(i, { on: e.target.checked })} /><span className="truncate">{r.title}</span></label>
                  <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
                  <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Move down" disabled={i === list.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
                </div>
                {r.on && (
                  <div className="mt-1 flex flex-wrap items-center gap-2 pl-6">
                    <Input aria-label={`${r.title} tool`} title="Tool word, for example T0101" className="h-9 w-24" value={r.tool} maxLength={5} onChange={e => update(i, { tool: e.target.value.toUpperCase() })} />
                    <Input aria-label={`${r.title} speed`} className="h-9 w-32" type="number" min={10} placeholder={r.key.startsWith('THREAD') || r.key.startsWith('LIVE') || r.key.endsWith('DRILL') ? 'rpm: auto' : 'm/min: auto'} value={r.speed} onChange={e => update(i, { speed: e.target.value })} />
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button disabled={make.isPending} onClick={() => make.mutate()}><Play className="mr-2 h-4 w-4" />{make.isPending ? 'Making the code…' : 'Make lathe code from these steps'}</Button>
          <Help text="Finishing must come after roughing. Grooves, undercuts, face grooves, threads and live tool holes come after the finishing of their side. Parting off is always last. The code is refused for any other order." />
        </div>
      </Panel>
      <Fold title="Saved lists" summary="keep, copy to another model, templates">{lists}</Fold>
    </div>
  )
}
