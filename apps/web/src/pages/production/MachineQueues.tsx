import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Cpu, ExternalLink, Inbox, RefreshCw, ArrowRightLeft } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { Button } from '@/components/ui/button'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { productionApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { cn } from '@/lib/utils'
import type { MachineQueues as Queues, TaskSummary } from '@/types/production'
import { TaskCard } from '@/components/production/board/TaskCard'
import { AssignTaskDialog } from '@/components/production/board/AssignTaskDialog'
import { useActiveMachines } from '@/components/production/board/pickers'
import { MachineStatusDot, errMsg, humanize, useRefreshProduction } from '@/components/production/board/boardUi'
import { useT } from '@/lib/i18n'

const ALL = '__all__'

/**
 * Production → Machine queues: one column per machine with its tasks in run order, plus the OPEN tasks nobody
 * has a machine for yet. The planner reorders a queue, or moves a task to another machine;
 * operators take the next job from their machine's queue on the tablet.
 */
export default function MachineQueues() {
  const t = useT()
  const navigate = useNavigate()
  const refresh = useRefreshProduction()
  const { can } = usePermissions()
  const canEdit = can('production.edit')
  const [machineType, setMachineType] = useState(ALL)
  const [hideEmpty, setHideEmpty] = useState(false)
  const [dialog, setDialog] = useState<{ task: TaskSummary; focus: 'all' | 'machine' } | null>(null)

  const { data, isLoading, isFetching, refetch } = useQuery<Queues>({
    queryKey: ['machine-queues', machineType],
    queryFn: () => productionApi.getMachineQueues(machineType === ALL ? undefined : machineType),
    refetchInterval: 15_000,
  })
  const { data: machines = [] } = useActiveMachines()
  const types = useMemo(() => [...new Set(machines.map((m) => m.machineType))].sort(), [machines])

  const reorder = useMutation({
    mutationFn: ({ machineId, taskIds }: { machineId: string; taskIds: string[] }) => productionApi.reorderMachineQueue(machineId, taskIds),
    onSuccess: () => refresh(),
    onError: (e) => toast({ title: t('Could not change the order'), description: errMsg(e), variant: 'destructive' }),
  })

  const move = (machineId: string, tasks: TaskSummary[], index: number, delta: -1 | 1) => {
    const ids = tasks.map((t) => t.id)
    const j = index + delta
    if (j < 0 || j >= ids.length) return
    ;[ids[index], ids[j]] = [ids[j], ids[index]]
    reorder.mutate({ machineId, taskIds: ids })
  }

  const columns = (data?.machines ?? []).filter((c) => !hideEmpty || c.tasks.length > 0)
  const unassigned = data?.unassigned ?? []

  const menu = (task: TaskSummary, onMachine: boolean) => canEdit ? [
    !onMachine && <DropdownMenuItem key="a" onClick={() => setDialog({ task, focus: 'all' })}><Cpu className="mr-2 h-4 w-4" />Assign machine…</DropdownMenuItem>,
    onMachine && <DropdownMenuItem key="m" disabled={task.status === 'IN_PROGRESS' || task.status === 'PAUSED'} onClick={() => setDialog({ task, focus: 'machine' })}><ArrowRightLeft className="mr-2 h-4 w-4" />Move to another machine…</DropdownMenuItem>,
    <DropdownMenuSeparator key="s" />,
    <DropdownMenuItem key="w" onClick={() => navigate(`/production/work-orders/${task.woId}`)}><ExternalLink className="mr-2 h-4 w-4" />{t('Open work order board')}</DropdownMenuItem>,
  ].filter(Boolean) : [
    <DropdownMenuItem key="w" onClick={() => navigate(`/production/work-orders/${task.woId}`)}><ExternalLink className="mr-2 h-4 w-4" />{t('Open work order board')}</DropdownMenuItem>,
  ]

  const chip = (value: string, label: string) => (
    <button key={value} type="button" onClick={() => setMachineType(value)}
      className={cn('rounded-full border px-3 py-1 text-sm font-medium transition-colors', machineType === value ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted')}>
      {label}
    </button>
  )

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('Machine queues')}
        description="What runs next on every machine. Reorder a queue, or move a task to another machine. Operators pick their next job from the machine's queue."
        breadcrumbs={[{ label: t('Production') }, { label: t('Machine queues') }]}
        actions={<Button variant="outline" onClick={() => refetch()} disabled={isFetching}><RefreshCw className={cn('mr-2 h-4 w-4', isFetching && 'animate-spin')} />{t('Refresh')}</Button>}
      />

      <div className="flex flex-wrap items-center gap-2">
        {chip(ALL, t('All machine types'))}
        {types.map((t) => chip(t, humanize(t)))}
        <label className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
          <input type="checkbox" checked={hideEmpty} onChange={(e) => setHideEmpty(e.target.checked)} className="h-4 w-4" />
          {t('Hide machines with an empty queue')}
        </label>
      </div>

      {isLoading ? (
        <MachineLoader label={t('Loading machine queues...')} className="min-h-[calc(100dvh-18rem)]" />
      ) : (
        <div className="flex gap-4 overflow-x-auto pb-4">
          {/* Unassigned: OPEN tasks without a machine */}
          <section className="flex w-80 shrink-0 flex-col rounded-lg border-2 border-dashed border-amber-300 bg-amber-50/40">
            <header className="border-b border-amber-200 p-3">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold text-amber-900">{t('Unassigned')}</h2>
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">{unassigned.length}</span>
              </div>
              <p className="text-xs text-amber-800/80">{t('Open tasks without a machine — most urgent first')}</p>
            </header>
            <div className="flex-1 space-y-2 overflow-y-auto p-2" style={{ maxHeight: '70vh' }}>
              {unassigned.length === 0
                ? <p className="p-4 text-center text-sm text-muted-foreground">Nothing waiting for a machine.</p>
                : unassigned.map((t) => <TaskCard key={t.id} task={t} showWo menu={menu(t, false)} />)}
            </div>
          </section>

          {columns.map(({ machine, tasks }) => (
            <section key={machine.id} className="flex w-80 shrink-0 flex-col rounded-lg border bg-muted/30">
              <header className="border-b bg-background p-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="truncate font-semibold" title={machine.name}>{machine.code}</h2>
                  <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold">{tasks.length}</span>
                </div>
                <p className="truncate text-xs text-muted-foreground">{machine.name} · {humanize(machine.machineType)}</p>
                <div className="mt-1 flex items-center justify-between">
                  <MachineStatusDot status={machine.status} />
                  <span className="text-xs text-muted-foreground">{tasks.reduce((s, t) => s + Math.max(0, t.plannedQty - t.qtyOk - t.qtyRejected), 0)} pcs to do</span>
                </div>
              </header>
              <div className="flex-1 space-y-2 overflow-y-auto p-2" style={{ maxHeight: '70vh' }}>
                {tasks.length === 0 ? (
                  <div className="flex flex-col items-center gap-1 p-6 text-center text-sm text-muted-foreground">
                    <Inbox className="h-6 w-6 opacity-40" />{t('Queue empty — assign a task from Unassigned.')}
                  </div>
                ) : tasks.map((task, i) => (
                  <div key={task.id} className="relative">
                    <span className="absolute -left-1 -top-1 z-10 flex h-5 w-5 items-center justify-center rounded-full bg-foreground text-2xs font-bold text-background">{i + 1}</span>
                    <TaskCard task={task} showWo menu={menu(task, true)}
                      toolbar={canEdit && tasks.length > 1 ? (<>
                        <Button size="icon" variant="outline" className="h-7 w-7" aria-label={t('Move up')} disabled={i === 0 || reorder.isPending}
                          onClick={() => move(machine.id, tasks, i, -1)}><ArrowUp className="h-3.5 w-3.5" /></Button>
                        <Button size="icon" variant="outline" className="h-7 w-7" aria-label={t('Move down')} disabled={i === tasks.length - 1 || reorder.isPending}
                          onClick={() => move(machine.id, tasks, i, 1)}><ArrowDown className="h-3.5 w-3.5" /></Button>
                      </>) : undefined} />
                  </div>
                ))}
              </div>
            </section>
          ))}

          {!columns.length && (
            <div className="flex w-80 shrink-0 items-center justify-center rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              {hideEmpty ? 'No machine has a task queued.' : 'No active machine of this type.'}
            </div>
          )}
        </div>
      )}

      <AssignTaskDialog task={dialog?.task ?? null} focus={dialog?.focus} onClose={() => setDialog(null)} />
    </div>
  )
}
