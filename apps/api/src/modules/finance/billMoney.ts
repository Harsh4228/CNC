// The money of one bill: a customer invoice (what a customer owes us) or a vendor bill (what we owe a vendor).
// Pure: no database. Every sum is done in paise (whole numbers), so ₹0.10 + ₹0.20 is exactly ₹0.30.
//
//   balance = total − paid − notes − adjusted
//
// - paid      money received (invoice) or paid out (vendor bill), from the payments recorded on it
// - notes     ISSUED credit notes (invoice) or ISSUED debit notes (vendor bill) against it
// - adjusted  credit moved IN from the other side's credit (+), or moved OUT of this bill to another bill or
//             refunded (−). See billing.schema.ts (customer_credit_moves / vendor_credit_moves).
//
// A balance below zero is credit the other side has with us: a credit note issued after the customer had
// already paid, or a debit note on a bill we had already paid. It is never lost: it is shown as credit and can
// be used on another bill of the same party or refunded.

export const toPaise = (v: string | number | null | undefined) => Math.round((Number(v ?? 0) || 0) * 100)
export const fromPaise = (p: number) => p / 100
/** Paise as stored in a numeric(14,2) column */
export const paiseText = (p: number) => (p / 100).toFixed(2)
export const rupees = (p: number) => `₹${(p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export interface BillMoney {
  total: string | number
  paid: string | number
  /** Issued credit notes (invoice) or debit notes (vendor bill) */
  notes: string | number
  adjusted: string | number
}

/** What is still owed on the bill, in paise; below zero = credit the other side has with us */
export const balancePaise = (b: BillMoney) => toPaise(b.total) - toPaise(b.paid) - toPaise(b.notes) - toPaise(b.adjusted)
/** Credit the other side has on this bill (paise, never below zero) */
export const creditPaise = (b: BillMoney) => Math.max(0, -balancePaise(b))
/** Still to be paid (paise, never below zero) */
export const duePaise = (b: BillMoney) => Math.max(0, balancePaise(b))

export type InvoiceStatus = 'DRAFT' | 'SENT' | 'PARTIALLY_PAID' | 'PAID' | 'OVERDUE' | 'CANCELLED'
/** Invoices that are real bills still being paid: sent, part paid or overdue (a DRAFT is not a bill yet) */
export const OPEN_INVOICE_STATUSES = ['SENT', 'PARTIALLY_PAID', 'OVERDUE'] as const
/** Invoices that count as billed (sales, GST, customer totals): everything except drafts and cancelled ones */
export const BILLED_INVOICE_STATUSES = ['SENT', 'PARTIALLY_PAID', 'PAID', 'OVERDUE'] as const
export const isOpenInvoice = (s: string) => (OPEN_INVOICE_STATUSES as readonly string[]).includes(s)
export const isBilledInvoice = (s: string) => (BILLED_INVOICE_STATUSES as readonly string[]).includes(s)

/**
 * The invoice's status after its money changed. DRAFT and CANCELLED stay as they are.
 * Nothing left to pay → PAID; something received (a payment, or credit used on it) → PARTIALLY_PAID;
 * otherwise it goes back to SENT (OVERDUE stays OVERDUE: the due date has not moved).
 */
export const invoiceStatusFor = (status: InvoiceStatus, b: BillMoney): InvoiceStatus => {
  if (status === 'CANCELLED' || status === 'DRAFT') return status
  if (balancePaise(b) <= 0) return 'PAID'
  if (toPaise(b.paid) > 0 || toPaise(b.adjusted) > 0) return 'PARTIALLY_PAID'
  if (status === 'OVERDUE') return 'OVERDUE'
  return 'SENT'
}

export type VendorBillStatus = 'OPEN' | 'PARTIALLY_PAID' | 'PAID' | 'CANCELLED'
export const OPEN_BILL_STATUSES = ['OPEN', 'PARTIALLY_PAID'] as const
export const isOpenBill = (s: string) => (OPEN_BILL_STATUSES as readonly string[]).includes(s)

export const vendorBillStatusFor = (status: VendorBillStatus, b: BillMoney): VendorBillStatus => {
  if (status === 'CANCELLED') return status
  if (balancePaise(b) <= 0) return 'PAID'
  if (toPaise(b.paid) > 0 || toPaise(b.adjusted) > 0) return 'PARTIALLY_PAID'
  return 'OPEN'
}

/** A plain message when this payment cannot go on the bill, else null (amounts in paise) */
export const paymentProblem = (amountP: number, b: BillMoney, what: 'invoice' | 'bill'): string | null => {
  if (amountP <= 0) return 'The amount must be more than 0'
  const due = duePaise(b)
  if (due <= 0) return `Nothing is left to pay on this ${what}`
  if (amountP > due) return `${rupees(amountP)} is more than the ${rupees(due)} still to be paid on this ${what}`
  return null
}

/**
 * Why a credit note may not add to an invoice's credit (deltaP > 0, issuing a note), else null. Taking credit off
 * (cancelling an issued note) is always allowed, so a mistake can be undone whatever the invoice's state.
 */
export const creditNoteIssueProblem = (invoiceStatus: string, deltaP: number): string | null => {
  if (deltaP <= 0) return null
  if (invoiceStatus === 'CANCELLED') return 'The invoice of this credit note is cancelled, so the note cannot be issued: cancel the credit note instead'
  if (invoiceStatus === 'DRAFT') return 'The invoice of this credit note is still a draft: mark the invoice as sent first'
  return null
}

/** What is on an invoice that stops it from being cancelled */
export interface InvoiceCancelFacts {
  status: string
  paidP: number
  issuedNotes: number
  draftNoteNos: string[]
  creditMoves: number
  irnOpen: boolean
}

/** Why the invoice cannot be cancelled, else null: anything still pointing at it has to be undone first */
export const invoiceCancelProblem = (f: InvoiceCancelFacts): string | null => {
  if (f.status === 'CANCELLED') return 'Invoice is already cancelled'
  if (f.paidP > 0) return 'Cannot cancel an invoice with recorded payments'
  if (f.issuedNotes > 0) return 'This invoice has issued credit notes: cancel them first'
  if (f.draftNoteNos.length) {
    const many = f.draftNoteNos.length > 1
    return `Draft credit note${many ? 's' : ''} ${f.draftNoteNos.join(', ')} ${many ? 'are' : 'is'} made against this invoice: cancel ${many ? 'them' : 'it'} first (Dispatch → Credit notes)`
  }
  if (f.creditMoves > 0) return 'Customer credit was used on or taken from this invoice: undo that in Finance → Receivables first'
  if (f.irnOpen) return 'This invoice has an IRN. Cancel it on the e-invoice portal (within 24 hours), mark it cancelled here, then cancel the invoice.'
  return null
}

export interface CreditSource { id: string; creditP: number }

/**
 * Takes `amountP` of a party's credit from its bills, oldest first (the order given). Returns how much comes from
 * each bill, or null when the bills do not hold that much credit.
 */
export const takeCredit = (sources: CreditSource[], amountP: number): { id: string; amountP: number }[] | null => {
  if (amountP <= 0) return null
  const out: { id: string; amountP: number }[] = []
  let left = amountP
  for (const s of sources) {
    if (left <= 0) break
    const take = Math.min(left, s.creditP)
    if (take > 0) { out.push({ id: s.id, amountP: take }); left -= take }
  }
  return left > 0 ? null : out
}

/** Ageing bucket of an unpaid bill by days past its due date */
export const ageingBucket = (dueDate: Date | null, now: Date): 'NOT_DUE' | '1_30' | '31_60' | '61_90' | '90_PLUS' => {
  if (!dueDate || dueDate.getTime() >= now.getTime()) return 'NOT_DUE'
  // the same edges as the receivables SQL: up to and including 30 × 24 h late is 1–30, and so on
  const late = now.getTime() - dueDate.getTime(), DAY = 86_400_000
  if (late <= 30 * DAY) return '1_30'
  if (late <= 60 * DAY) return '31_60'
  if (late <= 90 * DAY) return '61_90'
  return '90_PLUS'
}
