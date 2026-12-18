// Pure helpers for document screens: which single button leads, and the filter pills of the list pages.

export type PoAction = 'send' | 'receive' | 'close' | null

/** The one primary button a purchase order shows for its status (the rest sit under "More") */
export function poPrimaryAction(status: string | undefined): PoAction {
  if (status === 'DRAFT') return 'send'
  if (status === 'SENT' || status === 'PARTIAL') return 'receive'
  if (status === 'RECEIVED') return 'close'
  return null
}

/** Plain-language label of a status for filter pills */
export function statusLabel(s: string): string {
  if (!s) return 'All'
  return s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ')
}

/** Pending quantity never shows negative (over-receipt) */
export function pendingQty(ordered: number, received: number, shortClosed = 0): number {
  return Math.max(0, ordered - received - shortClosed)
}
