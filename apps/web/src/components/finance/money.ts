// Small helpers shared by the money screens (receivables, payables, credit dialogs)
import type { PaymentMode } from '@/lib/api/dispatch'

export const PAYMENT_MODES: [PaymentMode, string][] = [['NEFT', 'NEFT'], ['RTGS', 'RTGS'], ['UPI', 'UPI'], ['CHEQUE', 'Cheque'], ['CASH', 'Cash']]

/** Today as yyyy-mm-dd for a date input, in the browser's time zone */
export const todayInput = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Rupees to two decimals, as the server stores them */
export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
