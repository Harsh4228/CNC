// Trial batch ("first 5 pieces") rules of production tasks — pure, no database access, unit-tested in
// tests/trialBatch.test.ts.
//
//   A task starts with a trial batch of N pieces (N from the routing step, else the shop default, else 5).
//   trialQty 0 = no trial batch: the older one-piece first-off applies and nothing is locked.
//
//   While the setting approval of the trial is not APPROVED only the trial pieces can be worked on; the other pieces
//   are LOCKED (ready at the operation, but waiting for the approval). The first-off gate that exists already says
//   when the approval is done (APPROVED / OVERRIDDEN / REUSED) — a trial piece cannot be recorded OK before that, so
//   a trial piece counts as "made" once it is started (in process).
//
//   Trial pieces are the N lowest piece numbers still alive at the task, so a trial piece that is rejected is replaced by
//   the next piece and there are always N pieces to judge while that many exist.
//
//   A REJECTED setting approval rejects the trial pieces: they stop at this operation for good (no rework, never moved
//   to the next operation). The task goes back to PENDING-like work: the operator corrects the setup and makes the next
//   N pieces, which are sent again as a new report.
import type { TaskPieceState } from './taskRules'

/** Shop default when neither the routing step nor the shop settings say otherwise */
export const DEFAULT_TRIAL_QTY = 5
/** A trial batch larger than this is a typing mistake */
export const MAX_TRIAL_QTY = 50

/**
 * Pieces in the trial batch of a new task, from the most specific setting: the routing step, then the shop default,
 * then 5. Never more than the pieces of the task; 0 when the step has no machine setup.
 */
export const trialQtyFor = (o: {
  /** The step's toggle: setting approval is required on this step (routing_operations.setting_approval_required) */
  required: boolean | null | undefined
  /** routing_operations.first_off_qty (null = not set on the step) */
  stepQty: number | null | undefined
  /** shop-wide default (null = not set) */
  shopQty: number | null | undefined
  /** the step has no machine setup (inspection, deburring …) or is outsourced: never has a trial, whatever the toggle says */
  noSetup: boolean
  pieces: number
}): number => {
  if (o.noSetup || o.required === false) return 0
  const pick = [o.stepQty, o.shopQty].find(v => v !== null && v !== undefined && Number.isFinite(v)) ?? DEFAULT_TRIAL_QTY
  const wanted = Math.min(MAX_TRIAL_QTY, Math.max(0, Math.floor(pick)))
  return Math.min(wanted, Math.max(0, Math.floor(o.pieces)))
}

export interface TrialPiece {
  pieceId: string
  pieceNo: number
  state: TaskPieceState
}

/** States that still need the task's work: a rejected piece does not take a trial seat */
const ALIVE: TaskPieceState[] = ['READY', 'WAITING', 'IN_PROCESS', 'OK', 'REWORK']
/** A trial piece that is started (or finished) has been made */
const MADE: TaskPieceState[] = ['IN_PROCESS', 'OK']

/** The `qty` lowest-numbered pieces that are alive at the task. */
export const pickTrialPieces = (pieces: TrialPiece[], qty: number): TrialPiece[] => {
  if (qty <= 0) return []
  return [...pieces].filter(p => ALIVE.includes(p.state)).sort((a, b) => a.pieceNo - b.pieceNo).slice(0, qty)
}

export type TrialStatus =
  | 'NOT_REQUIRED'   // no trial batch (or the step needs none)
  | 'IN_TRIAL'       // the trial pieces are being made
  | 'READY_TO_SEND'  // all trial pieces are made — send them for setting approval
  | 'WAITING'        // sent, waiting for the inspector and quality
  | 'APPROVED'
  | 'REJECTED'       // the setting approval was rejected and its pieces with it — correct the setup and make the next pieces

export type FirstOffState = 'NOT_REQUIRED' | 'PENDING' | 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'OVERRIDDEN' | 'REUSED'

export interface TrialView {
  status: TrialStatus
  /** Pieces in the trial (0 = no trial batch) */
  qty: number
  /** Trial pieces that are made (started or finished) */
  made: number
  /** Piece ids of the trial, lowest number first */
  pieceIds: string[]
  /** Ready / rework pieces that wait for the approval */
  lockedCount: number
  /** The trial can be sent for setting approval now */
  canSend: boolean
}

export const isCleared = (f: FirstOffState) => f === 'APPROVED' || f === 'OVERRIDDEN' || f === 'REUSED' || f === 'NOT_REQUIRED'

/** Where a task is in its trial: from the task's trial size, its first-off status and its pieces. */
export const trialView = (o: { qty: number; firstOff: FirstOffState; pieces: TrialPiece[] }): TrialView => {
  if (o.qty <= 0 || o.firstOff === 'NOT_REQUIRED') {
    return { status: 'NOT_REQUIRED', qty: 0, made: 0, pieceIds: [], lockedCount: 0, canSend: false }
  }
  const trial = pickTrialPieces(o.pieces, o.qty)
  const made = trial.filter(p => MADE.includes(p.state)).length
  const pieceIds = trial.map(p => p.pieceId)
  if (isCleared(o.firstOff)) return { status: 'APPROVED', qty: o.qty, made, pieceIds, lockedCount: 0, canSend: false }

  const locked = o.pieces.filter(p => (p.state === 'READY' || p.state === 'REWORK') && !pieceIds.includes(p.pieceId)).length
  const allMade = trial.length > 0 && made === trial.length
  const canSend = (o.firstOff === 'PENDING' || o.firstOff === 'REJECTED') && allMade
  // After a rejection the rejected pieces are gone (a new set takes their seats): it is a rejection until the new
  // trial pieces are all made, then it can be sent again
  const status: TrialStatus = o.firstOff === 'REQUESTED' ? 'WAITING'
    : o.firstOff === 'REJECTED' ? (allMade ? 'READY_TO_SEND' : 'REJECTED')
    : allMade ? 'READY_TO_SEND' : 'IN_TRIAL'
  return { status, qty: o.qty, made, pieceIds, lockedCount: locked, canSend }
}

/**
 * Why a piece cannot be worked on now (null = it can): a piece outside the trial is locked until the setting
 * approval is APPROVED.
 */
export const pieceLockReason = (o: { trial: TrialView; pieceId: string }): string | null => {
  if (o.trial.status === 'NOT_REQUIRED' || o.trial.status === 'APPROVED') return null
  if (o.trial.pieceIds.includes(o.pieceId)) return null
  return o.trial.status === 'WAITING'
    ? 'This piece waits for the setting approval of the first pieces'
    : o.trial.status === 'REJECTED'
      ? 'The setting approval was rejected — correct the setup and make the next pieces first'
      : `Make the first ${o.trial.qty} piece${o.trial.qty === 1 ? '' : 's'} and get the setting approved before the others`
}

/** The text on the operator's banner for each stage of the trial. */
export const trialMessage = (t: TrialView, extra?: { rejectedNote?: string | null }): string => {
  switch (t.status) {
    case 'NOT_REQUIRED': return ''
    case 'APPROVED': return 'Setting approved — all pieces can be made.'
    case 'WAITING': return 'Waiting for the inspector and quality to approve the setting. The other pieces stay locked.'
    case 'REJECTED': return `Setting rejected${extra?.rejectedNote ? `: ${extra.rejectedNote}` : ''}. Those pieces are rejected. Correct the setup and make the next ${t.qty} piece${t.qty === 1 ? '' : 's'}.`
    case 'READY_TO_SEND': return `All ${t.qty} first piece${t.qty === 1 ? ' is' : 's are'} made. Send ${t.qty === 1 ? 'it' : 'them'} for setting approval.`
    default: return `Make the first ${t.qty} piece${t.qty === 1 ? '' : 's'} (${t.made} of ${t.qty} made), then send ${t.qty === 1 ? 'it' : 'them'} for setting approval.`
  }
}
