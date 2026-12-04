// "Operations" tab of the work order board: one row per operation in routing order, its totals and task cards,
// and the planner's task actions (assign, split, move pieces, merge, send / receive, override first-off).
import { useState } from 'react'
import { CircleSlash, Cpu, FlagTriangleRight, GitMerge, MoreVertical, MoveRight, PackageOpen, PauseCircle, PlayCircle, Plus, RotateCcw, Scissors, ShieldAlert, Truck, UserCog } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useMutation } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { productionApi } from '@/lib/api'
import { AddOperationDialog, RouteReasonDialog, type RouteAction } from './RouteChangeDialogs'
import { cn } from '@/lib/utils'
import type { BoardOperation, TaskSummary, WoStatus } from '@/types/production'
import { TaskCard } from './TaskCard'
import { AssignTaskDialog } from './AssignTaskDialog'
import { SplitTaskDialog } from './SplitTaskDialog'
import { MergeTasksDialog, MovePiecesDialog, siblingTasks } from './MoveMergeDialogs'
import { ReceiveFromVendorDialog, SendToVendorDialog } from './VendorDialogs'
import { OverrideFirstOffDialog } from './WorkOrderDialogs'
import { TASK_CLOSED, WO_LIVE, errMsg, humanize, useRefreshProduction } from './boardUi'
import { WORK_KINDS, workTypeOf } from '@/lib/workType'

type Action = 'assign' | 'split' | 'move' | 'merge' | 'send' | 'receive' | 'override'

const OP_STATUS: Record<string, { label: string; cls: string; dot: string }> = {
  PENDING: { label: 'Not started', cls: 'text-muted-foreground', dot: 'bg-border' },
  ASSIGNED: { label: 'Assigned', cls: 'text-sky-700', dot: 'bg-sky-400' },
  IN_PROGRESS: { label: 'In progress', cls: 'text-blue-700', dot: 'bg-blue-500' },
  PAUSED: { label: 'Paused', cls: 'text-yellow-700', dot: 'bg-yellow-400' },
  ON_HOLD: { label: 'On hold', cls: 'text-yellow-700', dot: 'bg-yellow-400' },
  COMPLETED: { label: 'Completed', cls: 'text-green-700', dot: 'bg-green-500' },
}

function Total({ label, value, cls }: { label: string; value: number; cls?: string }) {
  return (
    <div className="min-w-[64px] rounded-md border bg-background px-2 py-1 text-center">
      <p className={cn('text-base font-bold tabular-nums leading-tight', value === 0 && 'text-muted-foreground/60', value !== 0 && cls)}>{value}</p>
      <p className="text-2xs text-muted-foreground">{label}</p>
    </div>
  )
}

export function OperationsBoard({ woId, operations, woStatus, canEdit }: { woId: string; operations: BoardOperation[]; woStatus: WoStatus; canEdit: boolean }) {
  const [action, setAction] = useState<{ kind: Action; task: TaskSummary } | null>(null)
  // Route of this work order: skip / finish after / hold / restore / add an operation (also while it is on hold)
  const routeEditable = canEdit && (WO_LIVE.includes(woStatus) || woStatus === 'ON_HOLD') && operations.some((o) => o.tasks.length)
  const [routeAction, setRouteAction] = useState<RouteAction | null>(null)
  const [adding, setAdding] = useState<{ after: BoardOperation | null } | null>(null)
  const refresh = useRefreshProduction()
  const quick = useMutation({
    mutationFn: (v: { kind: 'restore' | 'release'; op: BoardOperation }) =>
      v.kind === 'restore' ? productionApi.restoreOperation(woId, v.op.id) : productionApi.releaseOperation(woId, v.op.id),
    onSuccess: (_r, v) => { toast({ title: v.kind === 'restore' ? `${v.op.name ?? 'Operation'} is back in the route` : `${v.op.name ?? 'Operation'} released` }); refresh() },
    onError: (e) => toast({ title: 'Could not change the route', description: errMsg(e), variant: 'destructive' }),
  })
  const liveOps = operations.filter((o) => !o.skippedAt)
  const laterOf = (op: BoardOperation) => liveOps.filter((o) => o.sequence > op.sequence)
  const opMenu = (op: BoardOperation) => {
    if (!routeEditable) return null
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={`Change ${op.name ?? 'operation'} on this work order`}><MoreVertical className="h-4 w-4" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          {op.skippedAt ? (
            <DropdownMenuItem onClick={() => quick.mutate({ kind: 'restore', op })}><RotateCcw className="mr-2 h-4 w-4" />Bring back into the route</DropdownMenuItem>
          ) : (<>
            {op.heldAt
              ? <DropdownMenuItem onClick={() => quick.mutate({ kind: 'release', op })}><PlayCircle className="mr-2 h-4 w-4" />Release the hold</DropdownMenuItem>
              : <DropdownMenuItem onClick={() => setRouteAction({ kind: 'hold', op })}><PauseCircle className="mr-2 h-4 w-4" />Hold this operation…</DropdownMenuItem>}
            <DropdownMenuSeparator />
            {laterOf(op).length > 0 && (
              <DropdownMenuItem onClick={() => setRouteAction({ kind: 'finish', op })}><FlagTriangleRight className="mr-2 h-4 w-4" />Finish the order after this…</DropdownMenuItem>
            )}
            <DropdownMenuItem className="text-destructive focus:text-destructive" disabled={liveOps.length < 2} onClick={() => setRouteAction({ kind: 'skip', op })}>
              <CircleSlash className="mr-2 h-4 w-4" />Skip this operation…
            </DropdownMenuItem>
          </>)}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }
  const allTasks = operations.flatMap((o) => o.tasks)
  const live = WO_LIVE.includes(woStatus)
  const editable = canEdit && live
  const close = () => setAction(null)
  const open = (kind: Action, task: TaskSummary) => setAction({ kind, task })
  const pick = (kind: Action) => (action?.kind === kind ? action.task : null)
  const siblingsOfAction = action ? siblingTasks(action.task, allTasks) : []

  const menuFor = (t: TaskSummary) => {
    if (!editable || TASK_CLOSED.includes(t.status)) return undefined
    const notStarted = t.readyQty + t.waitingQty
    const sibs = siblingTasks(t, allTasks)
    // Only machine work goes on a machine; in-house work is taken by any operator, outside work goes to the vendor
    const onMachine = workTypeOf(t) === 'MACHINE'
    const items = [
      onMachine && <DropdownMenuItem key="assign" onClick={() => open('assign', t)}><Cpu className="mr-2 h-4 w-4" />Assign to machine(s)…</DropdownMenuItem>,
      <DropdownMenuItem key="split" disabled={notStarted < 1 || t.plannedQty < 2} onClick={() => open('split', t)}><Scissors className="mr-2 h-4 w-4" />Split…</DropdownMenuItem>,
      <DropdownMenuItem key="move" disabled={!sibs.length || notStarted < 1} onClick={() => open('move', t)}><MoveRight className="mr-2 h-4 w-4" />Move pieces to another task…</DropdownMenuItem>,
      <DropdownMenuItem key="merge" disabled={!sibs.length} onClick={() => open('merge', t)}><GitMerge className="mr-2 h-4 w-4" />Merge another task into this…</DropdownMenuItem>,
      <DropdownMenuSeparator key="sep-ext" />,
      // An in-house step can go outside this time too (some or all of its ready pieces): the routing stays as it is
      <DropdownMenuItem key="send" disabled={t.readyQty < 1 && t.qtyRework < 1} onClick={() => open('send', t)}><Truck className="mr-2 h-4 w-4" />{t.isExternal ? 'Send to vendor…' : 'Send outside (vendor)…'}</DropdownMenuItem>,
      t.isExternal && <DropdownMenuItem key="receive" disabled={t.atVendorQty < 1} onClick={() => open('receive', t)}><PackageOpen className="mr-2 h-4 w-4" />Receive from vendor…</DropdownMenuItem>,
      onMachine && ['PENDING', 'REQUESTED', 'REJECTED'].includes(t.firstOffStatus) && <DropdownMenuSeparator key="sep-fo" />,
      onMachine && ['PENDING', 'REQUESTED', 'REJECTED'].includes(t.firstOffStatus) && (
        <DropdownMenuItem key="override" className="text-destructive focus:text-destructive" onClick={() => open('override', t)}>
          <ShieldAlert className="mr-2 h-4 w-4" />Override first-off…
        </DropdownMenuItem>
      ),
    ].filter(Boolean)
    return items
  }

  if (!operations.length) {
    return (
      <div className="rounded-lg border border-dashed p-10 text-center">
        <UserCog className="mx-auto mb-2 h-8 w-8 text-muted-foreground/50" />
        <p className="font-medium">No operations yet</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {woStatus === 'PLANNED'
            ? 'Release the work order to create its operations and tasks (one task per operation with all pieces).'
            : 'This work order has no operations.'}
        </p>
      </div>
    )
  }

  return (
    <>
      {!live && woStatus !== 'PLANNED' && (
        <p className="mb-3 rounded-md border border-yellow-200 bg-yellow-50 p-3 text-sm text-yellow-800">
          {woStatus === 'ON_HOLD' ? 'The work order is on hold — resume it to change tasks.' : 'This work order is closed for changes.'}
        </p>
      )}
      <ol className="relative space-y-4">
        {operations.map((op, i) => {
          const s = OP_STATUS[op.status] ?? OP_STATUS.PENDING
          const t = op.totals
          const doneShare = t.planned ? Math.round((t.ok / t.planned) * 100) : 0
          const visible = op.tasks.filter((x) => x.status !== 'CANCELLED')
          const kind = workTypeOf(op)
          const KindIcon = WORK_KINDS[kind].icon
          const cancelled = op.tasks.length - visible.length
          if (op.skippedAt) {
            return (
              <li key={op.id} className="relative pl-10">
                {i < operations.length - 1 && <span className="absolute left-[15px] top-9 h-[calc(100%-1rem)] w-0.5 bg-border" aria-hidden />}
                <span className="absolute left-0 top-1 flex h-8 w-8 items-center justify-center rounded-full border-2 border-dashed bg-background text-xs font-bold text-muted-foreground/60">{op.sequence}</span>
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed bg-muted/10 p-3 text-sm text-muted-foreground">
                  <CircleSlash className="h-4 w-4 shrink-0" />
                  <span className="font-semibold line-through">{op.name ?? `Operation ${op.sequence}`}</span>
                  <span className="rounded-full border px-2 py-0.5 text-xs">Skipped on this order</span>
                  {op.skipReason && <span className="min-w-0 flex-1 truncate text-xs" title={op.skipReason}>· {op.skipReason}</span>}
                  {t.ok > 0 && <span className="text-xs">· {t.ok} pcs were done here</span>}
                  <span className="ml-auto">{opMenu(op)}</span>
                </div>
              </li>
            )
          }
          return (
            <li key={op.id} className="relative pl-10">
              {i < operations.length - 1 && <span className="absolute left-[15px] top-9 h-[calc(100%-1rem)] w-0.5 bg-border" aria-hidden />}
              <span className={cn('absolute left-0 top-1 flex h-8 w-8 items-center justify-center rounded-full border-2 bg-background text-xs font-bold',
                op.status === 'COMPLETED' ? 'border-green-500 text-green-700' : op.status === 'IN_PROGRESS' ? 'border-blue-500 text-blue-700' : 'border-border text-muted-foreground')}>
                {op.sequence}
              </span>
              <div className="rounded-lg border bg-muted/20 p-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold">{op.name ?? `Operation ${op.sequence}`}</h3>
                      {kind === 'OUTSIDE'
                        ? <span className="inline-flex items-center gap-1 rounded-full border border-purple-200 bg-purple-50 px-2 py-0.5 text-xs font-medium text-purple-800"><Truck className="h-3 w-3" />Outside</span>
                        : kind === 'MANUAL'
                          ? <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800"><KindIcon className="h-3 w-3" />In-house · no machine</span>
                          : <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs text-muted-foreground"><KindIcon className="h-3 w-3" />{op.machineType ? humanize(op.machineType) : 'Any machine'}</span>}
                    </div>
                    {op.heldAt && (
                      <p className="mt-1 inline-flex items-center gap-1 rounded-md border border-yellow-300 bg-yellow-50 px-2 py-0.5 text-xs font-medium text-yellow-800">
                        <PauseCircle className="h-3.5 w-3.5" />On hold{op.holdReason ? ` — ${op.holdReason}` : ''} · nothing new starts here
                      </p>
                    )}
                    <p className={cn('mt-0.5 flex items-center gap-1.5 text-xs', s.cls)}>
                      <span className={cn('h-2 w-2 rounded-full', s.dot)} />{s.label} · {doneShare}% OK · <span className="font-mono text-muted-foreground">{op.jcNo}</span>
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Total label="planned" value={t.planned} />
                    <Total label="ready to work" value={t.ready} cls="text-sky-700" />
                    <Total label="in process" value={t.inProcess} cls="text-blue-700" />
                    <Total label="OK" value={t.ok} cls="text-green-700" />
                    <Total label="rejected" value={t.rejected} cls="text-red-600" />
                    {(op.isExternal || t.atVendor > 0) && <Total label="at vendor" value={t.atVendor} cls="text-purple-700" />}
                    {t.rework > 0 && <Total label="rework" value={t.rework} cls="text-amber-700" />}
                    {opMenu(op)}
                  </div>
                </div>
                <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {visible.map((task) => <TaskCard key={task.id} task={task} menu={menuFor(task)} />)}
                  {visible.length === 0 && <p className="text-sm text-muted-foreground">No open task at this operation.</p>}
                </div>
                {cancelled > 0 && <p className="mt-2 text-xs text-muted-foreground">{cancelled} cancelled / merged task{cancelled > 1 ? 's' : ''} hidden</p>}
              </div>
            </li>
          )
        })}
      </ol>
      {routeEditable && (
        <div className="mt-3 pl-10">
          <Button type="button" variant="outline" size="sm" className="border-dashed" onClick={() => setAdding({ after: liveOps[liveOps.length - 1] ?? null })}>
            <Plus className="mr-1.5 h-4 w-4" />Add an operation to this order
          </Button>
        </div>
      )}

      <RouteReasonDialog woId={woId} action={routeAction} later={routeAction ? laterOf(routeAction.op) : []} onClose={() => setRouteAction(null)} />
      <AddOperationDialog woId={woId} open={!!adding} after={adding?.after ?? null} operations={operations} onClose={() => setAdding(null)} />
      <AssignTaskDialog task={pick('assign')} onClose={close} />
      <SplitTaskDialog task={pick('split')} onClose={close} />
      <MovePiecesDialog task={pick('move')} siblings={siblingsOfAction} onClose={close} />
      <MergeTasksDialog task={pick('merge')} siblings={siblingsOfAction} onClose={close} />
      <SendToVendorDialog task={pick('send')} onClose={close} />
      <ReceiveFromVendorDialog task={pick('receive')} onClose={close} />
      <OverrideFirstOffDialog task={pick('override')} onClose={close} />
    </>
  )
}
