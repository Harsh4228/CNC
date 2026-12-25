// Labels shared by the credit note (customers) and debit note (vendors) screens.
import { apiMessage } from '@/lib/errors'

export const CREDIT_REASONS = {
  GOODS_RETURNED: 'Goods returned',
  QUALITY_REJECTION: 'Rejected by the customer',
  RATE_DIFFERENCE: 'Rate difference (charged too much)',
  DISCOUNT: 'Discount after the sale',
  SHORT_SUPPLY: 'Short supply',
  /** Case 3: job work — we spoilt the customer's own material in our process and pay them back for it */
  MATERIAL_LOSS: 'Customer material we spoilt (pay them back)',
  OTHER: 'Other',
} as const
export type CreditReason = keyof typeof CREDIT_REASONS

export const DEBIT_REASONS = {
  GOODS_RETURNED: 'Goods sent back to the vendor',
  QUALITY_REJECTION: 'Rejected at inspection (sent back or kept as our scrap)',
  RATE_DIFFERENCE: 'Vendor charged above the PO rate',
  SHORT_SUPPLY: 'Short supply',
  OTHER: 'Other',
} as const
export type DebitReason = keyof typeof DEBIT_REASONS

/** Goods come back or were refused: the quantity cannot be more than invoiced (the server checks this too) */
export const isGoodsReason = (r: string) => r === 'GOODS_RETURNED' || r === 'QUALITY_REJECTION' || r === 'SHORT_SUPPLY'

export const serverMessage = (e: unknown, fallback = 'Something went wrong. Try again.') =>
  apiMessage(e) ?? (e instanceof Error ? e.message : fallback)
