// Tool cost per piece, the way the shop counts it (same rule as the API's modules/sales/toolLineCost.ts):
//   tool:   price ÷ parts one tool makes (× tools used)
//   insert: price ÷ edges ÷ pieces per edge × inserts in the tool (× tools used)

const round = (v: number, dp = 2) => Math.round(v * 10 ** dp) / 10 ** dp
const blank = (v: unknown) => v === null || v === undefined || v === ''

/** ₹ per piece; null when the price or the life is missing. */
export const toolCostPerPiece = (price: unknown, lifePieces: unknown, qty: unknown = 1): number | null => {
  const p = Number(price)
  const life = Number(lifePieces)
  if (blank(price) || !(p >= 0) || !(life > 0)) return null
  return round((p * Math.max(Number(qty) || 1, 1)) / life)
}

/** ₹ per piece of an insert; null when the price or the pieces per edge is missing. */
export const insertCostPerPiece = (price: unknown, edges: unknown, piecesPerEdge: unknown, qty: unknown = 1, perTool: unknown = 1): number | null => {
  const p = Number(price)
  const pcs = Number(piecesPerEdge)
  if (blank(price) || !(p >= 0) || !(pcs > 0)) return null
  return round(((p / Math.max(Number(edges) || 1, 1)) * Math.max(Number(qty) || 1, 1) * Math.max(Number(perTool) || 1, 1)) / pcs)
}

export interface ToolLineParts {
  quantity?: unknown
  /** With an insert: pieces per edge. Without: parts one tool makes (blank = tool master). */
  stepLife?: unknown
  tool?: { costPerUnit?: unknown; totalLife?: unknown; isConsumable?: boolean; insertPockets?: unknown } | null
  insert?: { pricePerInsert?: unknown; cuttingEdges?: unknown; piecesPerEdge?: unknown } | null
}

/** ₹ per piece of a whole tool line (holders are not charged); null when part of it cannot be worked out. */
export const toolLineCostPerPiece = ({ quantity, stepLife, tool, insert }: ToolLineParts): number | null => {
  let total = 0
  if (tool && tool.isConsumable !== false) {
    const cost = toolCostPerPiece(tool.costPerUnit, (insert ? null : stepLife) || tool.totalLife, quantity)
    if (cost === null) return null
    total += cost
  }
  if (insert) {
    const cost = insertCostPerPiece(insert.pricePerInsert, insert.cuttingEdges, stepLife || insert.piecesPerEdge, quantity, tool?.insertPockets)
    if (cost === null) return null
    total += cost
  }
  return round(total)
}
