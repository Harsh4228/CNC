import { BadgeCheck, Clock, ShieldAlert, ShieldCheck, ShieldX } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { FirstOffStatus, TaskStatus } from '@/types/production'
import { FIRST_OFF_LABEL, FIRST_OFF_TONE, PRIORITY_TONE, TASK_STATUS_LABEL, TASK_STATUS_TONE } from './taskUi'

export function TaskStatusBadge({ status, className }: { status: TaskStatus; className?: string }) {
  return (
    <span key={status} className={cn('app-state-enter inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide', TASK_STATUS_TONE[status], className)}>
      {status === 'IN_PROGRESS' && <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />}
      {TASK_STATUS_LABEL[status]}
    </span>
  )
}

const FIRST_OFF_ICON: Record<FirstOffStatus, typeof ShieldCheck> = {
  NOT_REQUIRED: ShieldCheck, PENDING: ShieldAlert, REQUESTED: Clock, APPROVED: BadgeCheck,
  REJECTED: ShieldX, OVERRIDDEN: ShieldCheck, REUSED: ShieldCheck,
}

/** Hidden for NOT_REQUIRED unless `showNotRequired` */
export function FirstOffBadge({ status, className, showNotRequired }: { status: FirstOffStatus; className?: string; showNotRequired?: boolean }) {
  if (status === 'NOT_REQUIRED' && !showNotRequired) return null
  const Icon = FIRST_OFF_ICON[status]
  return (
    <span key={status} className={cn('app-state-enter inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold', FIRST_OFF_TONE[status], className)}>
      <Icon className="h-3.5 w-3.5" />{FIRST_OFF_LABEL[status]}
    </span>
  )
}

export function PriorityBadge({ priority }: { priority: string }) {
  if (!priority || priority === 'NORMAL') return null
  return <span className={cn('rounded border px-2 py-0.5 text-xs font-bold', PRIORITY_TONE[priority] ?? '')}>{priority}</span>
}
