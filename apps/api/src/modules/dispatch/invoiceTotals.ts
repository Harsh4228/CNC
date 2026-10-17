// Invoice money totals — used when an invoice is created from a dispatch note and when its discount changes.
import { round } from './dispatch.helpers'

/**
 * Invoice money: subtotal = Σ line amounts; discount is capped at the subtotal and
 * spread pro-rata before tax; total = subtotal − discount + tax.
 */
export const computeInvoiceTotals = (lines: { amount: number; taxPct: number }[], discountAmount = 0) => {
  const subtotal = round(lines.reduce((s, l) => s + l.amount, 0))
  const discount = round(Math.min(Math.max(discountAmount, 0), subtotal))
  const taxableRatio = subtotal > 0 ? (subtotal - discount) / subtotal : 0
  const taxAmount = round(lines.reduce((s, l) => s + l.amount * (l.taxPct / 100), 0) * taxableRatio)
  return { subtotal, discountAmount: discount, taxAmount, totalAmount: round(subtotal - discount + taxAmount) }
}
