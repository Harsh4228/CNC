// Shared look of the planner screens (work order board, machine queues): badges, colours, piece-state icons and
// the query keys every action refreshes. One place, so a status looks the same on every screen.
import { useQueryClient } from '@tanstack/react-query'
import { Check, X, RotateCcw, Circle, Hourglass, Play, Truck, Minus, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { translate } from '@/lib/i18n'
import type { FirstOffStatus, TaskPieceState, TaskStatus, WoPriority, WoStatus } from '@/types/production'

/** The API's message (AppError / validation), else a generic text */
export const errMsg = (e: unknown): string => {
  const err = e as { response?: { data?: { message?: string; errors?: { message?: string }[] } }; message?: string }
  return err?.response?.data?.message || err?.response?.data?.errors?.[0]?.message || err?.message || 'Something went wrong'
}

/** Task actions are accepted only while the work order is live */
export const WO_LIVE: WoStatus[] = ['RELEASED', 'IN_PROGRESS']
export const TASK_CLOSED: TaskStatus[] = ['DONE', 'CANCELLED']

export const MACHINE_TYPES = [
  'VMC', 'HMC', 'VTL', 'LATHE', 'TURNING_CENTER', 'TURN_MILL', 'MILLING', 'BORING', 'DRILLING', 'TAPPING',
  'GRINDING', 'EDM', 'WIRE_CUT', 'SAWING', 'WELDING', 'INSPECTION', 'OTHER',
] as const

/** VMC, TURNING_CENTER → "Turning center" (in the person's language when it has the word) */
export const humanize = (s: string | null | undefined) => {
  if (!s) return ''
  if (s.length <= 4 && s === s.toUpperCase()) return s
  const words = s.replace(/_/g, ' ').toLowerCase()
  const english = words.charAt(0).toUpperCase() + words.slice(1)
  // Dictionaries use Title Case for machine types ("Turning Center"); try both forms
  const title = english.replace(/\b\w/g, c => c.toUpperCase())
  const tr = translate(title)
  return tr !== title ? tr : translate(english)
}

const pill = 'inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium'

// ── First-off ────────────────────────────────────────────────────────────────

const FIRST_OFF: Record<FirstOffStatus, { label: string; cls: string }> = {
  NOT_REQUIRED: { label: 'First-off not required', cls: 'border-border bg-muted text-muted-foreground' },
  PENDING: { label: 'First-off pending', cls: 'border-amber-200 bg-amber-50 text-amber-800' },
  REQUESTED: { label: 'First-off requested', cls: 'border-blue-200 bg-blue-50 text-blue-800' },
  APPROVED: { label: 'First-off approved', cls: 'border-green-200 bg-green-50 text-green-800' },
  REJECTED: { label: 'First-off rejected', cls: 'border-red-200 bg-red-50 text-red-800' },
  OVERRIDDEN: { label: 'First-off overridden', cls: 'border-purple-200 bg-purple-50 text-purple-800' },
  REUSED: { label: 'First-off reused', cls: 'border-teal-200 bg-teal-50 text-teal-800' },
}

export function FirstOffBadge({ status, className }: { status: FirstOffStatus; className?: string }) {
  const s = FIRST_OFF[status] ?? FIRST_OFF.PENDING
  return <span className={cn(pill, s.cls, className)}>{translate(s.label)}</span>
}

// ── Task / WO status, priority ───────────────────────────────────────────────

const TASK_STATUS: Record<TaskStatus, { label: string; cls: string }> = {
  OPEN: { label: 'Not assigned', cls: 'border-border bg-card text-foreground' },
  ASSIGNED: { label: 'Assigned', cls: 'border-sky-200 bg-sky-50 text-sky-800' },
  IN_PROGRESS: { label: 'Running', cls: 'border-blue-300 bg-blue-100 text-blue-800' },
  PAUSED: { label: 'Paused', cls: 'border-yellow-200 bg-yellow-50 text-yellow-800' },
  DONE: { label: 'Done', cls: 'border-green-200 bg-green-50 text-green-800' },
  CANCELLED: { label: 'Cancelled', cls: 'border-border bg-muted text-muted-foreground line-through' },
}

export function TaskStatusBadge({ status, className }: { status: TaskStatus; className?: string }) {
  const s = TASK_STATUS[status] ?? TASK_STATUS.OPEN
  return <span className={cn(pill, s.cls, className)}>{translate(s.label)}</span>
}

const WO_STATUS: Record<WoStatus, { label: string; cls: string }> = {
  PLANNED: { label: 'Planned', cls: 'border-orange-200 bg-orange-50 text-orange-800' },
  RELEASED: { label: 'Released', cls: 'border-sky-200 bg-sky-50 text-sky-800' },
  IN_PROGRESS: { label: 'In progress', cls: 'border-blue-300 bg-blue-100 text-blue-800' },
  ON_HOLD: { label: 'On hold', cls: 'border-yellow-300 bg-yellow-50 text-yellow-800' },
  COMPLETED: { label: 'Completed', cls: 'border-green-200 bg-green-50 text-green-800' },
  CLOSED: { label: 'Closed', cls: 'border-border bg-muted text-muted-foreground' },
  CANCELLED: { label: 'Cancelled', cls: 'border-red-200 bg-red-50 text-red-700' },
}

export function WoStatusBadge({ status, className }: { status: string; className?: string }) {
  const s = WO_STATUS[status as WoStatus] ?? { label: humanize(status), cls: 'border-border bg-muted text-muted-foreground' }
  return <span className={cn(pill, s.cls, className)}>{translate(s.label)}</span>
}

const PRIORITY: Record<WoPriority, { label: string; cls: string }> = {
  URGENT: { label: 'Urgent', cls: 'border-red-300 bg-red-100 text-red-800' },
  HIGH: { label: 'High', cls: 'border-orange-200 bg-orange-50 text-orange-800' },
  NORMAL: { label: 'Normal', cls: 'border-border bg-muted text-muted-foreground' },
  LOW: { label: 'Low', cls: 'border-border bg-card text-muted-foreground' },
}

export function PriorityBadge({ priority, className }: { priority: string; className?: string }) {
  const s = PRIORITY[priority as WoPriority] ?? PRIORITY.NORMAL
  return <span className={cn(pill, s.cls, className)}>{translate(s.label)}</span>
}

const MACHINE_STATUS: Record<string, { label: string; dot: string }> = {
  RUNNING: { label: 'Running', dot: 'bg-green-500' },
  IDLE: { label: 'Idle', dot: 'bg-slate-400' },
  BREAKDOWN: { label: 'Breakdown', dot: 'bg-red-500' },
  MAINTENANCE: { label: 'Maintenance', dot: 'bg-amber-500' },
  OFFLINE: { label: 'Offline', dot: 'bg-gray-300' },
}

export function MachineStatusDot({ status }: { status: string | null | undefined }) {
  const s = MACHINE_STATUS[status ?? ''] ?? { label: humanize(status) || 'Unknown', dot: 'bg-gray-300' }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span className={cn('h-2 w-2 rounded-full', s.dot)} />{translate(s.label)}
    </span>
  )
}

// ── Piece states (matrix, piece pickers) ─────────────────────────────────────

export const PIECE_STATE: Record<TaskPieceState, { label: string; icon: LucideIcon; cls: string }> = {
  OK: { label: 'OK', icon: Check, cls: 'bg-green-100 text-green-700 border-green-200' },
  REJECTED: { label: 'Rejected', icon: X, cls: 'bg-red-100 text-red-700 border-red-200' },
  REWORK: { label: 'Rework', icon: RotateCcw, cls: 'bg-amber-100 text-amber-700 border-amber-200' },
  IN_PROCESS: { label: 'In process', icon: Circle, cls: 'bg-blue-100 text-blue-700 border-blue-200' },
  WAITING: { label: 'Waiting', icon: Hourglass, cls: 'bg-muted text-muted-foreground border-border' },
  READY: { label: 'Ready', icon: Play, cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  AT_VENDOR: { label: 'At vendor', icon: Truck, cls: 'bg-purple-100 text-purple-700 border-purple-200' },
  REJECTED_EARLIER: { label: 'Rejected earlier', icon: Minus, cls: 'bg-card text-muted-foreground border-border' },
}

export function PieceStateIcon({ state, className }: { state: TaskPieceState; className?: string }) {
  const s = PIECE_STATE[state] ?? PIECE_STATE.WAITING
  const Icon = s.icon
  return <Icon className={cn('h-3.5 w-3.5', state === 'IN_PROCESS' && 'fill-current', className)} aria-label={s.label} />
}

export function PieceStateLegend({ className }: { className?: string }) {
  const order: TaskPieceState[] = ['OK', 'REJECTED', 'REWORK', 'IN_PROCESS', 'READY', 'WAITING', 'AT_VENDOR', 'REJECTED_EARLIER']
  return (
    <div className={cn('flex flex-wrap gap-2 text-xs', className)}>
      {order.map((st) => (
        <span key={st} className={cn('inline-flex items-center gap-1 rounded border px-1.5 py-0.5', PIECE_STATE[st].cls)}>
          <PieceStateIcon state={st} />{PIECE_STATE[st].label}
        </span>
      ))}
    </div>
  )
}

// ── Small bits ───────────────────────────────────────────────────────────────

/** Stacked bar: OK (green) and rejected (red) of the total */
export function QtyBar({ ok, rejected = 0, total, className }: { ok: number; rejected?: number; total: number; className?: string }) {
  const pct = (n: number) => (total > 0 ? Math.min(100, (n / total) * 100) : 0)
  return (
    <div className={cn('flex h-2 w-full overflow-hidden rounded-full bg-muted', className)}>
      <div className="h-full bg-green-500" style={{ width: `${pct(ok)}%` }} />
      <div className="h-full bg-red-400" style={{ width: `${pct(rejected)}%` }} />
    </div>
  )
}

export const isWoOverdue = (dueDate: string | null | undefined, status: string) =>
  !!dueDate && new Date(dueDate).getTime() < Date.now() && !['COMPLETED', 'CLOSED', 'CANCELLED'].includes(status)

export const toNum = (v: string | number | null | undefined) => Number(v ?? 0) || 0

/** Today as yyyy-mm-dd (date inputs) */
export const todayIso = () => new Date().toISOString().slice(0, 10)
export const isoDate = (d: string | null | undefined) => (d ? String(d).slice(0, 10) : '')

/** A Sales Order line, as the work order page and the SO page use it */
export interface SoLine {
  id: string
  itemId: string
  qty: string | number
  deliveryDate?: string | null
  item?: { name?: string | null; code?: string | null } | null
}

export interface WoOfLine { id: string; woNo: string; qty: string; status: string; soItemId?: string | null }

/** Qty of a line already on (not cancelled) work orders */
export const qtyOnWorkOrders = (wos: WoOfLine[], soItemId: string) =>
  wos.filter((w) => w.soItemId === soItemId && w.status !== 'CANCELLED').reduce((s, w) => s + toNum(w.qty), 0)

/** Everything a planner action can change */
export function useRefreshProduction() {
  const qc = useQueryClient()
  return () => {
    for (const key of ['wo-board', 'wo-pieces', 'task-pieces', 'machine-queues', 'work-orders', 'work-order', 'wo-lots', 'wo-time-analysis', 'so-work-orders', 'first-off-requests']) {
      void qc.invalidateQueries({ queryKey: [key] })
    }
  }
}
