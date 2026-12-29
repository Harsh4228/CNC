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
/** The status key a piece's box takes its colour from */
export const lotBoxTone = (p: Pick<LotPiece, 'status' | 'ng' | 'read'>) =>
  p.status === 'REJECTED' ? 'REJECTED' : p.status === 'REWORK' ? 'REWORK' : p.ng > 0 ? 'PARTIAL' : p.read > 0 ? 'OK' : 'QUEUED'
export const LOT_LEGEND = [
  { tone: 'OK', label: 'Measured, within limits' }, { tone: 'PARTIAL', label: 'A reading out of limits' },
  { tone: 'REWORK', label: 'Needs rework' }, { tone: 'REJECTED', label: 'Rejected' }, { tone: 'QUEUED', label: 'Not measured yet' },
]
