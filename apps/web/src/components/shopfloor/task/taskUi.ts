// Shared look and helpers of the operator's task screens (docs/production-tasks.md §5 "Operator app").
import type { ActivityType } from '@/types'
import type { DowntimeReason, FirstOffStatus, TaskPiece, TaskPieceState, TaskStatus } from '@/types/production'
import type { LiveEvent } from '@/lib/live'

/** Socket events the task API sends (tasks.service announce) — not in lib/live's LiveEvent list yet */
export const TASK_LIVE_EVENTS = [
  'task-updated', 'task-started', 'task-completed', 'task-pieces', 'task-activity', 'first-off-decided',
  'tasks-changed', 'machine-queue-changed', 'work-order-changed',
] as unknown as LiveEvent[]

export interface TaskLivePayload { taskId?: string; woId?: string; machineId?: string | null; operatorId?: string | null; clientId?: string | null }

/** Mutation key of a task's timer taps (TaskTimers) — the task screen holds its refetches while one is on the way */
export const timerMutationKey = (taskId: string) => ['task-timer', taskId]
/**
 * Mutation scope of a task's timer taps — pause / resume / finish share it, so they reach the server in tap order
 * (a late timer tap cannot land after a pause and resume it)
 */
export const timerScope = (taskId: string) => ({ id: `task-timer-${taskId}` })

/** Plain-words error from an API failure */
export const errMsg = (e: unknown): string => {
  const err = e as { response?: { data?: { message?: string } }; message?: string; code?: string; offline?: boolean }
  if (err?.response?.data?.message) return err.response.data.message
  if (err && !err.response) {
    // Timed out: the request may still have been applied — look before repeating it
    if (err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT' || /^timeout of \d+ms exceeded/.test(err.message ?? '')) {
      return 'The server is slow — check the list before trying again'
    }
    // Axios network error, or lib/api's request interceptor when the token could not be renewed (server unreachable)
    if (err.message === 'Network Error' || err.code === 'ERR_NETWORK' || err.offline) {
      return 'No connection to the server — check the network and try again'
    }
    // lib/session SessionEndedError (matched by its message: importing lib/session here would pull in the stores)
    if (err.message === 'You are signed out') return 'You are signed out — sign in again and try once more'
  }
  return 'Something went wrong — please try again'
}

export const clock = (sec: number) => {
  // An unparseable start time gives NaN — show 00:00, not "NaN:NaN"
  const s = Number.isFinite(sec) ? Math.max(0, Math.floor(sec)) : 0
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

/**
 * The operator's target: pieces per hour from the routing step. One piece takes its cycle, load, unload and
 * measuring minutes (setup is once per job, not per piece). null when the step has no cycle time.
 */
export const targetPiecesPerHour = (op: { cycleTimeMin?: string | null; loadUnloadTimeMin?: string | null; unloadTimeMin?: string | null; measureTimeMin?: string | null } | null | undefined) => {
  const n = (v?: string | null) => (v != null && Number(v) > 0 ? Number(v) : 0)
  const cycle = n(op?.cycleTimeMin)
  if (!cycle) return null
  return Math.floor(60 / (cycle + n(op?.loadUnloadTimeMin) + n(op?.unloadTimeMin) + n(op?.measureTimeMin)))
}

export const minutes = (m: number | null | undefined) =>
  m === null || m === undefined ? '—' : m >= 60 ? `${(m / 60).toFixed(1)} h` : `${m.toFixed(m < 10 ? 1 : 0)} min`

// ── Pieces ──────────────────────────────────────────────────────────────────

export const PIECE_STATE_LABEL: Record<TaskPieceState, string> = {
  READY: 'Ready', WAITING: 'Waiting for previous operation', REJECTED_EARLIER: 'Rejected at another operation',
  IN_PROCESS: 'In process', OK: 'OK', REJECTED: 'Rejected', REWORK: 'Rework', AT_VENDOR: 'At vendor',
}

/** Chip colours: green OK, red reject, amber rework, blue in process, grey waiting, white ready */
export const PIECE_CHIP: Record<TaskPieceState, string> = {
  READY: 'border-slate-700 bg-white text-slate-900',
  IN_PROCESS: 'border-sky-600 bg-sky-100 text-sky-900',
  REWORK: 'border-amber-500 bg-amber-100 text-amber-900',
  WAITING: 'border-dashed border-slate-300 bg-slate-100 text-slate-400',
  OK: 'border-emerald-600 bg-emerald-500 text-white',
  REJECTED: 'border-red-600 bg-red-500 text-white',
  REJECTED_EARLIER: 'border-red-200 bg-red-100 text-red-400',
  AT_VENDOR: 'border-violet-400 bg-violet-100 text-violet-800',
}

/** Pieces the operator may select (a result may be recorded for them) */
export const SELECTABLE: TaskPieceState[] = ['READY', 'IN_PROCESS', 'REWORK']
/** Pieces "Start" applies to */
export const STARTABLE: TaskPieceState[] = ['READY', 'REWORK']

export function quickPiece(pieces: TaskPiece[]): TaskPiece | undefined {
  return pieces.find((piece) => piece.state === 'IN_PROCESS' && !piece.lockedReason)
    ?? pieces.find((piece) => STARTABLE.includes(piece.state) && !piece.lockedReason)
}

export async function recordPiece<T>(
  startFirst: boolean,
  start: () => Promise<unknown>,
  complete: () => Promise<T>,
): Promise<T> {
  if (startFirst) await start()
  return complete()
}

/**
 * "1-20, 25, 30-32" → [1..20, 25, 30, 31, 32]. Spaces / semicolons also separate; "20-1" works too.
 * Returns null when the text has something that is not a number or range.
 */
export const parsePieceRange = (text: string, max = 10000): number[] | null => {
  const tokens = text.replace(/\s*[-–]\s*/g, '-').split(/[,;\s]+/).map((t) => t.trim()).filter(Boolean)
  if (!tokens.length) return null
  const out = new Set<number>()
  for (const token of tokens) {
    const range = /^(\d+)\s*[-–]\s*(\d+)$/.exec(token)
    if (range) {
      let a = Number(range[1]), b = Number(range[2])
      if (a > b) [a, b] = [b, a]
      if (b - a > max) return null
      for (let n = a; n <= b; n++) out.add(n)
      continue
    }
    if (/^\d+$/.test(token)) { out.add(Number(token)); continue }
    return null
  }
  return [...out].sort((x, y) => x - y)
}

/** "3, 4, 5, 9" → "3–5, 9" (for confirmations) */
export const compactNos = (nos: number[], limit = 12) => {
  const sorted = [...new Set(nos)].sort((a, b) => a - b)
  const parts: string[] = []
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i]
    while (i + 1 < sorted.length && sorted[i + 1] === sorted[i] + 1) i++
    parts.push(start === sorted[i] ? String(start) : `${start}–${sorted[i]}`)
  }
  return parts.length > limit ? `${parts.slice(0, limit).join(', ')} …` : parts.join(', ')
}

// ── Task / first-off ────────────────────────────────────────────────────────

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  OPEN: 'Open', ASSIGNED: 'Assigned', IN_PROGRESS: 'Running', PAUSED: 'Paused', DONE: 'Done', CANCELLED: 'Cancelled',
}
export const TASK_STATUS_TONE: Record<TaskStatus, string> = {
  OPEN: 'bg-slate-100 text-slate-700 border-slate-300',
  ASSIGNED: 'bg-blue-50 text-blue-800 border-blue-300',
  IN_PROGRESS: 'bg-emerald-100 text-emerald-800 border-emerald-400',
  PAUSED: 'bg-amber-100 text-amber-800 border-amber-400',
  DONE: 'bg-slate-200 text-slate-700 border-slate-300',
  CANCELLED: 'bg-slate-100 text-slate-500 border-slate-200',
}

export const FIRST_OFF_LABEL: Record<FirstOffStatus, string> = {
  NOT_REQUIRED: 'No first-off', PENDING: 'First-off needed', REQUESTED: 'Waiting for QC', APPROVED: 'First-off OK',
  REJECTED: 'First-off rejected', OVERRIDDEN: 'First-off overridden', REUSED: 'Same setup',
}
export const FIRST_OFF_TONE: Record<FirstOffStatus, string> = {
  NOT_REQUIRED: 'bg-slate-100 text-slate-600 border-slate-200',
  PENDING: 'bg-amber-100 text-amber-900 border-amber-400',
  REQUESTED: 'bg-blue-100 text-blue-900 border-blue-400',
  APPROVED: 'bg-emerald-100 text-emerald-900 border-emerald-400',
  REJECTED: 'bg-red-100 text-red-900 border-red-400',
  OVERRIDDEN: 'bg-emerald-50 text-emerald-900 border-emerald-300',
  REUSED: 'bg-emerald-50 text-emerald-900 border-emerald-300',
}

export const PRIORITY_TONE: Record<string, string> = {
  URGENT: 'bg-red-100 text-red-700 border-red-300',
  HIGH: 'bg-orange-100 text-orange-700 border-orange-300',
  NORMAL: 'bg-slate-100 text-slate-600 border-slate-200',
  LOW: 'bg-slate-50 text-slate-500 border-slate-200',
}

/** Same list the job-card screen uses */
export const PAUSE_REASONS: DowntimeReason[] = [
  'BREAKDOWN', 'POWER_CUT', 'AIR_FAULT', 'CUTTING_OIL', 'NO_LOAD', 'SCRAP_REMOVE', 'NO_MATERIAL', 'CHANGEOVER', 'WAITING_INSPECTION', 'NO_OPERATOR', 'OTHER',
]
/** Same list PieceWorkPanel uses */
export const REJECT_REASONS = ['DIMENSION', 'TOOL_WEAR', 'MATERIAL', 'OPERATOR_ERROR', 'SETUP', 'MACHINE', 'OTHER']
export const words = (code: string) => code.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())

export const ACTIVITY_LABEL: Record<ActivityType, string> = {
  SETUP: 'Setup', FIRST_PIECE: 'First-off', LOADING: 'Loading', CYCLE: 'Cycle', UNLOADING: 'Unloading',
  INSPECTION: 'Inspection', DEBURRING: 'Deburring', TOOL_CHANGE: 'Tool change', WAITING: 'Waiting', OTHER: 'Other',
}

/** The job screen's two header rows (job · facts) share these columns, so their labels and dividers line up */
export const HEADER_GRID = 'lg:grid lg:grid-cols-[minmax(0,2.4fr)_repeat(5,minmax(0,1fr))_19rem] lg:items-center lg:gap-x-0'
