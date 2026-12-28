// Quality's decision about a piece after measuring it: ACCEPT (OK, or "use as is" with a reason), REWORK (send it back to an
// earlier operation) or REJECT. The rules are plain functions, so they can be tested without a database; the service
// (pieceDecision.ts) applies what they decide inside one transaction.
//
// How it joins the shop floor: the operator measures at the machine (tablet, stage PROCESS) and records OK / rework /
// reject for the pieces of his operation. Quality measures every dimension (stage FINAL) and decides here. Both sets of
// readings stay on the piece, side by side. A decision changes the piece's operations exactly like the tablet would:
//   REJECT  → the operation the piece had reached becomes REJECTED (piece log corrected, NCR raised)
//   REWORK  → the chosen operation becomes REWORK and every operation after it is QUEUED again, so the piece is redone
//             from there (the operator sees it as a rework piece of his task) and goes through inspection again
//   ACCEPT  → recorded; a piece the operator sent to rework is taken as OK instead (a concession needs a reason)

export type PieceDecisionKind = 'ACCEPT' | 'REWORK' | 'REJECT'
export type OpState = 'QUEUED' | 'IN_PROCESS' | 'OK' | 'REJECTED' | 'REWORK' | 'AT_VENDOR'
export type PieceState = 'IN_PROCESS' | 'OK' | 'REJECTED' | 'REWORK' | 'SCRAPPED' | 'RETURNED'

/** One operation of the batch as the piece went through it (operations that are skipped on the batch are left out) */
export interface PieceOp { jobCardId: string; sequence: number; status: OpState; isExternal: boolean; name?: string }

export const byRoute = (ops: PieceOp[]) => [...ops].sort((a, b) => a.sequence - b.sequence)

/** The furthest operation the piece has reached (not QUEUED); null when it has not started anywhere */
export const lastReached = (ops: PieceOp[]): PieceOp | null => {
  const reached = byRoute(ops).filter((o) => o.status !== 'QUEUED')
  return reached.length ? reached[reached.length - 1] : null
}

export interface OpChange {
  jobCardId: string
  to: 'REJECTED' | 'REWORK' | 'QUEUED' | 'OK'
  /** The operation had been booked OK: its good count is taken back (piece log correction) */
  wasOk: boolean
  /** The operation had been booked REJECTED: that reject is taken back (piece log correction) */
  wasRejected?: boolean
}

/** Why a decision cannot be made on a piece in this state (null = fine) */
export const decisionBlock = (decision: PieceDecisionKind, piece: PieceState): string | null => {
  if (piece === 'RETURNED') return 'was sent back to the customer'
  if (piece === 'SCRAPPED') return 'is already scrapped'
  if (piece === 'REJECTED') return decision === 'REJECT' ? 'is already rejected' : 'was rejected: quality can only act on a piece that is still in the shop'
  if (piece === 'REWORK' && decision === 'REWORK') return 'is already in rework: decide again once it is redone'
  return null
}

/** REJECT: the operation the piece had reached is where it stops */
export const planReject = (ops: PieceOp[]): OpChange[] => {
  const last = lastReached(ops)
  if (!last) throw new Error('has not been through any operation yet: there is nothing to reject')
  return [{ jobCardId: last.jobCardId, to: 'REJECTED', wasOk: last.status === 'OK' }]
}

/**
 * REWORK: redo from `toJobCardId`. That operation becomes REWORK, every later one that was started goes back to QUEUED
 * (they are done again after the rework). Outsourced operations cannot be redone here, nor can a piece that is out at a vendor.
 */
export const planSendBack = (ops: PieceOp[], toJobCardId: string): OpChange[] => {
  const route = byRoute(ops)
  const target = route.find((o) => o.jobCardId === toJobCardId)
  if (!target) throw new Error('cannot go back to that operation: it is not on this batch\'s route')
  if (target.isExternal) throw new Error('cannot be sent back to an outsourced operation: pick an operation done in the shop')
  const last = lastReached(route)
  if (!last) throw new Error('has not been through any operation yet: there is nothing to rework')
  if (target.sequence > last.sequence) throw new Error('cannot be sent back to an operation it has not reached yet')
  const span = route.filter((o) => o.sequence >= target.sequence && o.sequence <= last.sequence)
  const away = span.find((o) => o.status === 'AT_VENDOR')
  if (away) throw new Error('is out at a vendor: receive it back before sending it for rework')
  const changes: OpChange[] = []
  for (const o of route) {
    if (o.sequence < target.sequence) continue
    const was = o.status === 'REJECTED' ? { wasRejected: true } : {}
    if (o.jobCardId === target.jobCardId) { changes.push({ jobCardId: o.jobCardId, to: 'REWORK', wasOk: o.status === 'OK', ...was }); continue }
    if (o.status !== 'QUEUED') changes.push({ jobCardId: o.jobCardId, to: 'QUEUED', wasOk: o.status === 'OK', ...was })
  }
  return changes
}

/** ACCEPT on a piece the operator sent to rework: the operation it was waiting at is taken as done */
export const planAcceptRework = (ops: PieceOp[]): OpChange[] => {
  const at = byRoute(ops).filter((o) => o.status === 'REWORK')
  if (!at.length) throw new Error('is not waiting for rework at any operation')
  return at.map((o) => ({ jobCardId: o.jobCardId, to: 'OK' as const, wasOk: false }))
}

/** The reason is part of the record: a rejection and a rework say what was wrong, a concession why it is accepted */
export const needsReason = (decision: PieceDecisionKind, ngReadings: number, pieceState: PieceState): boolean =>
  decision !== 'ACCEPT' || ngReadings > 0 || pieceState === 'REWORK'

/** Which way a reading is out: over the upper limit or under the lower one (null = inside, or no limit to compare) */
export const ngDirection = (measured: number | null, lower: number | null, upper: number | null): 'OVER' | 'UNDER' | null => {
  if (measured === null) return null
  if (upper !== null && measured > upper + 1e-9) return 'OVER'
  if (lower !== null && measured < lower - 1e-9) return 'UNDER'
  return null
}

/** What the readings suggest (the person decides): nothing measured → none; all inside → accept; any out → rework or reject */
export const suggestion = (final: { ok: number; ng: number }): PieceDecisionKind | null => {
  if (final.ng > 0) return 'REJECT'
  return final.ok > 0 ? 'ACCEPT' : null
}

/** Pieces of a batch already moved to finished goods cannot all be taken back: this many OK pieces must stay */
export const finishedGoodsBlock = (moved: number, okAtLast: number, takenBack: number): string | null => {
  if (takenBack <= 0 || moved <= okAtLast - takenBack + 1e-9) return null
  const left = Math.max(okAtLast - moved, 0)
  return `${moved} pieces of this batch are already in finished goods and only ${left} finished piece${left === 1 ? ' is' : 's are'} still waiting there: `
    + 'hold that stock in Dispatch → Finished Goods first, then decide'
}
