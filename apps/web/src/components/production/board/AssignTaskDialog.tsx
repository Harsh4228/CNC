// Assign a task: one or more machines (of the operation's machine type) picked as cards, with the pieces each one
// makes and the place in the queue. No operator is named here: the operator signed in at the machine takes the next
// job from its queue. Any machine can be picked whatever its state (running, breakdown, maintenance…): the task joins its queue.
import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Check, Lock } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { productionApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { TaskSummary } from '@/types/production'
import { MachineStatusDot, TASK_CLOSED, errMsg, humanize, useRefreshProduction } from './boardUi'

type Focus = 'all' | 'machine'

/** Machine states where nothing can run right now: the task still goes into the queue */
const DOWN = ['BREAKDOWN', 'MAINTENANCE', 'OFFLINE']

export function AssignTaskDialog({ task, focus = 'all', onClose }: {
  task: TaskSummary | null
  /** machine queues: "Move to another machine" */
  focus?: Focus
  onClose: () => void
}) {
  const refresh = useRefreshProduction()
  const [selected, setSelected] = useState<string[]>([])
  const [counts, setCounts] = useState<Record<string, string>>({})
  const [front, setFront] = useState(false)

  // Pieces that can still go anywhere: the ones not started (all of them before the task starts)
  const total = task ? task.readyQty + task.waitingQty : 0
  const started = task?.status === 'IN_PROGRESS' || task?.status === 'PAUSED'
  const currentId = task?.machine?.id ?? ''
  useEffect(() => {
    setSelected(currentId ? [currentId] : [])
    setCounts(currentId ? { [currentId]: String(total) } : {})
    setFront(false)
  }, [task]) // eslint-disable-line react-hooks/exhaustive-deps

  const { data: queues, isLoading: loadingMachines } = useQuery({
    queryKey: ['machine-queues', 'assign', 'all'],
    queryFn: () => productionApi.getMachineQueues(),
    enabled: !!task,
  })
  // Machine cards: every active machine with what already waits on it; the operation's own type first
  const usualType = task?.machineType && task.machineType !== 'OTHER' ? task.machineType : null
  const tiles = useMemo(() => (queues?.machines ?? [])
    .map((m) => {
      const waiting = m.tasks.filter((t) => !TASK_CLOSED.includes(t.status) && t.id !== task?.id)
      const needed = task?.pocketsNeeded ?? 0
      return { ...m.machine, jobs: waiting.length, pcs: waiting.reduce((s, t) => s + t.plannedQty, 0), tooFewPockets: !!m.machine.pockets && needed > m.machine.pockets, otherType: !!usualType && m.machine.machineType !== usualType }
    })
    .sort((a, b) => Number(a.tooFewPockets) - Number(b.tooFewPockets) || Number(a.otherType) - Number(b.otherType) || a.jobs - b.jobs || a.code.localeCompare(b.code)), [queues, task, usualType])

  // Several machines whenever machines are being chosen and pieces are still free to move
  const canSplit = total > 1
  const multi = selected.length > 1
  const sum = selected.reduce((s, m) => s + (Number(counts[m]) || 0), 0)
  const countsOk = !multi || (sum === total && selected.every((m) => Number.isInteger(Number(counts[m])) && Number(counts[m]) >= 1))
  // A started task keeps its pieces in process on its machine: that card stays chosen
  const machinesOk = !started || selected.includes(currentId)
  const machineChanged = !!task && (selected[0] ?? '') !== currentId

  const evenly = (ms: string[]): Record<string, string> => {
    const base = Math.floor(total / ms.length)
    let extra = total - base * ms.length
    return Object.fromEntries(ms.map((m) => [m, String(base + (extra-- > 0 ? 1 : 0))]))
  }
  // Fewer jobs waiting → more pieces
  const byLoad = (ms: string[]): Record<string, string> => {
    const weight = ms.map((m) => 1 / (1 + (tiles.find((t) => t.id === m)?.jobs ?? 0)))
    const all = weight.reduce((s, w) => s + w, 0)
    const raw = weight.map((w) => Math.floor((w / all) * total))
    let left = total - raw.reduce((s, n) => s + n, 0)
    for (let i = 0; left > 0; i = (i + 1) % raw.length, left--) raw[i]++
    return Object.fromEntries(ms.map((m, i) => [m, String(raw[i])]))
  }

  const toggle = (id: string) => {
    if (started && id === currentId) return
    let next: string[]
    if (!canSplit || (started && !selected.includes(currentId))) next = selected.includes(id) ? [] : [id]
    else next = selected.includes(id) ? selected.filter((m) => m !== id) : [...selected, id]
    setSelected(next)
    setCounts(next.length > 1 ? evenly(next) : next.length ? { [next[0]]: String(total) } : {})
  }

  const save = useMutation({
    mutationFn: async () => {
      const t = task!
      if (multi) {
        await productionApi.distributeTask(t.id, {
          parts: selected.map((m) => ({ machineId: m, count: Number(counts[m]) })),
          expectedPieceCount: total,
        })
        return
      }
      const machineId = selected[0] ?? ''
      // A task not started that moves machine is free again for whoever signs in at the new one
      await productionApi.assignTask(t.id, { machineId: machineId || null, ...(!started && machineChanged && { operatorId: null }) })
      if (front && machineId) await productionApi.reorderMachineQueue(machineId, [t.id])
    },
    onSuccess: () => {
      const down = selected.map((m) => tiles.find((t) => t.id === m)).filter((m) => m && DOWN.includes(m.status))
      toast({
        title: multi ? `${task?.taskNo} split onto ${selected.length} machines` : `${task?.taskNo} assigned`,
        description: [
          multi ? 'Each machine has its pieces at the end of its queue.' : selected.length ? undefined : 'No machine — the task stays in the Unassigned list',
          down.length ? `${down.map((m) => m!.code).join(', ')} ${down.length === 1 ? 'is' : 'are'} not available now — the work waits in the queue.` : undefined,
        ].filter(Boolean).join(' ') || undefined,
      })
      refresh()
      onClose()
    },
    onError: (e) => toast({ title: 'Could not assign the task', description: errMsg(e), variant: 'destructive' }),
  })

  const title = focus === 'machine' ? 'Move to another machine' : 'Assign machine'
  const codeOf = (id: string) => tiles.find((t) => t.id === id)?.code ?? task?.machine?.code ?? 'Machine'
  const left = total - sum

  return (
    <Modal open={!!task} onOpenChange={(o) => { if (!o) onClose() }} title={`${title} — ${task?.taskNo ?? ''}`} size="lg"
      description={task ? `Op ${task.sequence}${task.operationName ? ` · ${task.operationName}` : ''} · ${task.plannedQty} pcs${task.machineType ? ` · needs a ${humanize(task.machineType)} machine` : ''}` : undefined}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={() => save.mutate()} disabled={save.isPending || !countsOk || !machinesOk}>{save.isPending ? 'Saving…' : 'Save'}</Button>
      </>}>
      <div className="space-y-4">
        {(
          <FormField
            label={canSplit ? 'Machines — pick one, or several to split the pieces' : 'Machine'}
            hint={started
              ? `Started: ${task?.machine?.code ?? 'its machine'} keeps the pieces in process. Pick more machines to share out the ${total} pcs not started yet.`
              : `All machines are shown${usualType ? `, ${humanize(usualType)} machines first; others are marked with their type` : ''}. Busy or stopped machines can be picked too: the task waits in their queue.`}
          >
            {loadingMachines ? <MachineLoader label="Loading machines..." size="sm" /> : (
              <div className="space-y-3">
                <div className="grid max-h-[22rem] grid-cols-1 gap-2 overflow-y-auto p-0.5 sm:grid-cols-2 lg:grid-cols-3">
                  {tiles.map((m) => {
                    const on = selected.includes(m.id)
                    const locked = (started && m.id === currentId) || (m.tooFewPockets && !selected.includes(m.id))
                    const down = DOWN.includes(m.status)
                    return (
                      <button key={m.id} type="button" onClick={() => toggle(m.id)} aria-pressed={on} disabled={locked}
                        title={m.tooFewPockets ? `${m.code} has ${m.pockets} tool pockets; this setup uses pocket ${task?.pocketsNeeded}` : undefined}
                        className={cn('relative min-w-0 rounded-lg border p-3 text-left text-sm transition disabled:cursor-default', m.tooFewPockets && 'opacity-60',
                          on ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:border-primary/40 hover:bg-muted/60')}>
                        <span className={cn('absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded border',
                          on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background')}>
                          {locked && !m.tooFewPockets ? <Lock className="h-3 w-3" /> : on && <Check className="h-3.5 w-3.5" />}
                        </span>
                        <span className="flex items-center gap-1.5 pr-6 font-mono font-semibold">
                          {m.code}
                          {m.id === currentId && <span className="rounded bg-green-100 px-1.5 font-sans text-[10px] font-semibold text-green-800">now</span>}
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-muted-foreground">{m.name}{m.otherType && <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] font-semibold text-amber-800">{humanize(m.machineType)}</span>}</span>
                        <span className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <MachineStatusDot status={m.status} />
                          <span className="text-xs text-muted-foreground">
                            · {m.jobs ? `${m.jobs} job${m.jobs === 1 ? '' : 's'}, ${m.pcs} pcs in queue` : 'queue empty'}
                          </span>
                        </span>
                        {m.pockets ? <span className="mt-1 block text-xs text-muted-foreground">{m.pockets} tool pockets</span> : null}
                        {m.tooFewPockets && <span className="mt-1 block text-xs font-medium text-destructive">Setup uses pocket {task?.pocketsNeeded}: not enough pockets</span>}
                        {down && on && <span className="mt-1.5 block text-xs font-medium text-amber-700">Not available now — waits in its queue</span>}
                      </button>
                    )
                  })}
                  {!tiles.length && (
                    <p className="col-span-full rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                      No active machine
                    </p>
                  )}
                </div>
                {!started && selected.length === 0 && (
                  <p className="text-sm text-muted-foreground">No machine chosen — the task stays in the Unassigned list.</p>
                )}
                {!machinesOk && <p className="text-sm text-destructive">Keep {task?.machine?.code} chosen: pieces are in process there.</p>}

                {multi && (
                  <div className="space-y-3 rounded-lg border p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold">How many pieces each machine makes</p>
                      <div className="flex gap-1">
                        <Button type="button" size="sm" variant="outline" onClick={() => setCounts(evenly(selected))}>Split evenly</Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => setCounts(byLoad(selected))} title="Machines with fewer jobs waiting get more pieces">Share by load</Button>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {selected.map((m) => (
                        <label key={m} className="flex items-center gap-2 rounded-md border px-3 py-2">
                          <span className="w-24 shrink-0 truncate font-mono text-sm font-semibold">{codeOf(m)}</span>
                          <Input aria-label={`Pieces on ${codeOf(m)}`} type="number" min="1" step="1" inputMode="numeric"
                            className="h-9 text-right tabular-nums" value={counts[m] ?? ''}
                            onChange={(e) => setCounts((c) => ({ ...c, [m]: e.target.value }))} />
                          <span className="text-xs text-muted-foreground">pcs</span>
                        </label>
                      ))}
                    </div>
                    <p role="status" className={cn('text-sm', countsOk ? 'text-green-700' : 'text-destructive')}>
                      {selected.map((m) => Number(counts[m]) || 0).join(' + ')} = {sum} of {total} pcs
                      {left > 0 ? ` · ${left} still to place` : left < 0 ? ` · ${-left} too many` : ' ✓'}
                    </p>
                  </div>
                )}
              </div>
            )}
          </FormField>
        )}
        {!multi && selected.length === 1 && !started && (
          <FormField label="Place in the machine's queue">
            <div className="grid grid-cols-2 gap-2">
              {[{ v: false, l: machineChanged ? 'End of the queue' : 'Keep its place' }, { v: true, l: 'First in the queue' }].map((o) => (
                <button key={o.l} type="button" onClick={() => setFront(o.v)}
                  className={cn('rounded-md border px-3 py-2 text-sm font-medium', front === o.v ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-muted')}>
                  {o.l}
                </button>
              ))}
            </div>
          </FormField>
        )}
      </div>
    </Modal>
  )
}
