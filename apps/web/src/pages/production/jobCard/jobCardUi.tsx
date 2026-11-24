// Small pieces of the job card screen.
import { formatDuration } from '@/lib/utils'
import type { ActivityType } from '@/types/index'

export const errMsg = (e: unknown) =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Could not load this job card'

export function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right">{children}</span>
    </div>
  )
}

const ACTIVITY_LABELS: Record<ActivityType, string> = {
  SETUP: 'Setup',
  FIRST_PIECE: 'First piece',
  LOADING: 'Loading',
  CYCLE: 'Cycle',
  UNLOADING: 'Unloading',
  INSPECTION: 'Inspection',
  DEBURRING: 'Deburring',
  TOOL_CHANGE: 'Tool change',
  WAITING: 'Waiting',
  OTHER: 'Other',
}

const ACTIVITY_COLORS: Record<ActivityType, string> = {
  SETUP: 'bg-blue-100 text-blue-800',
  FIRST_PIECE: 'bg-purple-100 text-purple-800',
  LOADING: 'bg-cyan-100 text-cyan-800',
  CYCLE: 'bg-green-100 text-green-800',
  UNLOADING: 'bg-teal-100 text-teal-800',
  INSPECTION: 'bg-indigo-100 text-indigo-800',
  DEBURRING: 'bg-yellow-100 text-yellow-800',
  TOOL_CHANGE: 'bg-orange-100 text-orange-800',
  WAITING: 'bg-red-100 text-red-800',
  OTHER: 'bg-muted text-muted-foreground',
}

export function ActivityBadge({ activity }: { activity: ActivityType }) {
  return (
    <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium ${ACTIVITY_COLORS[activity] ?? 'bg-muted text-muted-foreground'}`}>
      {ACTIVITY_LABELS[activity] ?? activity}
    </span>
  )
}

export function fmtSec(seconds: number): string {
  if (seconds < 60) return `${seconds}s`
  return formatDuration(seconds / 60)
}
