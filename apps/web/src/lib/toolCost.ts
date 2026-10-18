// Tool cost per piece, the way the shop counts it (same rule as the API's quote costing):
// price ÷ cutting edges = cost of one edge; ÷ pieces one edge makes = ₹ per piece (× tools used).

const round = (v: number, dp = 2) => Math.round(v * 10 ** dp) / 10 ** dp

export const costPerEdge = (price: unknown, edges: unknown): number | null => {
  const p = Number(price)
  if (price === null || price === undefined || price === '' || !(p >= 0)) return null
  return round(p / Math.max(Number(edges) || 1, 1))
}

/** ₹ per piece; null when the price or the pieces per edge is missing. */
export const toolCostPerPiece = (price: unknown, edges: unknown, piecesPerEdge: unknown, qty: unknown = 1): number | null => {
  const edge = costPerEdge(price, edges)
  const pcs = Number(piecesPerEdge)
  if (edge === null || !(pcs > 0)) return null
  return round((edge * Math.max(Number(qty) || 1, 1)) / pcs)
}
