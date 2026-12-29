// Quality → Production Check: what quality may do to a piece at one setup (operation), as pure rules (no database).
// Every plan is a list of operation changes in the same shape pieceDecisionRules.ts uses, so one applier books them.
import {
  byRoute, lastReached, planSendBack, type PieceOp, type OpChange, type PieceState,
} from './pieceDecisionRules'

/** OK = set this setup OK (also takes back a rejection), REWORK = redo from this setup through every later one, REWORK_ONE = redo this setup only, REJECT = stop the piece at this setup, MOVE = wait at this setup */
export type DeskAction = 'OK' | 'REWORK' | 'REWORK_ONE' | 'REJECT' | 'MOVE'

/** Why this action cannot be done on a piece in this state (null = fine). Phrased to follow "Piece X …" */
export const changeBlock = (action: DeskAction, piece: PieceState): string | null => {
  if (piece === 'RETURNED') return 'was sent back to the customer'
  if (piece === 'SCRAPPED') return 'is already scrapped'
  if (piece === 'REJECTED') {
    if (action === 'REJECT') return 'is already rejected'
    if (action === 'MOVE') return 'was rejected: set it OK or send it for rework first'
    return null
  }
  if (piece === 'REWORK' && (action === 'REWORK' || action === 'REWORK_ONE')) return 'is already in rework: decide again once it is redone'
  return null
}

const find = (ops: PieceOp[], jobCardId: string): PieceOp => {
  const op = ops.find((o) => o.jobCardId === jobCardId)
  if (!op) throw new Error('has no such setup on this batch\'s route')
  return op
}

/**
 * OK at a setup the piece has NOT reached (it never ran there, e.g. quality finishes the piece directly): that setup and every
 * earlier one that is not OK yet are taken as OK by quality. An outside setup (a vendor) is never skipped this way.
 */
export const planOkWithoutRun = (ops: PieceOp[], jobCardId: string): OpChange[] => {
  const route = byRoute(ops)
  const target = find(route, jobCardId)
  if (target.isExternal) throw new Error('is not at that setup: it is done outside, receive it back from the vendor instead')
  const changes: OpChange[] = []
  for (const o of route) {
    if (o.sequence > target.sequence || o.status === 'OK') continue
    if (o.isExternal || o.status === 'AT_VENDOR') throw new Error('cannot skip an outside process: receive it back from the vendor first')
    if (o.status === 'REJECTED' || o.status === 'REWORK') throw new Error('is rejected or in rework at an earlier setup: set that setup OK first')
    changes.push({ jobCardId: o.jobCardId, to: 'OK', wasOk: false })
  }
  return changes
}

/** OK at a setup the piece has reached: a rejected or rework setup is accepted as done (the rejection is taken back) */
export const planSetOk = (ops: PieceOp[], jobCardId: string): OpChange[] => {
  const op = find(ops, jobCardId)
  if (op.status === 'QUEUED') return planOkWithoutRun(ops, jobCardId)
  if (op.status === 'AT_VENDOR') throw new Error('is out at a vendor: receive it back first')
  if (op.status === 'OK') throw new Error('is already OK at that setup')
  return [{ jobCardId, to: 'OK', wasOk: false, ...(op.status === 'REJECTED' ? { wasRejected: true } : {}) }]
}

/**
 * Where a reject or a rework applies when the picked setup has not been reached: where the piece is now (the furthest setup it
 * reached). A piece that has not started anywhere can be rejected at the first setup; there is nothing to rework yet.
 * OK and MOVE have their own rule for such a setup (see planOkWithoutRun, planMoveTo).
 */
export const targetFor = (action: DeskAction, ops: PieceOp[], jobCardId: string): { jobCardId: string; moved: boolean } => {
  const op = find(ops, jobCardId)
  if (action === 'OK' || action === 'MOVE' || op.status !== 'QUEUED') return { jobCardId, moved: false }
  const last = lastReached(ops)
  if (last) return { jobCardId: last.jobCardId, moved: true }
  if (action !== 'REJECT') throw new Error('has not started at any setup yet: there is nothing to rework')
  const route = byRoute(ops)
  return { jobCardId: (route.find((o) => !o.isExternal) ?? route[0]).jobCardId, moved: true }
}

/**
 * REWORK_ONE: only this setup is done again. The setups after it keep their result (OK stays OK), so once it is redone the piece
 * is back where it was. An outside (vendor) setup cannot be redone here.
 */
export const planReworkOne = (ops: PieceOp[], jobCardId: string): OpChange[] => {
  const op = find(ops, jobCardId)
  if (op.status === 'QUEUED') throw new Error('has not reached that setup yet: there is nothing to rework there')
  if (op.isExternal) throw new Error('cannot be redone here: that setup is done outside, pick a setup done in the shop')
  if (op.status === 'AT_VENDOR') throw new Error('is out at a vendor: receive it back first')
  if (op.status === 'REWORK') throw new Error('is already in rework at that setup')
  return [{ jobCardId, to: 'REWORK', wasOk: op.status === 'OK', ...(op.status === 'REJECTED' ? { wasRejected: true } : {}) }]
}

/**
 * REJECT at a setup: the piece stops there. Setups after it that the piece had already been through are taken back
 * (QUEUED), so no good count is left behind for work the piece will never get.
 */
export const planRejectAt = (ops: PieceOp[], jobCardId: string): OpChange[] => {
  const route = byRoute(ops)
  const target = find(route, jobCardId)
  // A piece that has not started anywhere is rejected at the first setup
  if (target.status === 'QUEUED' && !lastReached(route)) return [{ jobCardId, to: 'REJECTED', wasOk: false }]
  if (target.status === 'QUEUED') throw new Error('has not reached that setup yet: there is nothing to reject there')
  if (target.status === 'AT_VENDOR') throw new Error('is out at a vendor: receive it back before rejecting it')
  if (target.status === 'REJECTED') throw new Error('is already rejected at that setup')
  const changes: OpChange[] = [{ jobCardId, to: 'REJECTED', wasOk: target.status === 'OK' }]
  for (const o of route) {
    if (o.sequence <= target.sequence || o.status === 'QUEUED') continue
    if (o.status === 'AT_VENDOR') throw new Error('is out at a vendor in a later setup: receive it back first')
    changes.push({ jobCardId: o.jobCardId, to: 'QUEUED', wasOk: o.status === 'OK', ...(o.status === 'REJECTED' ? { wasRejected: true } : {}) })
  }
  return changes
}

/**
 * MOVE to a setup: back = redo from there (rework). Forward = the piece waits there; every setup before it that is not OK
 * yet is taken as OK by quality. A setup done outside (a vendor) is never skipped this way.
 */
export const planMoveTo = (ops: PieceOp[], jobCardId: string): { direction: 'BACK' | 'FORWARD'; changes: OpChange[] } => {
  const route = byRoute(ops)
  const target = find(route, jobCardId)
  const last = lastReached(route)
  if (last && target.sequence <= last.sequence) return { direction: 'BACK', changes: planSendBack(route, jobCardId) }
  const changes: OpChange[] = []
  for (const o of route) {
    if (o.sequence >= target.sequence) continue
    if (o.status === 'OK') continue
    if (o.isExternal || o.status === 'AT_VENDOR') throw new Error('cannot skip an outside process: receive it back from the vendor first')
    changes.push({ jobCardId: o.jobCardId, to: 'OK', wasOk: false })
  }
  if (!changes.length) throw new Error('is already waiting for that setup')
  return { direction: 'FORWARD', changes }
}

/** The piece's status once these changes are applied: rejected anywhere → rejected, rework anywhere → rework, last setup OK → OK, else in process */
export const derivePieceStatus = (ops: PieceOp[], changes: OpChange[], lastJobCardId: string | null): 'IN_PROCESS' | 'OK' | 'REJECTED' | 'REWORK' => {
  const after = ops.map((o) => {
    const c = changes.find((x) => x.jobCardId === o.jobCardId)
    return c ? { ...o, status: c.to } : o
  })
  if (after.some((o) => o.status === 'REJECTED')) return 'REJECTED'
  if (after.some((o) => o.status === 'REWORK')) return 'REWORK'
  const last = lastJobCardId ? after.find((o) => o.jobCardId === lastJobCardId) : undefined
  return last?.status === 'OK' ? 'OK' : 'IN_PROCESS'
}
