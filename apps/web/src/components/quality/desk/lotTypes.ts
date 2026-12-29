// Types of Quality → Stock Check's lot screen (the pieces of one stock lot).
import type { Dimension } from './types'

export type LotPiece = { id: string; pieceNo: number; serialNo: string; status: string; rejectReason: string | null; ok: number; ng: number; read: number }
export type LotSheet = {
  lot: {
    id: string; lotNo: string; itemId: string; itemCode: string; itemName: string; unit: string | null; owner: 'OWN' | 'CUSTOMER'
    customer: string | null; status: string; holdReason: string | null; accepted: number; available: number; issued: number
  }
  blockedReason: string | null; mismatch: boolean
  totals: { pieces: number; ok: number; rejected: number; rework: number; measured: number; outOfLimit: number }
  dimensions: Dimension[]; pieces: LotPiece[]; limit: number
}
/** What a stock piece's status is called here (not "OK": that sounds like a reading) */
export const PIECE_WORD: Record<string, string> = { OK: 'Accepted', REWORK: 'Needs rework', REJECTED: 'Rejected' }
/** The status key a piece's box takes its colour from */
export const lotBoxTone = (p: Pick<LotPiece, 'status'>) => p.status
export const LOT_LEGEND = [
  { tone: 'OK', label: 'Accepted, in the lot' }, { tone: 'REWORK', label: 'Needs rework' }, { tone: 'REJECTED', label: 'Rejected' },
]
