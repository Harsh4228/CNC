import { cn } from '@/lib/utils'
import type { FirstOffStatus, TaskStatus } from '@/types/production'

const PILL = 'inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold'

const FIRST_OFF: Record<FirstOffStatus, { label: string; className: string; hint: string }> = {
  NOT_REQUIRED: { label: 'No first-off', className: 'border-border bg-muted text-muted-foreground', hint: 'This step needs no first-off approval' },
  PENDING: { label: 'First-off pending', className: 'border-orange-200 bg-orange-50 text-orange-800', hint: 'The operator has not asked for a first-off yet' },
  REQUESTED: { label: 'Waiting for QC', className: 'border-amber-300 bg-amber-100 text-amber-900', hint: 'First piece made; QC has to approve it' },
  APPROVED: { label: 'First-off OK', className: 'border-green-200 bg-green-100 text-green-800', hint: 'First piece approved by QC' },
  REJECTED: { label: 'First-off rejected', className: 'border-red-200 bg-red-100 text-red-800', hint: 'QC rejected the first piece; the operator corrects the setup and asks again' },
  OVERRIDDEN: { label: 'First-off overridden', className: 'border-purple-200 bg-purple-100 text-purple-800', hint: 'Cleared by a supervisor without QC' },
  REUSED: { label: 'Setup reused', className: 'border-teal-200 bg-teal-100 text-teal-800', hint: 'Same setup as the machine\'s previous task, already approved' },
}

/** First-off state of a task, in plain words */
export function FirstOffBadge({ status, className }: { status: FirstOffStatus | null | undefined; className?: string }) {
  if (!status) return null
  const c = FIRST_OFF[status] ?? { label: status, className: 'border-border bg-muted text-muted-foreground', hint: '' }
  return <span className={cn(PILL, c.className, className)} title={c.hint}>{c.label}</span>
}

const TASK: Record<TaskStatus, { label: string; className: string }> = {
  OPEN: { label: 'Open · no machine', className: 'border-border bg-muted text-foreground' },
  ASSIGNED: { label: 'Assigned', className: 'border-blue-200 bg-blue-100 text-blue-800' },
  IN_PROGRESS: { label: 'In progress', className: 'border-sky-200 bg-sky-100 text-sky-800' },
  PAUSED: { label: 'Paused', className: 'border-yellow-200 bg-yellow-100 text-yellow-800' },
  DONE: { label: 'Done', className: 'border-green-200 bg-green-100 text-green-800' },
  CANCELLED: { label: 'Cancelled', className: 'border-border bg-muted text-muted-foreground' },
}

/** Status of a task (lot_tasks) */
export function TaskStatusBadge({ status, className }: { status: TaskStatus; className?: string }) {
  const c = TASK[status] ?? { label: status, className: 'border-border bg-muted text-muted-foreground' }
  return <span className={cn(PILL, c.className, className)}>{c.label}</span>
}

/** "12 min", "2 h 05 min", "3 d 4 h" since `iso` */
export function waitingFor(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '—'
  const min = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000))
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h} h ${String(min % 60).padStart(2, '0')} min`
  return `${Math.floor(h / 24)} d ${h % 24} h`
}
