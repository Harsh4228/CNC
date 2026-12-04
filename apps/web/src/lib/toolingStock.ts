// Tool and insert stock as the shop sees it. Usage always counts, so the stored balance can go below 0 when tools or
// inserts are used before anyone entered them as received. The screens never show a minus: the shelf is 0 and the
// difference is shown as a positive "used, not entered" count.

/** What is on the shelf: never below 0 */
export const onShelf = (qty: number | null | undefined) => Math.max(qty ?? 0, 0)

/** Used before any stock was entered (the balance below 0), as a positive count */
export const usedNotEntered = (qty: number | null | undefined) => Math.max(-(qty ?? 0), 0)

/** "0 in stock · 3 used, not entered" / "12 in stock" */
export const stockText = (qty: number | null | undefined) => {
  const missing = usedNotEntered(qty)
  return `${onShelf(qty)} in stock${missing ? ` · ${missing} used, not entered` : ''}`
}

/** A movement as a positive quantity: "+5" in, "3 out" */
export const moveText = (qty: number) => (qty > 0 ? `+${qty}` : qty < 0 ? `${-qty} out` : '—')

/**
 * Value of one stock line at the master price; null = no price on the master.
 * A tool code is one tool: worth its price until it is rejected (in store or on a machine), even when it was never
 * received (stock 0). Inserts: what is on the shelf × price.
 */
export const stockValue = (r: { kind: 'tool' | 'insert'; qty: number; price?: number | null; rejectedAt?: string | null }) => {
  if (r.price == null) return null
  if (r.kind === 'tool') return r.rejectedAt ? 0 : Math.max(onShelf(r.qty), 1) * r.price
  return onShelf(r.qty) * r.price
}

/** What was used up, at the master price; null = no price. A rejected tool is its price; inserts: used × price. */
export const usedCost = (r: { kind: 'tool' | 'insert'; used: number; price?: number | null; rejectedAt?: string | null }) => {
  if (r.price == null) return null
  if (r.kind === 'tool') return r.rejectedAt ? r.price : 0
  return Math.max(r.used, 0) * r.price
}
