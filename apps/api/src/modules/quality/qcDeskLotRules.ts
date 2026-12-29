// Quality → Stock Check: rules for the pieces of an accepted stock lot (no database).
import { isPieceUnit } from '@/utils/units'

/** A lot of more pieces than this is not shown piece by piece (the page would be unusable) */
export const LOT_PIECE_LIMIT = 5000

export const serialOf = (lotNo: string, pieceNo: number) => `${lotNo}-${String(pieceNo).padStart(3, '0')}`

/** Pieces a lot is made of the first time quality opens it: what is accepted now plus what was rejected from it since */
export const pieceCountOf = (accepted: number, rejectedHere: number) => Math.round(accepted) + Math.max(0, Math.round(rejectedHere))

/** Why this lot cannot be shown piece by piece (null = it can) */
export const trackBlock = (unit: string | null | undefined, count: number): string | null => {
  if (!isPieceUnit(unit)) return `This item is counted in ${(unit ?? 'units').toUpperCase()}, not in pieces: its lots cannot be checked piece by piece.`
  if (count < 1) return 'This lot has no accepted pieces.'
  if (count > LOT_PIECE_LIMIT) return `This lot has ${count} pieces: lots above ${LOT_PIECE_LIMIT} are not shown piece by piece.`
  return null
}

export const rejectBlock = (status: string): string | null => (status === 'OK' || status === 'REWORK' ? null : 'is already rejected')
/** Marking for rework: only a piece that is OK (it stays in the lot's stock, flagged). Back to OK: only from rework. */
export const reworkBlock = (status: string): string | null => (status === 'OK' ? null : status === 'REWORK' ? 'is already marked for rework' : 'is rejected: put it back first')
export const reworkDoneBlock = (status: string): string | null => (status === 'REWORK' ? null : 'is not marked for rework')
export const restoreBlock = (status: string): string | null => (status === 'REJECTED' ? null : 'is not rejected')

/**
 * Putting rejected pieces back needs them to be still waiting in Dispatch → Rejects & Returns: pieces already sent back on a
 * challan or kept as scrap cannot come back. `pending` = rejected on the receipt line − returned − scrapped.
 */
export const settledBlock = (pending: number, restoring: number): string | null =>
  restoring <= pending + 1e-9 ? null
    : `Only ${Math.max(0, pending)} rejected piece${pending === 1 ? ' is' : 's are'} still waiting in Dispatch → Rejects & Returns: the others were already sent back or kept as scrap`

/** A piece's readings → its summary: NG if any reading is NG, OK once judged and none NG, else none */
export const summaryOf = (results: (string | null)[]): 'OK' | 'NG' | null =>
  results.some((r) => r === 'NG') ? 'NG' : results.some((r) => r === 'OK') ? 'OK' : null
