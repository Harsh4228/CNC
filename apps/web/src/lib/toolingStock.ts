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
