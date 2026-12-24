// Limits on vendor bill lines and debit note lines picked from a goods receipt. Pure: no database.
//
// - A goods receipt line is billed at most once in full: across the vendor's bills that are not cancelled, the
//   billed quantity cannot pass what was received.
// - Debit notes on a goods receipt line: returned / rejected / short goods cannot pass the quantity received, and
//   the money of all debit notes on the line cannot pass received × PO price (when the PO price is known).
// - Bill totals use the same per-line GST maths as credit / debit notes, plus the vendor's round off (±₹1 at most).
import { noteTotals, type NoteLine } from '@/modules/dispatch/gstNoteMaths'

const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const qtyText = (n: number) => String(Math.round(n * 1000) / 1000)

export interface GrBillRoom { qtyReceived: number; billedQty: number }

/** A plain message when this quantity cannot be billed on the goods receipt line, else null */
export const billLineProblem = (qty: number, room: GrBillRoom, label: string): string | null => {
  if (qty <= 0) return `${label}: quantity must be more than 0`
  const left = Math.max(0, room.qtyReceived - room.billedQty)
  if (qty > left + 1e-9) return `${label}: only ${qtyText(left)} more can be billed (received ${qtyText(room.qtyReceived)}, already on bills ${qtyText(room.billedQty)})`
  return null
}

export interface GrDebitRoom {
  qtyReceived: number
  /** PO price per unit, when the line came from a PO */
  poPrice: number | null
  /** On other debit notes that are not cancelled (goods quantity: returned / rejected / short only) */
  debitedQty: number
  debitedAmount: number
}

/** A plain message when this note's lines on one goods receipt line (quantity and amount before tax, added up) do not
 *  fit what is left on it, else null */
export const debitGrLineProblem = (asked: { qty: number; amount: number }, room: GrDebitRoom, goods: boolean, label: string): string | null => {
  if (asked.qty <= 0) return `${label}: quantity must be more than 0`
  if (goods && asked.qty > room.qtyReceived - room.debitedQty + 1e-9) {
    const left = Math.max(0, room.qtyReceived - room.debitedQty)
    return `${label}: only ${qtyText(left)} more can be debited (received ${qtyText(room.qtyReceived)}, already on debit notes ${qtyText(room.debitedQty)})`
  }
  if (room.poPrice !== null) {
    const leftAmount = round(room.qtyReceived * room.poPrice - room.debitedAmount)
    if (asked.amount > leftAmount + 0.005) {
      return `${label}: ₹${asked.amount.toFixed(2)} is more than the ₹${Math.max(0, leftAmount).toFixed(2)} this line is worth at the PO price, less debit notes already made`
    }
  }
  return null
}

/** A plain message when a debit note would take the bill's notes past its total, else null */
export const debitBillProblem = (noteTotal: number, room: { billTotal: number; onOtherNotes: number; vendorBillNo: string }): string | null => {
  const left = round(room.billTotal - room.onOtherNotes)
  if (noteTotal > left + 0.005) {
    return `Debit notes on bill ${room.vendorBillNo} cannot pass its total: ₹${Math.max(0, left).toFixed(2)} is left (bill ₹${room.billTotal.toFixed(2)}, other notes ₹${round(room.onOtherNotes).toFixed(2)})`
  }
  return null
}

export const MAX_ROUND_OFF = 1

/** Totals of a vendor bill: per-line GST (IGST across states, else CGST + SGST) and the vendor's round off */
export const billTotals = (lines: NoteLine[], interState: boolean, roundOff: number) => {
  const t = noteTotals(lines, interState)
  return { ...t, roundOff: round(roundOff), totalAmount: round(t.totalAmount + roundOff) }
}
