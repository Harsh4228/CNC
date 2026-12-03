import { format } from 'date-fns'
import { ArrowRight, Calendar, Cpu, Layers, Wrench } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { TaskSummary } from '@/types/production'
import { FirstOffBadge, PriorityBadge, TaskStatusBadge } from './TaskBadges'

interface Props {
  task: TaskSummary
  /** next = the big "do this next" card; running = my running / paused task; row = compact */
  variant?: 'next' | 'running' | 'row'
  showMachine?: boolean
  onOpen: () => void
  /** Extra button(s) on the right (e.g. Take) */
  action?: React.ReactNode
}

const due = (iso: string | null) => (iso ? format(new Date(iso), 'dd MMM') : null)

/** A task in the operator's lists: WO, item, operation, pieces ready / total, due, first-off, status. */
export function TaskCard({ task: t, variant = 'row', showMachine, onOpen, action }: Props) {
  const done = t.qtyOk + t.qtyRejected
  const pct = t.plannedQty ? Math.round((t.qtyOk / t.plannedQty) * 100) : 0
  const overdue = !!t.dueDate && new Date(t.dueDate).getTime() < Date.now() - 86_400_000

  if (variant === 'row') {
    return (
      <div className="flex items-center gap-3 rounded-xl border bg-card p-3 shadow-sm">
        <button type="button" onClick={onOpen} className="flex min-h-[3.5rem] min-w-0 flex-1 items-center gap-3 text-left">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono font-semibold">{t.woNo}</span>
              <TaskStatusBadge status={t.status} />
              <FirstOffBadge status={t.firstOffStatus} />
              <PriorityBadge priority={t.priority} />
            </div>
            <p className="truncate font-medium">{t.itemName ?? t.itemCode}
              <span className="ml-2 text-sm text-muted-foreground">Op {t.sequence} {t.operationName ?? ''}</span>
            </p>
            {showMachine && t.machineType && <p className="text-xs text-muted-foreground">{t.machineType.replace(/_/g, ' ')}</p>}
          </div>
          <div className="shrink-0 text-right">
            <p className="text-lg font-bold tabular-nums">{t.readyQty}<span className="text-sm font-normal text-muted-foreground">/{t.plannedQty}</span></p>
            <p className="text-xs text-muted-foreground">ready to work</p>
            {t.dueDate && <p className={cn('text-xs', overdue ? 'font-semibold text-red-600' : 'text-muted-foreground')}>due {due(t.dueDate)}</p>}
          </div>
        </button>
        {action}
      </div>
    )
  }

  const isRunning = t.status === 'IN_PROGRESS'
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        'w-full rounded-xl border-2 bg-card p-4 text-left shadow-sm transition-all active:scale-[0.99]',
        variant === 'running' ? (isRunning ? 'border-emerald-400' : 'border-amber-400') : 'border-primary/60 ring-2 ring-primary/20',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            {variant === 'next' && <span className="rounded bg-primary px-2 py-0.5 text-xs font-bold text-primary-foreground">NEXT</span>}
            <span className="font-mono text-lg font-bold">{t.woNo}</span>
            <TaskStatusBadge status={t.status} />
            <FirstOffBadge status={t.firstOffStatus} />
            <PriorityBadge priority={t.priority} />
          </div>
          <p className="truncate text-lg font-semibold">{t.itemName ?? t.itemCode}
            {t.itemName && t.itemCode && <span className="ml-2 font-mono text-sm font-normal text-muted-foreground">{t.itemCode}</span>}
          </p>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-sm text-muted-foreground">
            <span className="font-medium text-foreground"><Wrench className="mr-1 inline h-3.5 w-3.5" />Op {t.sequence} {t.operationName ?? ''}</span>
            {showMachine && t.machine && <span><Cpu className="mr-1 inline h-3.5 w-3.5" />{t.machine.code ?? t.machine.name}</span>}
            {t.lotNo && <span><Layers className="mr-1 inline h-3.5 w-3.5" />{t.lotNo}</span>}
            {t.dueDate && (
              <span className={cn(overdue && 'font-semibold text-red-600')}><Calendar className="mr-1 inline h-3.5 w-3.5" />Due {due(t.dueDate)}</span>
            )}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-3xl font-bold tabular-nums text-foreground">{t.readyQty}<span className="text-base text-muted-foreground">/{t.plannedQty}</span></p>
          <p className="text-xs text-muted-foreground">pieces ready to work</p>
          {t.waitingQty > 0 && <p className="text-xs text-muted-foreground">{t.waitingQty} waiting</p>}
        </div>
      </div>
      <div className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-muted">
        <div className="bg-emerald-500" style={{ width: `${pct}%` }} />
        <div className="bg-red-500" style={{ width: `${t.plannedQty ? (t.qtyRejected / t.plannedQty) * 100 : 0}%` }} />
        <div className="bg-sky-400" style={{ width: `${t.plannedQty ? (t.inProcessQty / t.plannedQty) * 100 : 0}%` }} />
      </div>
      <div className="mt-1.5 flex items-center justify-between text-xs">
        <span className="text-muted-foreground">{t.qtyOk} OK · {t.qtyRejected} rejected · {Math.max(t.plannedQty - done, 0)} to do</span>
        <span className={cn('flex items-center gap-1 font-semibold', variant === 'running' ? (isRunning ? 'text-emerald-700' : 'text-amber-700') : 'text-primary')}>
          {variant === 'running' ? (isRunning ? 'Tap to continue' : 'Tap to resume') : 'Open'} <ArrowRight className="h-3 w-3" />
        </span>
      </div>
    </button>
  )
}
