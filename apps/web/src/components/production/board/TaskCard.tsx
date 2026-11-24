// One task = some pieces of a lot at one operation, on one machine, by one operator. Used on the work order
// board and the machine queues; the parent supplies the action menu items.
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Cpu, MoreVertical, Truck, User, CalendarClock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn, formatDate } from '@/lib/utils'
import type { TaskSummary } from '@/types/production'
import { FirstOffBadge, PriorityBadge, QtyBar, TaskStatusBadge, isWoOverdue, humanize } from './boardUi'
import { Hand } from 'lucide-react'
import { workTypeOf } from '@/lib/workType'
import { useT } from '@/lib/i18n'

export function TaskCard({ task, menu, showWo, toolbar, className }: {
  task: TaskSummary
  /** DropdownMenuItem elements; no menu when empty */
  menu?: ReactNode
  /** Machine queues: WO, item, operation, due, priority */
  showWo?: boolean
  /** Extra buttons in the footer (e.g. move up / down) */
  toolbar?: ReactNode
  className?: string
}) {
  const t = useT()
  const done = task.qtyOk
  const closed = task.status === 'DONE' || task.status === 'CANCELLED'
  const overdue = isWoOverdue(task.dueDate, task.woStatus)
  return (
    <div className={cn(
      'rounded-lg border bg-card p-3 shadow-sm transition-shadow hover:shadow',
      task.status === 'IN_PROGRESS' && 'border-blue-300 ring-1 ring-blue-200',
      task.status === 'PAUSED' && 'border-yellow-300',
      closed && 'opacity-70',
      className,
    )}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-sm font-semibold">{task.taskNo}</span>
            <TaskStatusBadge status={task.status} />
            {task.isExternal && (
              <span className="inline-flex items-center gap-1 rounded-full border border-purple-200 bg-purple-50 px-2 py-0.5 text-xs font-medium text-purple-800">
                <Truck className="h-3 w-3" />{t('Outsourced')}
              </span>
            )}
          </div>
          {showWo && (
            <div className="mt-1 text-sm">
              <Link to={`/production/work-orders/${task.woId}`} className="font-mono font-medium text-primary hover:underline">{task.woNo}</Link>
              <span className="text-muted-foreground"> · {task.itemCode ?? ''}</span>
              <p className="truncate text-xs text-muted-foreground" title={task.itemName ?? undefined}>{task.itemName}</p>
              <p className="text-xs font-medium">Op {task.sequence}{task.operationName ? ` · ${task.operationName}` : ''}</p>
            </div>
          )}
        </div>
        {menu && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={`Actions for ${task.taskNo}`}><MoreVertical className="h-4 w-4" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">{menu}</DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      <div className="mt-2 space-y-1 text-sm">
        {task.isExternal ? (
          <div className="flex items-center gap-1.5"><Truck className="h-3.5 w-3.5 text-muted-foreground" />
            {task.vendor?.name ? <span className="font-medium">{task.vendor.name}</span> : <span className="text-amber-700">{t('No vendor yet')}</span>}
          </div>
        ) : workTypeOf(task) === 'MANUAL' ? (
          <div className="flex items-center gap-1.5"><Hand className="h-3.5 w-3.5 text-emerald-700" />
            <span className="font-medium text-emerald-800">{t('In-house')}</span><span className="text-muted-foreground">· {t('no machine')}</span>
          </div>
        ) : (
          <div className="flex items-center gap-1.5"><Cpu className="h-3.5 w-3.5 text-muted-foreground" />
            {task.machine ? <span className="font-medium">{task.machine.code}{task.machine.name ? <span className="font-normal text-muted-foreground"> · {task.machine.name}</span> : null}</span>
              : <span className="font-medium text-amber-700">{t('Unassigned')}</span>}
          </div>
        )}
        {!task.isExternal && (
          <div className="flex items-center gap-1.5"><User className="h-3.5 w-3.5 text-muted-foreground" />
            {task.operator?.name ? <span>{task.operator.name}</span> : <span className="text-muted-foreground">{workTypeOf(task) === 'MANUAL' ? t('Any operator takes it') : t('Any operator at the machine')}</span>}
          </div>
        )}
        {showWo && task.dueDate && (
          <div className="flex items-center gap-1.5 text-xs">
            <CalendarClock className="h-3.5 w-3.5 text-muted-foreground" />
            <span className={cn(overdue && 'font-semibold text-red-600')}>{t('Due {date}', { date: formatDate(task.dueDate) })}{overdue ? ` (${t('overdue')})` : ''}</span>
            <PriorityBadge priority={task.priority} className="ml-auto" />
          </div>
        )}
      </div>

      <div className="mt-2">
        <div className="mb-1 flex items-baseline justify-between text-xs">
          <span><span className="font-semibold text-sky-700">{task.readyQty}</span> {t('ready')}</span>
          <span><span className="font-semibold text-green-700">{done}</span> {t('done')}{task.qtyRejected ? <> · <span className="font-semibold text-red-600">{task.qtyRejected}</span> {t('rej')}</> : null}</span>
          <span className="font-semibold">{t('{n} pcs', { n: task.plannedQty })}</span>
        </div>
        <QtyBar ok={done} rejected={task.qtyRejected} total={task.plannedQty} />
        {(task.inProcessQty > 0 || task.waitingQty > 0 || task.atVendorQty > 0 || task.qtyRework > 0) && (
          <p className="mt-1 text-xs text-muted-foreground">
            {[
              task.inProcessQty ? t('{n} in process', { n: task.inProcessQty }) : '',
              task.waitingQty ? t('{n} waiting for previous op', { n: task.waitingQty }) : '',
              task.atVendorQty ? t('{n} at vendor', { n: task.atVendorQty }) : '',
              task.qtyRework ? t('{n} rework', { n: task.qtyRework }) : '',
            ].filter(Boolean).join(' · ')}
          </p>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {!task.isExternal && <FirstOffBadge status={task.firstOffStatus} />}
        {showWo && task.machineType && <span className="text-xs text-muted-foreground">{humanize(task.machineType)}</span>}
        {toolbar && <div className="ml-auto flex items-center gap-1">{toolbar}</div>}
      </div>
    </div>
  )
}
