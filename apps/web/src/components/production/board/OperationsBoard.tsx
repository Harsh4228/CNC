// "Operations" tab of the work order board: one row per operation in routing order, its totals and task cards,
// and the planner's task actions (assign, split, move pieces, merge, send / receive, override first-off).
import { useState } from 'react'
import { Cpu, GitMerge, MoveRight, PackageOpen, Scissors, ShieldAlert, Truck, UserCog } from 'lucide-react'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import type { BoardOperation, TaskSummary, WoStatus } from '@/types/production'
import { TaskCard } from './TaskCard'
import { AssignTaskDialog } from './AssignTaskDialog'
import { SplitTaskDialog } from './SplitTaskDialog'
import { MergeTasksDialog, MovePiecesDialog, siblingTasks } from './MoveMergeDialogs'
import { ReceiveFromVendorDialog, SendToVendorDialog } from './VendorDialogs'
import { OverrideFirstOffDialog } from './WorkOrderDialogs'
import { TASK_CLOSED, WO_LIVE, humanize } from './boardUi'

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
      <p className="text-[11px] text-muted-foreground">{label}</p>
    </div>
  )
}

export function OperationsBoard({ operations, woStatus, canEdit }: { operations: BoardOperation[]; woStatus: WoStatus; canEdit: boolean }) {
  const [action, setAction] = useState<{ kind: Action; task: TaskSummary } | null>(null)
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
    const items = [
      !t.isExternal && <DropdownMenuItem key="assign" onClick={() => open('assign', t)}><Cpu className="mr-2 h-4 w-4" />Assign machine / operator</DropdownMenuItem>,
      <DropdownMenuItem key="split" disabled={notStarted < 1 || t.plannedQty < 2} onClick={() => open('split', t)}><Scissors className="mr-2 h-4 w-4" />Split…</DropdownMenuItem>,
      <DropdownMenuItem key="move" disabled={!sibs.length || notStarted < 1} onClick={() => open('move', t)}><MoveRight className="mr-2 h-4 w-4" />Move pieces to another task…</DropdownMenuItem>,
      <DropdownMenuItem key="merge" disabled={!sibs.length} onClick={() => open('merge', t)}><GitMerge className="mr-2 h-4 w-4" />Merge another task into this…</DropdownMenuItem>,
      t.isExternal && <DropdownMenuSeparator key="sep-ext" />,
      t.isExternal && <DropdownMenuItem key="send" disabled={t.readyQty < 1 && t.qtyRework < 1} onClick={() => open('send', t)}><Truck className="mr-2 h-4 w-4" />Send to vendor…</DropdownMenuItem>,
      t.isExternal && <DropdownMenuItem key="receive" disabled={t.atVendorQty < 1} onClick={() => open('receive', t)}><PackageOpen className="mr-2 h-4 w-4" />Receive from vendor…</DropdownMenuItem>,
      !t.isExternal && ['PENDING', 'REQUESTED', 'REJECTED'].includes(t.firstOffStatus) && <DropdownMenuSeparator key="sep-fo" />,
      !t.isExternal && ['PENDING', 'REQUESTED', 'REJECTED'].includes(t.firstOffStatus) && (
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
          const cancelled = op.tasks.length - visible.length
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
                      {op.isExternal && <span className="inline-flex items-center gap-1 rounded-full border border-purple-200 bg-purple-50 px-2 py-0.5 text-xs font-medium text-purple-800"><Truck className="h-3 w-3" />Outsourced</span>}
                      {op.machineType && <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">{humanize(op.machineType)}</span>}
                    </div>
                    <p className={cn('mt-0.5 flex items-center gap-1.5 text-xs', s.cls)}>
                      <span className={cn('h-2 w-2 rounded-full', s.dot)} />{s.label} · {doneShare}% OK · <span className="font-mono text-muted-foreground">{op.jcNo}</span>
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Total label="planned" value={t.planned} />
                    <Total label="ready" value={t.ready} cls="text-sky-700" />
                    <Total label="in process" value={t.inProcess} cls="text-blue-700" />
                    <Total label="OK" value={t.ok} cls="text-green-700" />
                    <Total label="rejected" value={t.rejected} cls="text-red-600" />
                    {(op.isExternal || t.atVendor > 0) && <Total label="at vendor" value={t.atVendor} cls="text-purple-700" />}
                    {t.rework > 0 && <Total label="rework" value={t.rework} cls="text-amber-700" />}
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
