// Pure rules behind the sales / dispatch document screens (kept out of the components so they can be tested).

export interface QuotePrimary { key: 'send' | 'accept' | 'none'; label: string; disabled: boolean }

/** The ONE main button of a quotation page, by status: a draft is sent, a sent quotation is accepted. */
export function quotationPrimary(status: string | undefined, itemCount: number, blockerCount: number): QuotePrimary {
  if (status === 'DRAFT' && itemCount > 0) return { key: 'send', label: 'Send to customer', disabled: blockerCount > 0 }
  if (status === 'SENT') return { key: 'accept', label: 'Accept', disabled: blockerCount > 0 }
  return { key: 'none', label: '', disabled: true }
}

export interface PortalOrderLike { status: string; totalQty?: number; dispatchedQty?: number; deliveryDate?: string | null }

/** Headline numbers on top of the customer portal. */
export function portalSummary(orders: PortalOrderLike[], now = new Date()) {
  const open = orders.filter((o) => !['CLOSED', 'CANCELLED'].includes(o.status))
  const pending = orders.reduce((s, o) => s + Math.max(0, (o.totalQty ?? 0) - (o.dispatchedQty ?? 0)), 0)
  const late = open.filter((o) => o.deliveryDate && new Date(o.deliveryDate).getTime() < now.getTime()
    && (o.dispatchedQty ?? 0) < (o.totalQty ?? 0)).length
  return { orders: orders.length, open: open.length, pending, late }
}

/** Days a quotation stays valid, for the "valid until" hint: negative = already past. */
export function daysLeft(validUntil: string | null | undefined, now = new Date()): number | null {
  if (!validUntil) return null
  const end = new Date(validUntil); end.setHours(23, 59, 59, 999)
  return Math.ceil((end.getTime() - now.getTime()) / 86_400_000)
}
