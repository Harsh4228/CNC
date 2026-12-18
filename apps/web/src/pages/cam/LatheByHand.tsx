/**
 * Lathe by hand: per end, choose which tool steps to make, put them in order and give each its tool word and speed.
 * The server refuses an order that would crash (finishing before roughing, grooving before the diameter is finished).
 */
import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Play } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { camApi, type CamRouteStep, type CamStepPlan } from '@/lib/api'
import type { CamSettings } from '@/lib/camSettings'
import { apiMessage } from '@/lib/errors'
import { CamProgram } from './CamProgram'
import { LatheOptions, loadLatheExtra, type LatheExtra } from './LatheOptions'

interface Row { key: string; title: string; on: boolean; tool: string; speed: string }

export function LatheByHand({ revId, fileName, settings: base, steps }: { revId: string; fileName: string; settings: CamSettings; steps: CamRouteStep[] | null }) {
  // Parting off and live tooling are chosen here and kept in this browser; both start switched off
  const [extra, setExtra] = useState<LatheExtra>(loadLatheExtra)
  const settings: CamSettings = { ...base, lathe: { ...base.lathe, ...extra } }
  // The steps each end can make, with the tool words of the settings
  const lathe = JSON.stringify(settings.lathe)
  const { data, isLoading, error } = useQuery({
    queryKey: ['cam-lathe-steps', revId, lathe, settings.useDrawingTolerance],
    queryFn: () => camApi.latheByHand(revId, settings, {}),
  })
  const [rows, setRows] = useState<Record<'A' | 'B', Row[]>>({ A: [], B: [] })
  useEffect(() => {
    if (!data) return
    const of = (end: 'A' | 'B') => (data.setups.find(s => s.end === end)?.steps ?? []).map(s => ({ key: s.key, title: s.title, on: true, tool: s.tool, speed: '' }))
    setRows({ A: of('A'), B: of('B') })
  }, [data])

  const make = useMutation({
    mutationFn: () => {
      const plan: CamStepPlan = {}
      for (const end of ['A', 'B'] as const) {
        plan[end] = rows[end].filter(r => r.on).map(r => ({ key: r.key, tool: r.tool || undefined, speed: r.speed ? Number(r.speed) : undefined }))
      }
      return camApi.latheByHand(revId, settings, plan)
    },
    onError: (e) => toast({ title: 'Could not make the code', description: apiMessage(e), variant: 'destructive' }),
  })

  const update = (end: 'A' | 'B', i: number, patch: Partial<Row>) => { setRows(r => ({ ...r, [end]: r[end].map((x, j) => (j === i ? { ...x, ...patch } : x)) })); make.reset() }
  const move = (end: 'A' | 'B', i: number, by: number) => {
    setRows((r) => { const list = [...r[end]]; list.splice(i + by, 0, ...list.splice(i, 1)); return { ...r, [end]: list } })
    make.reset()
  }

  // The options stay on screen while the model is read or a refusal is shown, so a refused value can be corrected
  const options = <LatheOptions extra={extra} onChange={(e) => { setExtra(e); make.reset() }} />
  if (isLoading) return <div className="space-y-4">{options}<p className="text-sm text-muted-foreground">Reading the model…</p></div>
  if (error || !data) return <div className="space-y-4">{options}<Alert variant="destructive"><AlertDescription>{apiMessage(error)}</AlertDescription></Alert></div>

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Lathe: choose which tool steps to make at each end, their order, and the tool and speed of each. The cutting values (depth, feed, stock) are the settings on the left.
        Centre drill and drill come after the rough face and before the bore. Finishing must come after roughing, grooves, undercuts, face grooves, threads and live tool holes after the finishing of their side, and parting off is always last: the code refuses another order.
      </p>
      {options}
      {(['A', 'B'] as const).map(end => (
        <div key={end} className="rounded-md border p-3">
          <p className="mb-2 text-sm font-semibold">End {end}</p>
          {rows[end].length === 0 ? <p className="text-sm text-muted-foreground">Nothing to cut at this end.</p> : (
            <ol className="divide-y">
              {rows[end].map((r, i) => (
                <li key={r.key} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <label className="flex min-w-48 flex-1 items-center gap-2"><input type="checkbox" checked={r.on} onChange={e => update(end, i, { on: e.target.checked })} />{r.title}</label>
                  <Input aria-label={`${r.title} tool`} className="h-8 w-24" value={r.tool} maxLength={5} onChange={e => update(end, i, { tool: e.target.value.toUpperCase() })} />
                  <Input aria-label={`${r.title} speed`} className="h-8 w-28" type="number" min={10} placeholder={r.key.startsWith('THREAD') || r.key.startsWith('LIVE') || r.key.endsWith('DRILL') ? 'rpm: auto' : 'm/min: auto'} value={r.speed} onChange={e => update(end, i, { speed: e.target.value })} />
                  <Button size="icon" variant="ghost" aria-label="Move up" disabled={i === 0} onClick={() => move(end, i, -1)}><ArrowUp className="h-4 w-4" /></Button>
                  <Button size="icon" variant="ghost" aria-label="Move down" disabled={i === rows[end].length - 1} onClick={() => move(end, i, 1)}><ArrowDown className="h-4 w-4" /></Button>
                </li>
              ))}
            </ol>
          )}
        </div>
      ))}
      <Button disabled={make.isPending} onClick={() => make.mutate()}><Play className="mr-2 h-4 w-4" />{make.isPending ? 'Making the code…' : 'Make lathe code from these steps'}</Button>

      {make.data && (
        <>
          <Alert variant="destructive"><AlertDescription>Check this code on the control&apos;s graphics and dry run it before cutting metal.</AlertDescription></Alert>
          {make.data.setups.map(s => (
            <div key={s.end} className="space-y-2">
              <p className="text-sm"><b>End {s.end}</b> · about {s.minutes} min</p>
              <CamProgram key={s.code} code={s.code} notes={s.notes} steps={steps} controller="FANUC" fileName={`${fileName}-lathe-${s.end}.nc`} programNo={`${fileName}-L${s.end}`} />
            </div>
          ))}
        </>
      )}
    </div>
  )
}
