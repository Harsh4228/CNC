// Money of GST credit / debit notes and what an issued credit note does to its invoice. Pure: no database.
//
// Rules (CGST Act s.34):
// - A credit note follows its invoice: the same tax rate per line and the same kind of tax (IGST across states,
//   CGST + SGST inside the state), so the customer reverses exactly what was charged.
// - The credit on an invoice line can never be more than the line's amount, summed over all notes that are not
//   cancelled (drafts count too, so two drafts cannot together over-credit a line).
// - For goods that come back or were rejected, the quantity is capped too: no more than was invoiced.
// - Invoice status after a credit note: paid + credited covers the total → PAID; something paid → PARTIALLY_PAID.
import type { InvoiceStatus } from './dispatch.types'

const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

export interface NoteLine { qty: number; unitPrice: number; taxPct: number }

export const lineAmount = (l: { qty: number; unitPrice: number }) => round(l.qty * l.unitPrice)

/** Totals of a note. `interState` = IGST; otherwise the tax is halved into CGST + SGST (SGST takes the odd paisa). */
export const noteTotals = (lines: NoteLine[], interState: boolean) => {
  const subtotal = round(lines.reduce((s, l) => s + lineAmount(l), 0))
  const taxAmount = round(lines.reduce((s, l) => s + lineAmount(l) * (l.taxPct / 100), 0))
  const cgst = interState ? 0 : round(taxAmount / 2)
  const sgst = interState ? 0 : round(taxAmount - cgst)
  return { subtotal, taxAmount, cgst, sgst, igst: interState ? taxAmount : 0, totalAmount: round(subtotal + taxAmount) }
}

/** Reasons where goods physically come back or are refused: the quantity is limited to what was invoiced */
export const GOODS_REASONS = ['GOODS_RETURNED', 'QUALITY_REJECTION', 'SHORT_SUPPLY'] as const
export const isGoodsReason = (r: string) => (GOODS_REASONS as readonly string[]).includes(r)

export interface InvoiceLineRoom {
  qty: number
  amount: number
  /** Already on other notes that are not cancelled */
  creditedQty: number
  creditedAmount: number
}

/** A plain message when this credit line does not fit what is left on the invoice line, else null. */
export const creditLineProblem = (line: NoteLine, room: InvoiceLineRoom, goods: boolean, label: string): string | null => {
  if (line.qty <= 0) return `${label}: quantity must be more than 0`
  if (line.unitPrice <= 0) return `${label}: the credit per piece must be more than 0`
  if (goods && line.qty > room.qty - room.creditedQty + 1e-9) {
    const left = Math.max(0, room.qty - room.creditedQty)
    return `${label}: only ${left} more can be credited (invoiced ${room.qty}, already on notes ${room.creditedQty})`
  }
  const leftAmount = round(room.amount - room.creditedAmount)
  if (lineAmount(line) > leftAmount + 0.005) {
    return `${label}: ₹${lineAmount(line).toFixed(2)} is more than the ₹${Math.max(0, leftAmount).toFixed(2)} still open on this invoice line`
  }
  return null
}

/** The invoice's status once paid / credited change. DRAFT, CANCELLED stay as they are. */
export const invoiceStatusAfter = (inv: { total: number; paid: number; credited: number; status: InvoiceStatus }): InvoiceStatus => {
  if (inv.status === 'CANCELLED' || inv.status === 'DRAFT') return inv.status
  if (inv.paid + inv.credited >= inv.total - 0.005) return 'PAID'
  if (inv.paid > 0) return 'PARTIALLY_PAID'
  return inv.status === 'PAID' || inv.status === 'PARTIALLY_PAID' ? 'SENT' : inv.status
}
