// Plan machines: every setup (operation) of a work order onto one or more machines, with how many pieces each
// machine makes. Opened from the work order card, the job card card and the work order board.
import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Check, Cog, Shuffle } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { productionApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { BoardOperation, TaskSummary } from '@/types/production'
import { TASK_CLOSED, errMsg, humanize, useRefreshProduction } from './boardUi'
import { workTypeOf } from '@/lib/workType'

/** '' = any machine: the first free machine of the right type takes it */
const ANY = ''
interface Plan { machines: string[]; counts: Record<string, string> }

const openTasks = (op: BoardOperation) => op.tasks.filter((t) => !TASK_CLOSED.includes(t.status))
/** Pieces of the operation that can still go anywhere (not started yet) */
const freePieces = (op: BoardOperation) => openTasks(op).reduce((s, t) => s + t.readyQty + t.waitingQty, 0)

/** The plan as it stands now: each machine with the pieces not started that it holds */
const currentPlan = (op: BoardOperation): Plan => {
  const counts: Record<string, number> = {}
  for (const t of openTasks(op)) {
    const free = t.readyQty + t.waitingQty
    if (!free) continue
    const key = t.machine?.id ?? ANY
    counts[key] = (counts[key] ?? 0) + free
  }
  const machines = Object.keys(counts)
  return { machines, counts: Object.fromEntries(machines.map((m) => [m, String(counts[m])])) }
}

const samePlan = (a: Plan, b: Plan) =>
  a.machines.length === b.machines.length && a.machines.every((m) => b.machines.includes(m) && Number(a.counts[m]) === Number(b.counts[m]))

export function PlanMachinesDialog({ woId, open, onClose, focusJobCardId }: {
  woId: string | null
  open: boolean
  onClose: () => void
  /** Opened from a job card: start on its setup */
  focusJobCardId?: string | null
}) {
  const refresh = useRefreshProduction()
  const { data: board, isLoading } = useQuery({
    queryKey: ['wo-board', woId],
    queryFn: () => productionApi.getBoard(woId!),
    enabled: open && !!woId,
  })
  const { data: queues } = useQuery({
    queryKey: ['machine-queues', 'plan'],
    queryFn: () => productionApi.getMachineQueues(),
    enabled: open,
  })

  // Only machine setups are planned onto machines (not in-house hand work or outside work)
  const ops = useMemo(() => (board?.operations ?? []).filter((o) => workTypeOf(o) === 'MACHINE' && !o.skippedAt), [board])
  const [opId, setOpId] = useState<string | null>(null)
  const [plans, setPlans] = useState<Record<string, Plan>>({})

  // Fresh plans from what is on the machines now, every time the window opens
  useEffect(() => {
    if (!open || !board) return
    setPlans(Object.fromEntries(ops.map((o) => [o.id, currentPlan(o)])))
    setOpId((cur) => cur && ops.some((o) => o.id === cur) ? cur : (focusJobCardId && ops.some((o) => o.id === focusJobCardId) ? focusJobCardId : ops[0]?.id ?? null))
  }, [open, board]) // eslint-disable-line react-hooks/exhaustive-deps

  const op = ops.find((o) => o.id === opId) ?? null
  const plan = op ? plans[op.id] : undefined
  const total = op ? freePieces(op) : 0

  // Machine tiles: the right type for this setup, with what is waiting on them
  const tiles = useMemo(() => {
    if (!op) return []
    // Highest tool pocket the setup uses: a machine needs at least that many
    const needed = Math.max(0, ...openTasks(op).map((t) => t.pocketsNeeded ?? 0), ...op.tasks.map((t) => t.pocketsNeeded ?? 0))
    return (queues?.machines ?? [])
      .map((m) => {
        const waiting = m.tasks.filter((t: TaskSummary) => !TASK_CLOSED.includes(t.status))
        return {
          ...m.machine,
          jobs: waiting.length,
          pcs: waiting.reduce((s: number, t: TaskSummary) => s + t.plannedQty, 0),
          holdsThis: openTasks(op).some((t) => t.machine?.id === m.machine.id),
          tooFewPockets: !!m.machine.pockets && needed > m.machine.pockets,
          otherType: !!op.machineType && op.machineType !== 'OTHER' && m.machine.machineType !== op.machineType,
        }
      })
      // The operation's own machine type first, then the emptiest queue
      .sort((a, b) => Number(a.tooFewPockets) - Number(b.tooFewPockets) || Number(a.otherType) - Number(b.otherType) || a.jobs - b.jobs || a.code.localeCompare(b.code))
  }, [queues, op])

  const setPlan = (next: Plan) => op && setPlans((p) => ({ ...p, [op.id]: next }))
  const sumOf = (p?: Plan) => (p ? p.machines.reduce((s, m) => s + (Number(p.counts[m]) || 0), 0) : 0)
  const evenly = (machines: string[]): Record<string, string> => {
    const base = Math.floor(total / machines.length)
    let extra = total - base * machines.length
    return Object.fromEntries(machines.map((m) => [m, String(base + (extra-- > 0 ? 1 : 0))]))
  }
  // Fewer jobs waiting → more pieces
  const byLoad = (machines: string[]): Record<string, string> => {
    const weight = machines.map((m) => 1 / (1 + (tiles.find((t) => t.id === m)?.jobs ?? 0)))
    const all = weight.reduce((s, w) => s + w, 0)
    const raw = weight.map((w) => Math.floor((w / all) * total))
    let left = total - raw.reduce((s, n) => s + n, 0)
    for (let i = 0; left > 0; i = (i + 1) % raw.length, left--) raw[i]++
    return Object.fromEntries(machines.map((m, i) => [m, String(raw[i])]))
  }

  const toggle = (id: string) => {
    if (!plan) return
    if (id === ANY) { setPlan({ machines: [ANY], counts: { [ANY]: String(total) } }); return }
    const without = plan.machines.filter((m) => m !== ANY)
    const machines = without.includes(id) ? without.filter((m) => m !== id) : [...without, id]
    setPlan({ machines, counts: machines.length ? evenly(machines) : {} })
  }

  const isValid = (o: BoardOperation, p?: Plan) => {
    const free = freePieces(o)
    if (!p || !free) return true
    return p.machines.length > 0 && sumOf(p) === free && p.machines.every((m) => Number.isInteger(Number(p.counts[m])) && Number(p.counts[m]) >= 1)
  }
  const changed = ops.filter((o) => plans[o.id] && freePieces(o) > 0 && !samePlan(plans[o.id], currentPlan(o)))
  const allValid = ops.every((o) => isValid(o, plans[o.id]))

  const save = useMutation({
    mutationFn: async () => {
      for (const o of changed) {
        const p = plans[o.id]
        try {
          await productionApi.planMachines(o.id, {
            parts: p.machines.map((m) => ({ machineId: m || null, count: Number(p.counts[m]) })),
            expectedPieceCount: freePieces(o),
          })
        } catch (e) {
          throw new Error(`${o.name ?? `Op ${o.sequence}`}: ${errMsg(e)}`)
        }
      }
    },
    onSuccess: () => {
      toast({ title: 'Machines planned', description: `${changed.length} setup${changed.length === 1 ? '' : 's'} updated. Each machine has its pieces in its queue.` })
      refresh()
      onClose()
    },
    onError: (e: Error) => { refresh(); toast({ title: 'Not all saved', description: e.message, variant: 'destructive' }) },
  })

  const machineLabel = (id: string) => (id === ANY ? 'Any machine' : tiles.find((t) => t.id === id)?.code ?? 'Machine')
  const opSummary = (o: BoardOperation) => {
    const p = plans[o.id]
    if (!freePieces(o)) return 'Nothing left to plan'
    if (!p?.machines.length) return 'No machine yet'
    return p.machines.map((m) => `${machineLabel(m)}${p.machines.length > 1 ? ` ${p.counts[m]}` : ''}`).join(' · ')
  }
  const sum = sumOf(plan)

  return (
    <Modal
      open={open}
      onOpenChange={(o) => { if (!o) onClose() }}
      title="Plan machines"
      description={board ? `${board.wo.woNo} · ${board.wo.item?.name ?? board.wo.item?.code ?? ''} · ${Number(board.wo.qty)} pieces` : undefined}
      size="xl"
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={() => save.mutate()} disabled={save.isPending || !changed.length || !allValid}>{save.isPending ? 'Saving…' : 'Save'}</Button>
      </>}
    >
      {isLoading || !board ? <MachineLoader label="Loading setups..." size="sm" /> : !ops.length ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          {board.wo.status === 'PLANNED' ? 'Release the work order first: its setups and pieces are made on release.' : 'This work order has no machine setups.'}
        </p>
      ) : (
        <div className="grid gap-4 md:grid-cols-[14rem_minmax(0,1fr)]">
          {/* Setups */}
          <div className="space-y-2">
            {ops.map((o, i) => {
              const bad = !isValid(o, plans[o.id])
              return (
                <button key={o.id} type="button" onClick={() => setOpId(o.id)}
                  className={cn('flex w-full items-start gap-3 rounded-lg border p-3 text-left transition',
                    o.id === opId ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:bg-muted/60')}>
                  <span className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold',
                    o.id === opId ? 'bg-primary text-primary-foreground' : 'bg-muted')}>{i + 1}</span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{o.name ?? `Op ${o.sequence}`}</span>
                    <span className={cn('mt-0.5 flex items-center gap-1 text-xs', bad ? 'text-destructive' : 'text-muted-foreground')}>
                      <Cog className="h-3 w-3 shrink-0" /><span className="truncate">{opSummary(o)}</span>
                    </span>
                  </span>
                </button>
              )
            })}
          </div>

          {/* Machines of the chosen setup */}
          {op && plan && (
            <div className="min-w-0 space-y-4">
              <p className="font-semibold">{op.name ?? `Op ${op.sequence}`} <span className="text-sm font-normal text-muted-foreground">
                {total} pcs to plan{op.machineType ? ` · ${humanize(op.machineType)} machines` : ''}</span></p>
              {!total ? (
                <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">All pieces of this setup have started or are done; nothing left to move.</p>
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    <Tile selected={plan.machines.includes(ANY)} onClick={() => toggle(ANY)}
                      title={<span className="inline-flex items-center gap-1.5"><Shuffle className="h-4 w-4" />Any machine</span>}
                      sub={`Every ${op.machineType ? humanize(op.machineType) + ' ' : ''}tablet shows it. The first free machine takes it.`} />
                    {tiles.map((t) => (
                      <Tile key={t.id} selected={plan.machines.includes(t.id)} onClick={() => toggle(t.id)}
                        disabled={t.tooFewPockets && !plan.machines.includes(t.id)}
                        title={<span className="inline-flex flex-wrap items-center gap-1.5">{t.code}{t.holdsThis && <span className="rounded bg-green-100 px-1.5 text-[10px] font-semibold text-green-800">now</span>}{t.otherType && <span className="rounded bg-amber-100 px-1.5 text-[10px] font-semibold text-amber-800">{humanize(t.machineType)}</span>}</span>}
                        sub={<>
                          <span className="block truncate">{t.name}</span>
                          <span className="mt-1 inline-flex items-center gap-1.5">
                            <span className={cn('h-2 w-2 rounded-full', t.status === 'RUNNING' ? 'bg-green-500' : t.status === 'BREAKDOWN' ? 'bg-red-500' : 'bg-slate-400')} />
                            {humanize(t.status)} · {t.jobs ? `${t.jobs} job${t.jobs === 1 ? '' : 's'}, ${t.pcs} pcs waiting` : 'free'}
                          </span>
                          {t.pockets ? <span className="mt-0.5 block">{t.pockets} tool pockets</span> : null}
                          {t.tooFewPockets && <span className="mt-0.5 block font-medium text-destructive">Too few pockets for this setup</span>}
                        </>} />
                    ))}
                  </div>

                  {plan.machines.length > 1 && (
                    <div className="space-y-3 rounded-lg border p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-semibold">How many each machine makes</p>
                        <div className="flex gap-1">
                          <Button type="button" size="sm" variant="outline" onClick={() => setPlan({ ...plan, counts: evenly(plan.machines) })}>Split evenly</Button>
                          <Button type="button" size="sm" variant="ghost" onClick={() => setPlan({ ...plan, counts: byLoad(plan.machines) })} title="Machines with fewer jobs waiting get more pieces">Share the work</Button>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {plan.machines.map((m) => (
                          <label key={m} className="flex items-center gap-2 rounded-md border px-3 py-2">
                            <span className="w-20 shrink-0 truncate font-mono text-sm font-semibold">{machineLabel(m)}</span>
                            <Input aria-label={`Pieces on ${machineLabel(m)}`} type="number" min="1" step="1" inputMode="numeric"
                              className="h-9 text-right tabular-nums" value={plan.counts[m] ?? ''}
                              onChange={(e) => setPlan({ ...plan, counts: { ...plan.counts, [m]: e.target.value } })} />
                            <span className="text-xs text-muted-foreground">pcs</span>
                          </label>
                        ))}
                      </div>
                      <p role="status" className={cn('text-sm', sum === total ? 'text-green-700' : 'text-destructive')}>
                        {plan.machines.map((m) => Number(plan.counts[m]) || 0).join(' + ')} = {sum}.{' '}
                        {sum === total ? 'All planned.' : sum < total ? `${total - sum} still to plan.` : `${sum - total} too many.`}
                      </p>
                    </div>
                  )}
                  {!plan.machines.length && <p className="text-sm text-destructive">Pick a machine, or Any machine.</p>}
                  {openTasks(op).some((t) => t.status === 'IN_PROGRESS' || t.status === 'PAUSED') && (
                    <p className="rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">Pieces already in process stay on their machine; only the {total} not started are planned here.</p>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}
      {changed.length > 0 && <p className="mt-3 text-xs text-muted-foreground">{changed.length} setup{changed.length === 1 ? '' : 's'} changed: Save applies all of them.</p>}
    </Modal>
  )
}

function Tile({ selected, onClick, title, sub, disabled }: { selected: boolean; onClick: () => void; title: React.ReactNode; sub: React.ReactNode; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={selected} disabled={disabled}
      className={cn('relative min-w-0 rounded-lg border p-3 text-left text-sm transition disabled:cursor-not-allowed disabled:opacity-60',
        selected ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:bg-muted/60')}>
      {selected && <Check className="absolute right-2 top-2 h-4 w-4 text-primary" />}
      <span className="block pr-5 font-semibold">{title}</span>
      <span className="mt-1 block text-xs text-muted-foreground">{sub}</span>
    </button>
  )
}
