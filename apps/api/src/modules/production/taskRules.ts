// Pure rules of task-based production (docs/production-tasks.md §3) — no database access, unit-tested in
// tests/taskRules.test.ts. The services load the rows; these decide what they mean.

export type PieceOpStatus = 'QUEUED' | 'IN_PROCESS' | 'OK' | 'REJECTED' | 'REWORK' | 'AT_VENDOR'
export type PieceTrackStatus = 'IN_PROCESS' | 'OK' | 'REJECTED' | 'REWORK' | 'SCRAPPED'
export type FirstOffStatus = 'NOT_REQUIRED' | 'PENDING' | 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'OVERRIDDEN' | 'REUSED'
export type TaskStatus = 'OPEN' | 'ASSIGNED' | 'IN_PROGRESS' | 'PAUSED' | 'DONE' | 'CANCELLED'

/**
 * A piece at a task:
 *  READY            — QUEUED here and OK at the previous operation (or this is the first one)
 *  WAITING          — QUEUED here, not OK at the previous operation yet
 *  REJECTED_EARLIER — QUEUED here but the piece was rejected / scrapped at another operation (ignored)
 *  IN_PROCESS, OK, REJECTED, REWORK, AT_VENDOR — its state here
 */
export type TaskPieceState = 'READY' | 'WAITING' | 'REJECTED_EARLIER' | 'IN_PROCESS' | 'OK' | 'REJECTED' | 'REWORK' | 'AT_VENDOR'

export interface PieceAtOperation {
  opStatus: PieceOpStatus
  pieceStatus: PieceTrackStatus
  /** Status at the previous operation (next lower sequence, in-house or external); null = no row there */
  prevStatus: PieceOpStatus | null
  /** false = this is the first operation */
  hasPrev: boolean
}

const DEAD: PieceTrackStatus[] = ['REJECTED', 'SCRAPPED']

export const classifyPiece = (p: PieceAtOperation): TaskPieceState => {
  if (p.opStatus !== 'QUEUED') return p.opStatus
  if (DEAD.includes(p.pieceStatus)) return 'REJECTED_EARLIER'
  return !p.hasPrev || p.prevStatus === 'OK' ? 'READY' : 'WAITING'
}

/** Pieces an operator may start (IN_PROCESS) */
export const STARTABLE: TaskPieceState[] = ['READY', 'REWORK']
/** Pieces a result (OK / rejected / rework) may be recorded for */
export const COMPLETABLE: TaskPieceState[] = ['READY', 'IN_PROCESS', 'REWORK']
/** Not started at this operation — may move to another task of the same operation */
export const MOVABLE: TaskPieceState[] = ['READY', 'WAITING']
/** Work still to do at this task (finishing the task leaves them behind) */
export const OPEN_STATES: TaskPieceState[] = ['READY', 'WAITING', 'REWORK']
/** Work going on right now — the task cannot be finished */
export const BUSY_STATES: TaskPieceState[] = ['IN_PROCESS', 'AT_VENDOR']

/** First-off states that let a piece be recorded OK */
export const FIRST_OFF_CLEARED: FirstOffStatus[] = ['APPROVED', 'OVERRIDDEN', 'REUSED', 'NOT_REQUIRED']
/** First-off states a later task on the same machine and routing step can reuse */
export const FIRST_OFF_REUSABLE: FirstOffStatus[] = ['APPROVED', 'OVERRIDDEN', 'REUSED']

/** Operation types without a machine setup — no first-off */
const NO_SETUP_TYPES = ['INSPECTION', 'QUALITY_CHECK', 'DEBURRING', 'ASSEMBLY']

/** Initial first-off status of a new task. */
export const initialFirstOff = (op: { isExternal: boolean; operationType: string | null }): FirstOffStatus =>
  op.isExternal || (op.operationType && NO_SETUP_TYPES.includes(op.operationType)) ? 'NOT_REQUIRED' : 'PENDING'

/** Task statuses that are finished — no more actions. */
export const TERMINAL_TASK: TaskStatus[] = ['DONE', 'CANCELLED']

/** Work order statuses that refuse task actions. */
export const BLOCKED_WO = ['ON_HOLD', 'CANCELLED', 'CLOSED', 'PLANNED'] as const

/** Counts per state, e.g. for TaskSummary / operation totals. */
export interface StateCounts {
  planned: number
  ready: number
  waiting: number
  inProcess: number
  ok: number
  rejected: number
  rework: number
  atVendor: number
}

export const emptyCounts = (): StateCounts => ({ planned: 0, ready: 0, waiting: 0, inProcess: 0, ok: 0, rejected: 0, rework: 0, atVendor: 0 })

/** Adds `n` pieces in `state` to the counts. Pieces rejected earlier are not planned here. */
export const addToCounts = (c: StateCounts, state: TaskPieceState, n = 1) => {
  if (state === 'REJECTED_EARLIER') return c
  c.planned += n
  if (state === 'READY') c.ready += n
  else if (state === 'WAITING') c.waiting += n
  else if (state === 'IN_PROCESS') c.inProcess += n
  else if (state === 'OK') c.ok += n
  else if (state === 'REJECTED') c.rejected += n
  else if (state === 'REWORK') c.rework += n
  else if (state === 'AT_VENDOR') c.atVendor += n
  return c
}

/**
 * Work order status after a change. Only RELEASED / IN_PROGRESS move on their own: IN_PROGRESS once a task
 * started, COMPLETED once no piece is open (every piece OK at the last operation, rejected or scrapped).
 */
export const nextWoStatus = <S extends string>(current: S, r: { totalPieces: number; openPieces: number; anyStarted: boolean }): S | 'IN_PROGRESS' | 'COMPLETED' => {
  if (current !== 'RELEASED' && current !== 'IN_PROGRESS') return current
  if (r.totalPieces > 0 && r.openPieces === 0) return 'COMPLETED'
  if (current === 'RELEASED' && r.anyStarted) return 'IN_PROGRESS'
  return current
}

/**
 * Why an activity cannot start yet (null = fine): a per-piece activity (loading, cycle, unloading, inspection,
 * deburring) is booked on a piece, and setup / first-off on a machine.
 */
export const activityBlock = (
  a: { perPiece: boolean; needsMachine: boolean; label: string },
  ctx: { pieceId: string | null | undefined; machineId: string | null | undefined },
): string | null => {
  if (a.perPiece && !ctx.pieceId) return `Select a piece first — ${a.label} is booked on a piece`
  if (a.needsMachine && !ctx.machineId) return `Pick a machine first — ${a.label} is booked on a machine`
  return null
}
